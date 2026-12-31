import 'server-only';
import crypto from 'crypto';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, alumni_profiles, clearance_checklist, clearance_departments,
  courses, degree_level_configs, graduation_audits,
  issued_degrees, majors, notifications, students, student_ledger,
  curriculum_versions, users,
  thesis_progress, thesis_progress_reports, defense_jury_pools, defense_sessions, irandoc_logs, staff, classrooms,
} from '@/db/schema';
import { getBool, getNumber, getSetting, isThesisDegreeCode, SETTING_BY_KEY } from '@/lib/settings';
import { normalizeScanStatusFilter, type GraduationScanStatusFilter } from '@/lib/graduation-scan-schedule';
import { examDateColumnValue } from '@/lib/shamsi';
import { effectiveDocTemplate } from '@/lib/doc-template-server';
import { degreeTypeToKind } from '@/lib/doc-template';
import { ledgerBalance } from '@/lib/ledger-balance';
import { executeIrandocCheck } from '@/lib/api-integrations';
import { ssrfFetch } from '@/lib/ssrf-guard';
import { isSafeLinkUrl } from '@/lib/safe-url';
import { createLogger } from '@/lib/logger';
import { decryptPii } from '@/lib/pii';
import { deliveriesForUser, notifyUserMultichannel } from '@/lib/messaging';
import { getRegulationConfig } from '@/lib/regulations-engine';
import { aggregateAuditTranscript } from '@/lib/gpa-aggregation';
import { resolveStudentCurriculum, resolutionReasonMessage } from '@/lib/curriculum-apply';
import { buildEquivalenceIndex, expandPassedCourseIds } from '@/lib/course-equivalence-map';
import { safeRials } from '@/lib/money';
import { appendAudit } from '@/lib/audit';
import { getStudentCompliance } from '@/lib/compliance-policy-server';
import { isRealUniversityId } from '@/lib/university-scope';
import { comprehensiveExamGraduationReasons, thesisQualitativeGraduationReasons } from '@/lib/compliance-integrations';
import {
  loadAuditStudentRow, loadCourseEquivalenceRows, loadCurriculumRequirementRows, loadGradedEnrollments,
} from '@/lib/graduation/graduation-queries';
import { formatJalaliDate } from '@/lib/calendar';

// ═══════════════════════════════════════════════════════════════════
//  موتور فارغ‌التحصیلی «رویدادمحور» (Zero-Touch Graduation)
//
//  فلسفه: دانشجو هیچ درخواستی باز نمی‌کند. با قطعی‌شدن آخرین نمره،
//  پویش خودکار سرفصل را تطبیق می‌دهد، پرونده را باز می‌کند، به کارتابل
//  مدیر گروه می‌فرستد، ایرانداک را استعلام می‌گیرد و تسویه‌حساب را
//  به‌صورت *موازی* در همهٔ دپارتمان‌ها استارت می‌زند. دانشجو فقط
//  نوار پیشرفت را می‌بیند و در گام آخر عکس و تمبر را می‌دهد.
//
//  مسیر وضعیت‌ها:
//  CATALOG_REVIEW → HEAD_APPROVAL → IRANDOC_VERIFICATION (فقط ارشد/دکتری)
//                 → CLEARANCE → SAJJAD_REQUEST (اقدام دانشجو) → FINAL_DOCS
//                 → READY_TO_ISSUE → ISSUED
// ═══════════════════════════════════════════════════════════════════

const log = createLogger({ mod: 'graduation' });

export const WORKFLOW_STEPS = [
  { code: 'CATALOG_REVIEW', title: 'تطبیق سرفصل و بررسی واحد‌ها', actor: 'سیستم' },
  { code: 'HEAD_APPROVAL', title: 'تأیید مدیر گروه', actor: 'مدیر گروه' },
  { code: 'IRANDOC_VERIFICATION', title: 'استعلام همانندجویی ایرانداک', actor: 'سیستم' },
  { code: 'CLEARANCE', title: 'تسویه‌حساب موازی دپارتمان‌ها', actor: 'سیستم / کارشناسان' },
  { code: 'SAJJAD_REQUEST', title: 'ثبت درخواست کد صحت در سامانهٔ سجاد', actor: 'دانشجو' },
  { code: 'FINAL_DOCS', title: 'مدارک پایانی (عکس و تمبر)', actor: 'دانشجو' },
  { code: 'READY_TO_ISSUE', title: 'کارشناس صدور مدرک', actor: 'اداره آموزش' },
  { code: 'ISSUED', title: 'مدرک صادر شد', actor: '—' },
] as const;

export type WorkflowStatus = typeof WORKFLOW_STEPS[number]['code'] | 'ON_HOLD';

/**
 * مراحل واقعی هر پرونده: همانندجویی ایرانداک فقط برای مقاطع دارای پایان‌نامه
 * (ارشد/دکتری) و گام سجاد فقط وقتی در تنظیمات الزامی باشد نمایش داده می‌شود.
 */
export function stepsFor(opts: { thesisRequired: boolean; sajjadRequired: boolean }) {
  return WORKFLOW_STEPS.filter(s =>
    (s.code !== 'IRANDOC_VERIFICATION' || opts.thesisRequired) &&
    (s.code !== 'SAJJAD_REQUEST' || opts.sajjadRequired));
}

/** دپارتمان‌های پیش‌فرض تسویه — فقط بار اول ساخته می‌شوند و از پنل مدیر قابل تغییرند */
const DEFAULT_DEPARTMENTS = [
  { code: 'FINANCE', title: 'امور مالی و شهریه', autoCheck: 'FINANCE_LEDGER', sortOrder: 10, responsibleRoleCode: 'FINANCE_EXPERT', hint: 'مانده بدهی از دفتر مالی دانشجو محاسبه می‌شود.' },
  { code: 'LIBRARY', title: 'کتابخانه مرکزی', autoCheck: 'NONE', sortOrder: 20, responsibleRoleCode: 'LIBRARIAN', hint: 'در صورت وجود سرویس کتابخانه، نشانی API را در همین صفحه ثبت کنید.' },
  { code: 'DORMITORY', title: 'خوابگاه', autoCheck: 'NONE', sortOrder: 30, responsibleRoleCode: 'DORM_EXPERT', hint: '' },
  { code: 'WELFARE_FUND', title: 'صندوق رفاه دانشجویان', autoCheck: 'NONE', sortOrder: 40, responsibleRoleCode: 'FINANCE_EXPERT', hint: 'بازپرداخت وام‌های دانشجویی' },
  { code: 'LAB', title: 'آزمایشگاه و کارگاه', autoCheck: 'NONE', sortOrder: 50, responsibleRoleCode: 'EDU_EXPERT', hint: '' },
  { code: 'EDU_OFFICE', title: 'اداره آموزش (پروندهٔ تحصیلی)', autoCheck: 'NONE', sortOrder: 60, responsibleRoleCode: 'EDU_EXPERT', hint: 'کنترل نهایی پرونده و مدارک ورودی' },
  { code: 'MILITARY', title: 'نظام وظیفه', autoCheck: 'NONE', sortOrder: 70, responsibleRoleCode: 'MILITARY_OFFICER', hint: 'فقط برای مشمولان — در غیر این صورت «معاف از بررسی» بزنید.' },
];

export async function ensureClearanceDepartments() {
  const rows = await db.select({ id: clearance_departments.id }).from(clearance_departments).limit(1);
  if (rows.length) return;
  await db.insert(clearance_departments).values(
    DEFAULT_DEPARTMENTS.map(d => ({ ...d, isActive: 1 })),
  ).onConflictDoNothing();
}

export async function listDepartments(activeOnly = true) {
  await ensureClearanceDepartments();
  const rows = await db.select().from(clearance_departments).orderBy(asc(clearance_departments.sortOrder));
  return activeOnly ? rows.filter(r => r.isActive === 1) : rows;
}

// ───────────────────────── تطبیق سرفصل ─────────────────────────

export type RoleBreakdownRow = {
  roleType: string;
  requiredUnits: number;
  passedUnits: number;
  remainingUnits: number;
  missingCourses: number;
};

export type AuditResult = {
  studentId: number;
  studentCode: string;
  fullName: string;
  majorName: string | null;
  degreeCode: string | null;
  requiredUnits: number;
  passedUnits: number;
  gpa: number | null;
  missing: { code: string; title: string; units: number }[];
  roleBreakdown: RoleBreakdownRow[];
  catalogOk: boolean;
  reasons: string[];
};

/**
 * تطبیق کارنامهٔ دانشجو با سرفصل مصوب رشته‌اش.
 * سرفصل بر اساس رشته و بازهٔ سال ورود انتخاب می‌شود؛ اگر سرفصلی تعریف نشده
 * باشد فقط «حداقل واحد» و معدل ملاک قرار می‌گیرد و دلیلش در گزارش می‌آید.
 */
export async function auditStudent(studentId: number): Promise<AuditResult | null> {
  const row = await loadAuditStudentRow(studentId);
  if (!row) return null;

  // کف قبولی از آیین‌نامهٔ ملاک دانشجو (مثل موتور رسمی)، وگرنه پیش‌فرض مقطع
  let passing = Number(row.passingGrade ?? 10);
  try {
    const regCfg = await getRegulationConfig(row.regulationId, row.degreeLevelId);
    const rp = Number(regCfg?.grading_and_gpa?.default_passing_grade);
    if (Number.isFinite(rp)) passing = rp;
  } catch { /* پیش‌فرض مقطع می‌ماند */ }
  // مواد ۲۴/۳۷/۴۹: حداقل معدل ۱۲ / ۱۴ / ۱۶ بر حسب مقطع (نه یک عدد سراسری).
  // اورراید صریح مدیر از لایهٔ سیاست مقدم است؛ تنظیم قدیمی فقط پشتیبان است.
  const minGpa = (await getStudentCompliance(studentId).catch(() => null))?.values.grad_min_gpa
    ?? await getNumber('GRAD_MIN_GPA', 12);

  // فقط سوابق نهایی/معاف/قبول‌بدون‌نمره — نمرات موقت (PENDING) نه «گذرانده»‌اند نه در معدل
  const taken = await loadGradedEnrollments(studentId);

  /**
   * تجمیع کارنامه در هستهٔ خالصِ `aggregateAuditTranscript` انجام می‌شود — همان
   * هسته‌ای که `calculateOfficialGPA` هم صدا می‌زند. تا پیش از این، این حلقه
   * نمرهٔ ردیف را فقط با `courses.affectsGpa` تصمیم می‌گرفت و کد سمای «قبولیِ
   * بدون احتساب» (۱۲، ۱۶، ۱۷، ۱۸، ۲۳، ۳۲، ۴۴، ۵۳) را نادیده می‌گرفت؛ در نتیجه
   * یک درس منتقل‌شده با کد درست، در «معدل رسمی» وارد نمی‌شد ولی اینجا وارد
   * می‌شد و می‌توانست دانشجو را از زیر آستانهٔ GRAD_MIN_GPA بیرون بیندازد.
   * واحد‌های هر ردیفِ قبولی همچنان شمرده می‌شوند (درس منتقل‌شده واحد می‌دهد).
   */
  const core = aggregateAuditTranscript(taken, passing);
  let passedIds = core.passedIds;
  const passedUnits = core.passedUnits;
  const gpa = core.gpa;

  /**
   * هم‌ارزی درس (ستون courses.equivalentCourseCodes — میراث «دروس هم‌ارز»):
   * اگر چارت درس A را بخواهد و دانشجو همان درس را با کد هم‌ارز B پاس کرده
   * باشد، A «پاس‌نشده» نیست. تا پیش از این هیچ موتور اجرایی این ستون را
   * نمی‌خواند و ادغامِ درس‌های تکراری، سابقهٔ دانشجو را می‌شکست.
   *
   * ⚠ واحد‌ها عمداً گسترده نمی‌شوند: `passedUnits` همان واحد‌های ثبت‌نام‌های
   *   واقعی است، وگرنه یک درس دو بار واحد می‌داد.
   */
  try {
    const equivRows = await loadCourseEquivalenceRows(row.universityId ?? 1);
    const index = buildEquivalenceIndex(equivRows);
    if (index.byId.size) passedIds = expandPassedCourseIds(passedIds, index);
  } catch {
    // نبودِ دادهٔ هم‌ارزی نباید فارغ‌التحصیلی را بشکند — رفتار قبلی حفظ می‌شود.
  }

  // ── فاز ۵: نسخهٔ مصوب از طریق Resolution (فقط PUBLISHED/ARCHIVED) ──
  // پیش از این «جدیدترین نسخهٔ دارای پنجرهٔ منطبق» بدون توجه به وضعیت انتخاب
  // می‌شد؛ اکنون Resolver خالص یک نسخهٔ قابل اعمال قطعی برمی‌گرداند.
  const resolved = await resolveStudentCurriculum(studentId);
  const syl = resolved.version;

  const reasons: string[] = [];
  const missing: { code: string; title: string; units: number }[] = [];
  const roleBreakdown: RoleBreakdownRow[] = [];
  let requiredUnits = Number(syl?.totalRequiredUnits ?? 0) || 0;

  if (syl) {
    const req = await loadCurriculumRequirementRows(syl.id);
    const byRole = new Map<string, { requiredUnits: number; passedUnits: number; missingCourses: number }>();
    for (const r of req) {
      const role = String(r.roleType || 'OTHER');
      const u = Number(r.units ?? 0);
      const row = byRole.get(role) ?? { requiredUnits: 0, passedUnits: 0, missingCourses: 0 };
      row.requiredUnits += u;
      const ok = passedIds.has(r.courseId);
      if (ok) row.passedUnits += u;
      else {
        row.missingCourses += 1;
        missing.push({ code: r.code, title: r.title, units: u });
      }
      byRole.set(role, row);
    }
    for (const [roleType, v] of byRole.entries()) {
      roleBreakdown.push({ roleType, requiredUnits: v.requiredUnits, passedUnits: v.passedUnits, remainingUnits: Math.max(0, v.requiredUnits - v.passedUnits), missingCourses: v.missingCourses });
    }
    if (!requiredUnits) requiredUnits = req.reduce((s, r) => s + Number(r.units ?? 0), 0);
  } else {
    reasons.push('برای این رشته/سال ورود، نسخهٔ برنامهٔ درسی قابل اعمالی ثبت نشده است؛ ' + resolutionReasonMessage(resolved.reason) + ' تشکیل خودکار پرونده ممکن نیست و نیازمند بررسی کارشناس آموزش است.');
  }

  if (missing.length) reasons.push(`${missing.length} درس اجباری سرفصل هنوز پاس نشده است.`);
  if (requiredUnits && passedUnits < requiredUnits) reasons.push(`واحد گذرانده (${passedUnits}) کمتر از حداقل لازم (${requiredUnits}) است.`);
  if (gpa != null && gpa < minGpa) reasons.push(`معدل کل (${gpa}) کمتر از حداقل مجاز (${minGpa}) است.`);
  if (gpa == null) reasons.push('هنوز هیچ نمرهٔ عددی قطعیای ثبت نشده است.');

  // گام ۴: ارزیابی جامع دکتری (مادهٔ ۴۱) و نمرهٔ کیفی پایاننامه/رساله (مواد ۳۶ و ۴۸).
  // در نبود جدول/داده، آداپتور‌ها [] برمیگردانند تا مسدودسازی بیدلیل رخ ندهد.
  let gateReasons: string[] = [];
  try {
    gateReasons = [
      ...await comprehensiveExamGraduationReasons(studentId, gpa),
      ...await thesisQualitativeGraduationReasons(studentId),
    ];
    reasons.push(...gateReasons);
  } catch { /* fail-safe */ }

  // بدون سرفصل مصوب هرگز پرونده به‌صورت خودکار باز نمی‌شود
  const catalogOk = !!syl
    && missing.length === 0
    && (!requiredUnits || passedUnits >= requiredUnits)
    && gpa != null && gpa >= minGpa
    && gateReasons.length === 0;

  return {
    studentId, studentCode: row.studentCode, fullName: `${row.firstName} ${row.lastName}`,
    majorName: row.majorName ?? null, degreeCode: row.degreeCode ?? null,
    requiredUnits, passedUnits, gpa, missing, roleBreakdown, catalogOk, reasons,
  };
}

// ───────────────────────── اعلان‌ها ─────────────────────────

/**
 * اعلان به دانشجو روی همهٔ کانال‌های فعال (پیام درون‌سامانه + پیامک + پیام‌رسان).
 * کانال‌ها و سرویس‌دهنده‌ها از تنظیمات خوانده می‌شوند؛ خطای ارسال بیرونی هرگز
 * فرآیند فارغ‌التحصیلی را متوقف نمی‌کند، فقط در گزارش تحویل ثبت می‌شود.
 */
async function notifyUser(userId: number, eventCode: string, text: string) {
  try {
    await notifyUserMultichannel({ userId, eventCode, text });
  } catch (e) {
    log.error('notify_failed', { eventCode, err: (e as Error).message });
    // پیام درون‌سامانهٔ پشتیبان — خطای همین نوشتن هم نباید فرآیند را بشکند
    try {
      await db.insert(notifications).values({ userId, eventCode, payload: JSON.stringify({ text }) });
    } catch (e2) {
      log.error('notify_fallback_failed', { eventCode, err: (e2 as Error).message });
    }
  }
}

async function notifyRole(roleCode: string | null, eventCode: string, text: string) {
  if (!roleCode) return;
  try {
    const rows = await db.execute(sql`
      select u.id from users u
      join user_roles ur on ur."userId" = u.id
      join roles r on r.id = ur."roleId"
      where r.code = ${roleCode} and u."isActive" = 1 limit 50`);
    for (const r of rows.rows as { id: number }[]) {
      await notifyUser(Number(r.id), eventCode, text);
    }
  } catch (e) {
    log.error('notify_role_failed', { roleCode, eventCode, err: (e as Error).message });
  }
}

/** اعلان به کاربرانِ چند کارمند (راهنما/داوران) — بی‌تکرار و بدون پرتاب خطا */
async function notifyStaffIds(staffIds: (number | null | undefined)[], eventCode: string, text: string) {
  const ids = [...new Set(staffIds.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0))];
  if (!ids.length) return;
  try {
    const rows = await db.select({ userId: staff.userId }).from(staff).where(inArray(staff.id, ids));
    const seen = new Set<number>();
    for (const r of rows) {
      const uid = Number(r.userId);
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      await notifyUser(uid, eventCode, text);
    }
  } catch (e) {
    log.error('notify_staff_failed', { eventCode, err: (e as Error).message });
  }
}

/** شناسهٔ کاربری/نام دانشجو برای متن اعلان‌های پایان‌نامه */
async function thesisParty(studentId: number) {
  try {
    const [row] = await db.select({
      userId: students.userId, studentCode: students.studentCode,
      firstName: users.firstName, lastName: users.lastName,
    }).from(students).innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.id, studentId)).limit(1);
    return {
      userId: row ? Number(row.userId) : null,
      studentCode: row?.studentCode ?? '',
      fullName: row ? `${row.firstName} ${row.lastName}`.trim() : '',
    };
  } catch (e) {
    log.error('thesis_party_lookup_failed', { studentId, err: (e as Error).message });
    return { userId: null, studentCode: '', fullName: '' };
  }
}

/**
 * سقف مجاز همانندجویی از تنظیمات سامانه (`GRAD_IRANDOC_MAX_SIMILARITY`).
 * اگر مقدار ذخیره‌شده غیرعددی باشد، پیش‌فرضِ همان کلید در `SETTING_DEFS`
 * به کار می‌رود؛ در هیچ مقایسه‌ای عدد ۲۰ هاردکد نیست.
 */
async function maxSimilarityThreshold(): Promise<number> {
  const def = Number(SETTING_BY_KEY['GRAD_IRANDOC_MAX_SIMILARITY']?.default);
  return getNumber('GRAD_IRANDOC_MAX_SIMILARITY', Number.isFinite(def) ? def : 0);
}

/** سقف مؤثر: اگر سرویس خودش سقف اعلام کرده، همان ملاک مقایسه است */
function effectiveSimilarityThreshold(configured: number, providerThreshold: number | null | undefined): number {
  const p = Number(providerThreshold);
  return Number.isFinite(p) && p > 0 ? p : configured;
}

/** ثبت لاگ استعلام ایرانداک (بدون شکستن فرآیند در صورت خطای نوشتن) */
async function logIrandocCheck(input: {
  thesisProgressId: number; studentId: number; checkType: 'PRIOR' | 'PROPOSAL' | 'FINAL';
  trackingCode?: string | null; title?: string | null; similarity?: number | null;
  decision?: string | null; raw?: unknown;
}) {
  try {
    await db.insert(irandoc_logs).values({
      thesisProgressId: input.thesisProgressId,
      studentId: input.studentId,
      checkType: input.checkType,
      trackingCode: input.trackingCode ?? null,
      title: input.title ?? null,
      similarityPercentage: input.similarity == null ? null : String(input.similarity),
      decision: input.decision ?? null,
      rawResponse: (input.raw ?? null) as never,
    });
  } catch (e) {
    log.error('irandoc_log_failed', { checkType: input.checkType, err: (e as Error).message });
  }
}

/** نتیجهٔ استعلام انجام نشده — متن یکسان در همهٔ مسیر‌های پایان‌نامه */
const IRANDOC_INCONCLUSIVE_MSG =
  'استعلام همانندجویی انجام نشد؛ نتیجهٔ قطعی ثبت نشد و پرونده به بررسی کارشناس ارجاع شد.';

/** برچسب فارسی نتیجهٔ دفاع برای متن اعلان‌ها */
const DEFENSE_RESULT_FA: Record<'PASSED' | 'FAILED' | 'CONDITIONAL', string> = {
  PASSED: 'قبول',
  FAILED: 'مردود',
  CONDITIONAL: 'قبول مشروط',
};

// ───────────────────── باز کردن خودکار پرونده ─────────────────────

export type ScanResult = {
  scanned: number; opened: number; alreadyOpen: number; notEligible: number;
  opinions: { studentCode: string; fullName: string; status: string; note: string }[];
};

export type { GraduationScanStatusFilter } from '@/lib/graduation-scan-schedule';

export type GraduationScanOptions = {
  studentIds?: number[];
  majorId?: number;
  status?: GraduationScanStatusFilter;
  force?: boolean;
};

/**
 * پویش خودکار (Job پس‌زمینه).
 * برای هر دانشجوی فعال، تطبیق سرفصل اجرا می‌شود؛ هرکس شرایط را داشته باشد
 * پرونده‌اش **بدون دخالت خودش** باز می‌شود و به کارتابل مدیر گروه می‌رود.
 */
export async function runGraduationScan(opts: GraduationScanOptions = {}): Promise<ScanResult> {
  const enabled = await getBool('GRAD_AUTO_SCAN');
  const res: ScanResult = { scanned: 0, opened: 0, alreadyOpen: 0, notEligible: 0, opinions: [] };
  if (!enabled && !opts.force) {
    res.opinions.push({ studentCode: '-', fullName: '-', status: 'DISABLED', note: 'پویش خودکار در تنظیمات غیرفعال است.' });
    return res;
  }

  const statusFilter = normalizeScanStatusFilter(opts.status);
  const statusCond = statusFilter === 'ALL'
    ? inArray(students.status, ['ACTIVE', 'PENDING_GRADUATION'])
    : eq(students.status, statusFilter);

  const conds = [statusCond];
  if (opts.studentIds?.length) conds.push(inArray(students.id, opts.studentIds));
  if (opts.majorId && Number.isFinite(opts.majorId) && opts.majorId > 0) conds.push(eq(students.majorId, opts.majorId));
  const list = await db.select({ id: students.id }).from(students).where(and(...conds));

  const existing = new Map(
    (await db.select({ studentId: graduation_audits.studentId, id: graduation_audits.id, status: graduation_audits.workflowStatus })
      .from(graduation_audits)).map(a => [a.studentId, a]),
  );

  for (const s of list) {
    res.scanned++;
    const audit = await auditStudent(s.id);
    if (!audit) continue;

    const open = existing.get(s.id);
    if (open) {
      // پرونده باز است: فقط نتیجهٔ تطبیق را تازه می‌کنیم
      await db.update(graduation_audits).set({
        requiredUnits: String(audit.requiredUnits), passedUnits: String(audit.passedUnits),
        gpa: audit.gpa == null ? null : String(audit.gpa),
        missingCourses: audit.missing as never, catalogOk: audit.catalogOk ? 1 : 0,
        lastEventAt: new Date(),
      }).where(eq(graduation_audits.id, open.id));
      res.alreadyOpen++;
      continue;
    }
    if (!audit.catalogOk) {
      res.notEligible++;
      continue;
    }
    await openDossier(audit);
    res.opened++;
    res.opinions.push({ studentCode: audit.studentCode, fullName: audit.fullName, status: 'OPENED', note: 'پرونده به‌صورت خودکار باز شد.' });
  }

  log.info('graduation_scan', { scanned: res.scanned, opened: res.opened, alreadyOpen: res.alreadyOpen });
  return res;
}

/** ساخت پرونده و رفتن مستقیم به کارتابل مدیر گروه (بدون درخواست دانشجو) */
export async function openDossier(audit: AuditResult): Promise<number> {
  // کد‌های مقطع از تنظیمات فقط «افزودنی» هستند؛ ارشد/دکتری با کد‌های واقعی
  // (MS/PHD) و معادل‌ها (MSC/MA/MENG) همیشه پایان‌نامه دارند.
  const thesisCodesOverride = await getSetting('GRAD_THESIS_DEGREE_CODES').catch(() => '');
  const thesisRequired = isThesisDegreeCode(audit.degreeCode, thesisCodesOverride);
  const [term] = await db.select({ id: academic_terms.id }).from(academic_terms).where(eq(academic_terms.isCurrent, 1)).limit(1);

  const [ins] = await db.insert(graduation_audits).values({
    studentId: audit.studentId, workflowStatus: 'HEAD_APPROVAL',
    requiredUnits: String(audit.requiredUnits), passedUnits: String(audit.passedUnits),
    gpa: audit.gpa == null ? null : String(audit.gpa),
    missingCourses: audit.missing as never, catalogOk: audit.catalogOk ? 1 : 0,
    thesisRequired: thesisRequired ? 1 : 0,
    irandocStatus: thesisRequired ? 'PENDING' : 'SKIPPED',
    graduationTermId: term?.id ?? null,
    stampFeeAmount: String(await getNumber('GRAD_STAMP_FEE', 0)),
  }).onConflictDoNothing().returning({ id: graduation_audits.id });

  const auditId = ins?.id
    ?? (await db.select({ id: graduation_audits.id }).from(graduation_audits).where(eq(graduation_audits.studentId, audit.studentId)).limit(1))[0]?.id;

  await db.update(students).set({ status: 'PENDING_GRADUATION' }).where(eq(students.id, audit.studentId));

  const [stu] = await db.select({ userId: students.userId }).from(students).where(eq(students.id, audit.studentId)).limit(1);
  if (stu) {
    // پیام تبریک اتمام تحصیل + دعوت به پیگیری تسویه‌حساب (پیامک/پیام‌رسان + درون‌سامانه)
    await notifyUser(stu.userId, 'GRADUATION_STARTED', [
      `${audit.fullName} عزیز، اتمام دوره تحصیلی شما را صمیمانه تبریک می‌گوییم! 🎓`,
      `بر اساس تکمیل واحد‌های سرفصل${audit.gpa == null ? '' : ` (معدل کل ${audit.gpa})`}، پروندهٔ فارغ‌التحصیلی شما به‌صورت خودکار تشکیل شد و نیازی به ثبت درخواست ندارید.`,
      'مرحلهٔ بعد، تأیید مدیر گروه و سپس تسویه‌حساب با واحد‌های دانشگاه است؛ لطفاً وضعیت بدهی مالی، امانت کتاب و خوابگاه خود را پیگیری کنید تا فرآیند بدون وقفه پیش برود.',
      'پیگیری لحظه‌ای مراحل: بخش «فارغ‌التحصیلی من» در سامانه.',
    ].join('\n'));
  }
  await notifyRole('EDU_EXPERT', 'GRADUATION_HEAD_APPROVAL',
    `پروندهٔ فارغ‌التحصیلی ${audit.fullName} (${audit.studentCode}) آمادهٔ بررسی و تأیید مدیر گروه است.`);

  log.info('dossier_opened', { studentId: audit.studentId, thesisRequired });
  return auditId;
}

/** فراخوان سبک پس از هر تغییر نمره — اگر شرایط جمع شد، پرونده خودش باز می‌شود */
export async function triggerGraduationCheck(studentIds: number[]): Promise<ScanResult | null> {
  const ids = [...new Set(studentIds.filter(Boolean))];
  if (!ids.length) return null;
  try {
    return await runGraduationScan({ studentIds: ids });
  } catch (e) {
    log.error('trigger_failed', { err: e });
    return null;
  }
}

// ───────────────────── مرحله: تأیید مدیر گروه ─────────────────────

/**
 * 🔒 مرز دانشگاهیِ پروندهٔ فراغت‌التحصیلی.
 *
 * چرا: همهٔ کنش‌های زیر با `auditId` خام کار می‌کنند و تنها گاردشان `requireRole`
 * بود؛ کارشناسِ یک دانشگاه می‌توانست با پیمایش شناسه، پروندهٔ دانشگاه دیگر را
 * بخواند، متوقف کند یا تأیید کند (IDOR بین‌مستأجری).
 *
 * برای مسیر‌های پس‌زمینه (کران/اسکن بدون کاربر) این تابع صدا زده **نمی‌شود**؛
 * فقط نقاط ورودیِ کاربر آن را لازم دارند.
 */
export async function assertDossierTenant(auditId: number): Promise<void> {
  if (!Number.isFinite(auditId) || auditId <= 0) throw new Error('شناسهٔ پرونده نامعتبر است.');
  const { getCurrentUniversity } = await import('@/lib/university-scope');
  const uni = await getCurrentUniversity().catch(() => null);
  const uid = Number(uni?.id ?? 0);
  if (!Number.isFinite(uid) || uid <= 0) throw new Error('دانشگاه فعال نامشخص است — دسترسی رد شد.');
  const [row] = await db.select({ universityId: students.universityId })
    .from(graduation_audits)
    .innerJoin(students, eq(students.id, graduation_audits.studentId))
    .where(eq(graduation_audits.id, auditId))
    .limit(1);
  if (!row) throw new Error('پرونده یافت نشد.');
  if (Number(row.universityId) !== uid) throw new Error('این پرونده متعلق به دانشگاه دیگری است.');
}

export async function approveByHead(auditId: number, userId: number, note?: string) {
  await assertDossierTenant(auditId);
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  await db.update(graduation_audits).set({
    headApprovalStatus: 1, headApprovedBy: userId, headApprovedAt: new Date(),
    headNote: note ?? null, lastEventAt: new Date(),
  }).where(eq(graduation_audits.id, auditId));
  return advanceDossier(auditId);
}

export async function holdDossier(auditId: number, reason: string) {
  await assertDossierTenant(auditId);
  await db.update(graduation_audits).set({ workflowStatus: 'ON_HOLD', note: reason, lastEventAt: new Date() })
    .where(eq(graduation_audits.id, auditId));
  const [a] = await db.select({ studentId: graduation_audits.studentId }).from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (a) {
    const [stu] = await db.select({ userId: students.userId }).from(students).where(eq(students.id, a.studentId)).limit(1);
    if (stu) await notifyUser(stu.userId, 'GRADUATION_HOLD', `پروندهٔ فارغ‌التحصیلی شما متوقف شد: ${reason}`);
  }
  return { ok: true };
}

/** رفع توقف: پرونده دوباره وارد چرخهٔ خودکار می‌شود */
export async function resumeDossier(auditId: number) {
  await assertDossierTenant(auditId);
  await db.update(graduation_audits).set({ workflowStatus: 'CATALOG_REVIEW', note: null, lastEventAt: new Date() })
    .where(eq(graduation_audits.id, auditId));
  return advanceDossier(auditId);
}

// ───────────────────── مرحله: ایرانداک ─────────────────────

export async function runIrandoc(auditId: number, params?: { trackingCode?: string; thesisTitle?: string }) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  if (!a.thesisRequired) {
    await db.update(graduation_audits).set({ irandocStatus: 'SKIPPED', lastEventAt: new Date() }).where(eq(graduation_audits.id, auditId));
    return { ok: true, skipped: true };
  }

  const [stu] = await db.select({
    userId: students.userId, nationalCodeEnc: users.nationalCodeEnc, studentCode: students.studentCode,
  }).from(students).innerJoin(users, eq(users.id, students.userId)).where(eq(students.id, a.studentId)).limit(1);

  const tracking = params?.trackingCode?.trim() || a.irandocTrackingCode || '';
  if (!tracking) throw new Error('کد رهگیری ثبت پایان‌نامه در ایرانداک وارد نشده است.');
  const title = params?.thesisTitle?.trim() || a.thesisTitle || 'پایان‌نامه';
  const configuredThreshold = await maxSimilarityThreshold();

  const stuNc = decryptPii(stu?.nationalCodeEnc) || '';
  const r = await executeIrandocCheck({
    nationalCode: stuNc, trackingCode: tracking,
    thesisTitle: title, maxAllowedThreshold: configuredThreshold,
  });

  // خطای سرویس/نبود کد ملی هرگز «رد» ثبت نمی‌شود؛ پرونده در انتظار بررسی کارشناس می‌ماند.
  const inconclusive = !stuNc
    || r.status === 'FAILED'
    || r.decision === 'MANUAL_REVIEW'
    || !Number.isFinite(r.similarityPercentage);
  const threshold = effectiveSimilarityThreshold(configuredThreshold, r.maxAllowedThreshold);
  const passed = !inconclusive && r.decision === 'AUTO_APPROVE'
    && Number(r.similarityPercentage) <= threshold;

  await db.update(graduation_audits).set({
    irandocTrackingCode: tracking, thesisTitle: title,
    irandocSimilarityScore: inconclusive ? null : String(r.similarityPercentage),
    irandocStatus: inconclusive ? 'PENDING' : passed ? 'PASSED' : 'REJECTED',
    irandocCheckedAt: inconclusive ? null : new Date(), lastEventAt: new Date(),
  }).where(eq(graduation_audits.id, auditId));

  if (stu) {
    await notifyUser(stu.userId, 'GRADUATION_IRANDOC',
      inconclusive
        ? IRANDOC_INCONCLUSIVE_MSG
        : passed
          ? `استعلام همانندجویی پایان‌نامه انجام شد: ${r.similarityPercentage}٪ (مجاز تا ${threshold}٪).`
          : `درصد همانندجویی پایان‌نامه (${r.similarityPercentage}٪) بیش از سقف مجاز (${threshold}٪) است؛ برای اصلاح با تحصیلات تکمیلی تماس بگیرید.`);
  }

  log.info('irandoc_checked', { auditId, similarity: r.similarityPercentage, passed, inconclusive });
  if (passed) await advanceDossier(auditId);
  return { ok: true, passed, inconclusive, similarity: r.similarityPercentage, message: inconclusive ? IRANDOC_INCONCLUSIVE_MSG : r.message };
}

// ───────────────── مرحله: تسویه‌حساب موازی ─────────────────

/** بدهی مالی دانشجو از دفتر مالی کانونی (بدهی − اعتبار) */
export async function financeBalance(studentId: number): Promise<number> {
  // 🔒 پیش‌تر این تابع روی نوع تراکنشِ ناموجود 'DEBIT' ساخته شده بود ⇒ بدهی
  //    همیشه صفر و مانده = −Σ(CREDIT) می‌شد؛ نتیجه: دانشجوی **بدهکار** در
  //    runAutoClearance «تسویه» علامت می‌خورد و پروندهٔ فراغت جلو می‌رفت.
  //    اکنون از واژگان کانونی `ledgerBalance` استفاده می‌کند.
  const rows = await db
    .select({ transactionType: student_ledger.transactionType, amount: student_ledger.amount })
    .from(student_ledger)
    .where(eq(student_ledger.studentId, studentId));
  return Math.max(0, Math.round(ledgerBalance(rows)));
}

/** ساخت چک‌لیست و اجرای بررسی‌های خودکار — همهٔ دپارتمان‌ها هم‌زمان */
export async function startClearance(auditId: number) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  const deps = await listDepartments();

  for (const d of deps) {
    await db.insert(clearance_checklist).values({
      studentId: a.studentId, auditId, department: d.code, status: 'PENDING',
    }).onConflictDoNothing();
  }
  await db.update(graduation_audits).set({ workflowStatus: 'CLEARANCE', lastEventAt: new Date() })
    .where(eq(graduation_audits.id, auditId));

  const [stu] = await db.select({ userId: students.userId }).from(students).where(eq(students.id, a.studentId)).limit(1);
  for (const d of deps) {
    await notifyRole(d.responsibleRoleCode, 'CLEARANCE_REQUEST',
      `درخواست تسویه‌حساب «${d.title}» برای یک دانش‌آموخته در انتظار بررسی است.`);
  }
  if (stu) await notifyUser(stu.userId, 'GRADUATION_CLEARANCE', 'مرحلهٔ تسویه‌حساب پروندهٔ شما به‌صورت هم‌زمان در همهٔ واحد‌ها آغاز شد.');

  return runAutoClearance(auditId);
}

/** تأیید خودکار: هرجا سیستم بتواند خودش قضاوت کند، کارشناس درگیر نمی‌شود */
export async function runAutoClearance(auditId: number) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  const deps = await listDepartments();
  const rows = await db.select().from(clearance_checklist).where(eq(clearance_checklist.auditId, auditId));

  let autoCleared = 0; let withDebt = 0;
  for (const row of rows) {
    if (row.status === 'CLEARED' || row.status === 'WAIVED') continue;
    const dep = deps.find(d => d.code === row.department);
    if (!dep) continue;

    if (dep.autoCheck === 'FINANCE_LEDGER') {
      const balance = await financeBalance(a.studentId);
      const cleared = balance <= 0;
      await db.update(clearance_checklist).set({
        status: cleared ? 'CLEARED' : 'HAS_DEBT',
        amountDue: String(Math.max(0, balance)),
        detail: cleared ? 'بدهی مالی صفر است — تأیید خودکار سیستم.' : `مانده بدهی: ${Math.max(0, balance).toLocaleString('fa-IR')} ریال`,
        autoChecked: 1, resolvedAt: cleared ? new Date() : null,
      }).where(eq(clearance_checklist.id, row.id));
      cleared ? autoCleared++ : withDebt++;
    } else if (dep.autoCheck === 'HTTP_API' && dep.apiUrl) {
      // سرویس بیرونی (کتابخانه/خوابگاه): پاسخ باید {cleared:boolean, amountDue?:number, detail?:string} باشد
      try {
        const timeout = (await getNumber('API_TIMEOUT_SECONDS', 10)) * 1000;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeout);
        // گارد SSRF: نشانی از پنل مدیر (clearance_departments.apiUrl) می‌آید —
        // فقط https + بدون userinfo + مقصد عمومی (یا میزبان مجازِ AFAGH_SSRF_ALLOW_HOSTS).
        const apiUrl = new URL(dep.apiUrl);
        apiUrl.searchParams.set('studentId', String(a.studentId));
        const resp = await ssrfFetch(apiUrl.toString(), { signal: ctrl.signal });
        clearTimeout(t);
        const j = (await resp.json()) as { cleared?: boolean; amountDue?: number; detail?: string };
        await db.update(clearance_checklist).set({
          status: j.cleared ? 'CLEARED' : 'HAS_DEBT',
          amountDue: String(Math.round(Number(j.amountDue ?? 0))),
          detail: j.detail ?? (j.cleared ? 'تأیید خودکار سرویس بیرونی.' : 'بدهی/امانت باز طبق سرویس بیرونی.'),
          autoChecked: 1, resolvedAt: j.cleared ? new Date() : null,
        }).where(eq(clearance_checklist.id, row.id));
        j.cleared ? autoCleared++ : withDebt++;
      } catch (e) {
        await db.update(clearance_checklist).set({
          detail: `سرویس «${dep.title}» پاسخ نداد؛ نیاز به بررسی کارشناس. (${(e as Error).message.slice(0, 80)})`,
        }).where(eq(clearance_checklist.id, row.id));
      }
    }
  }

  log.info('auto_clearance', { auditId, autoCleared, withDebt });

  // اگر جایی بدهی/امانت باز ماند، فهرستش را با پیامک/پیام‌رسان به دانشجو می‌گوییم
  if (withDebt > 0) {
    const fresh = await db.select().from(clearance_checklist).where(eq(clearance_checklist.auditId, auditId));
    const debts = fresh.filter(r => r.status === 'HAS_DEBT');
    const [stu] = await db.select({ userId: students.userId }).from(students).where(eq(students.id, a.studentId)).limit(1);
    if (stu && debts.length) {
      const lines = debts.map(r => {
        const title = deps.find(d => d.code === r.department)?.title ?? r.department;
        const amount = Number(r.amountDue ?? 0);
        return `• ${title}${amount > 0 ? ` — ${amount.toLocaleString('fa-IR')} ریال` : ''}`;
      });
      await notifyUser(stu.userId, 'GRADUATION_CLEARANCE_DEBT',
        ['برای ادامهٔ فرآیند فارغ‌التحصیلی، تسویه‌حساب موارد زیر باقی مانده است:', ...lines,
          'پس از تسویه، سامانه به‌صورت خودکار وضعیت را سبز می‌کند و نیازی به مراجعهٔ حضوری نیست.'].join('\n'));
    }
  }

  await advanceDossier(auditId);
  return { ok: true, autoCleared, withDebt };
}

export async function setClearance(input: {
  checklistId: number; status: 'CLEARED' | 'HAS_DEBT' | 'WAIVED' | 'PENDING';
  detail?: string; amountDue?: number; userId: number;
}) {
  const [row] = await db.select().from(clearance_checklist).where(eq(clearance_checklist.id, input.checklistId)).limit(1);
  if (!row) throw new Error('ردیف تسویه یافت نشد.');
  await db.update(clearance_checklist).set({
    status: input.status, detail: input.detail ?? row.detail,
    amountDue: String(Math.round(input.amountDue ?? Number(row.amountDue ?? 0))),
    resolvedBy: input.userId, resolvedAt: ['CLEARED', 'WAIVED'].includes(input.status) ? new Date() : null,
    autoChecked: 0,
  }).where(eq(clearance_checklist.id, input.checklistId));
  if (row.auditId) await advanceDossier(row.auditId);
  return { ok: true };
}

// ───────────────── موتور پیشروی وضعیت ─────────────────

/** آیا هنوز منتظر ثبت درخواست کد صحت توسط دانشجو هستیم؟ */
async function sajjadPending(a: { sajjadStatus: string | null; sajjadRequestCode: string | null }) {
  if (!(await getBool('GRAD_REQUIRE_SAJJAD'))) return false;
  if (a.sajjadStatus === 'SKIPPED' || a.sajjadStatus === 'CONFIRMED') return false;
  return !a.sajjadRequestCode;
}

/** با هر رویداد، وضعیت پرونده دوباره محاسبه می‌شود (بدون دخالت انسان) */
export async function advanceDossier(auditId: number): Promise<{ status: string; changed: boolean }> {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  if (a.workflowStatus === 'ISSUED' || a.workflowStatus === 'ON_HOLD') return { status: a.workflowStatus, changed: false };

  let next: WorkflowStatus = a.workflowStatus as WorkflowStatus;

  if (!a.headApprovalStatus) next = 'HEAD_APPROVAL';
  else if (a.thesisRequired && a.irandocStatus !== 'PASSED' && a.irandocStatus !== 'SKIPPED') next = 'IRANDOC_VERIFICATION';
  else {
    const rows = await db.select().from(clearance_checklist).where(eq(clearance_checklist.auditId, auditId));
    if (!rows.length) {
      // ورود به مرحلهٔ تسویه: چک‌لیست ساخته و خودکار بررسی می‌شود
      if (a.workflowStatus !== 'CLEARANCE') {
        await startClearance(auditId);
        return { status: 'CLEARANCE', changed: true };
      }
      next = 'CLEARANCE';
    } else if (rows.some(r => r.status !== 'CLEARED' && r.status !== 'WAIVED')) {
      next = 'CLEARANCE';
    } else if (await sajjadPending(a)) {
      // همهٔ امضا‌ها گرفته شده؛ پیش از ارجاع به کارشناس صدور مدرک، خودِ دانشجو
      // باید در سامانهٔ سجاد درخواست کد صحت ثبت کند و کد رهگیری را وارد کند.
      next = 'SAJJAD_REQUEST';
    } else {
      const needPhoto = await getBool('GRAD_REQUIRE_PHOTO');
      const fee = Number(a.stampFeeAmount ?? 0);
      const photoOk = !needPhoto || !!a.photoDocumentId;
      const feeOk = fee <= 0 || a.stampFeePaid === 1;
      next = photoOk && feeOk ? 'READY_TO_ISSUE' : 'FINAL_DOCS';
    }
  }

  if (next === a.workflowStatus) return { status: next, changed: false };

  await db.update(graduation_audits).set({
    workflowStatus: next, lastEventAt: new Date(),
    finalDocsAt: next === 'READY_TO_ISSUE' ? new Date() : a.finalDocsAt,
  }).where(eq(graduation_audits.id, auditId));

  const [stu] = await db.select({ userId: students.userId }).from(students).where(eq(students.id, a.studentId)).limit(1);
  if (stu) {
    if (next === 'SAJJAD_REQUEST') {
      await notifyUser(stu.userId, 'GRADUATION_SAJJAD',
        'تمام تأییدیه‌ها و تسویه‌حساب‌های پروندهٔ شما کامل شد. برای ادامه، لازم است در «سامانهٔ سجاد» (portal.saorg.ir) درخواست «کد صحت مدرک» ثبت کنید و کد رهگیری آن را در بخش «فارغ‌التحصیلی من» وارد نمایید؛ پس از آن پرونده به کارشناس صدور مدرک ارجاع می‌شود.');
    } else if (next === 'FINAL_DOCS') {
      const parts = ['تمام تأییدیه‌های سیستمی پروندهٔ شما سبز شد.'];
      if (await getBool('GRAD_REQUIRE_PHOTO')) parts.push('لطفاً عکس ۴×۳ جدید خود را بارگذاری کنید');
      if (Number(a.stampFeeAmount ?? 0) > 0) parts.push(`هزینهٔ تمبر ابطال (${Number(a.stampFeeAmount).toLocaleString('fa-IR')} ریال) را پرداخت نمایید`);
      await notifyUser(stu.userId, 'GRADUATION_FINAL_DOCS', parts.join(' — ') + '.');
    } else if (next === 'READY_TO_ISSUE') {
      await notifyUser(stu.userId, 'GRADUATION_READY', 'پروندهٔ فارغ‌التحصیلی شما کامل شد و در نوبت صدور گواهینامهٔ موقت است.');
      await notifyRole('EDU_EXPERT', 'GRADUATION_READY', 'یک پرونده آمادهٔ صدور گواهینامهٔ موقت است.');
    }
  }
  log.info('dossier_advanced', { auditId, from: a.workflowStatus, to: next });
  return { status: next, changed: true };
}

// ───────────── درخواست کد صحت در سجاد (اقدام خودِ دانشجو) ─────────────

/** نشانی پورتال سجاد برای راهنمایی دانشجو (قابل تغییر از تنظیمات) */
export async function sajjadPortalUrl() {
  const v = await getSetting('SAJJAD_PORTAL_URL');
  return v && isSafeLinkUrl(v) ? v : 'https://portal.saorg.ir';
}

/** ثبت کد رهگیری درخواست کد صحت که دانشجو در سامانهٔ سجاد گرفته است */
export async function submitSajjadRequest(auditId: number, code: string) {
  const trimmed = code.trim();
  if (trimmed.length < 4) throw new Error('کد رهگیری درخواست سجاد را کامل وارد کنید.');
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');

  await db.update(graduation_audits).set({
    sajjadRequestCode: trimmed, sajjadStatus: 'SUBMITTED',
    sajjadRequestedAt: new Date(), lastEventAt: new Date(),
  }).where(eq(graduation_audits.id, auditId));

  await notifyRole('EDU_EXPERT', 'GRADUATION_SAJJAD_SUBMITTED',
    `دانشجو کد رهگیری درخواست سجاد (${trimmed}) را ثبت کرد؛ پرونده آمادهٔ پیگیری کد صحت است.`);
  log.info('sajjad_submitted', { auditId });
  return advanceDossier(auditId);
}

/** معافیت/رد کردن گام سجاد توسط کارشناس (مثلاً مقاطع یا موارد خاص) */
export async function waiveSajjad(auditId: number, note?: string) {
  await db.update(graduation_audits).set({
    sajjadStatus: 'SKIPPED', headNote: note ?? undefined, lastEventAt: new Date(),
  }).where(eq(graduation_audits.id, auditId));
  return advanceDossier(auditId);
}

// ───────────────── مدارک پایانی (تنها گام دانشجو) ─────────────────

export async function setFinalPhoto(auditId: number, documentId: number) {
  await db.update(graduation_audits).set({ photoDocumentId: documentId, lastEventAt: new Date() })
    .where(eq(graduation_audits.id, auditId));
  return advanceDossier(auditId);
}

/**
 * هزینهٔ تمبر ابطال — فقط کارشناس مالی می‌تواند آن را «پرداخت‌شده» کند.
 *
 * ⛔ پیش از این، اکشن دانشجویی (`payStampAction`) همین کار را می‌کرد و بدون
 * هیچ درگاه یا رسیدی، ردیف `CREDIT` در `student_ledger` می‌نوشت؛ یعنی دانشجو
 * با یک کلیک بدهی خودش را در دفتر مالی پاک می‌کرد (forge).
 * حالا نوشتن به دفتر فقط از `settleStampFeeByFinance` انجام می‌شود: نقش مالی،
 * تراکنش اتمیک، قفل ردیف و ممیزی.
 */
export async function settleStampFeeByFinance(auditId: number, actorUserId: number) {
  // 🔒 مرز دانشگاه: کارشناس مالی هر دانشگاه فقط پروندهٔ دانشگاه خودش را تسویه کند.
  //    قبلاً با auditId دلخواه، ردیف PAYMENT در دفتر مالی دانشگاه دیگر نوشته می‌شد.
  await assertDossierTenant(auditId);
  return db.transaction(async (tx) => {
    // 🔒 قفل ردیف: دو کارشناس همزمان نتوانند دو بار ثبت کنند
    const rows = await tx.execute(sql`
      SELECT id, "studentId", "graduationTermId", "universityId",
             "stampFeeAmount", "stampFeePaid"
      FROM graduation_audits WHERE id = ${auditId} FOR UPDATE`);
    const a = rows.rows[0] as any;
    if (!a) throw new Error('پرونده یافت نشد.');
    if (a.stampFeePaid) throw new Error('این هزینه پیش‌تر تسویه شده است.');

    const fee = safeRials(String(a.stampFeeAmount ?? '0'));
    if (fee === null || fee <= 0) throw new Error('مبلغ هزینهٔ تمبر نامعتبر یا صفر است.');

    const [led] = await tx.insert(student_ledger).values({
      studentId: a.studentId,
      termId: a.graduationTermId ?? null,
      transactionType: 'PAYMENT',           // پرداخت واقعی، نه «اعتبار» رایگان
      amount: String(fee),
      description: 'پرداخت هزینهٔ تمبر ابطال دانشنامه (تأیید واحد مالی)',
      universityId: a.universityId ?? null,
    }).returning({ id: student_ledger.id });

    const upd = await tx.update(graduation_audits)
      .set({ stampFeePaid: 1, lastEventAt: new Date() })
      .where(sql`id = ${auditId} AND "stampFeePaid" = 0`);
    if (upd.rowCount !== 1) {
      throw new Error('وضعیت پرونده در همین لحظه تغییر کرد؛ دوباره تلاش کنید.');
    }

    await appendAudit(tx, {
      action: 'GRADUATION_STAMP_FEE_SETTLED',
      entityType: 'graduation_audits',
      entityId: auditId,
      actorUserId: actorUserId ?? null,
      details: JSON.stringify({ studentId: a.studentId, ledgerTxnId: led?.id ?? null, amount: fee }),
    });
    return { ok: true as const, ledgerTxnId: led?.id ?? null, amount: fee };
  });
}

// ───────────────────── صدور مدرک ─────────────────────

const rnd = (n: number) => crypto.randomBytes(n).toString('hex').toUpperCase().slice(0, n * 2);

/**
 * سریال‌سازی قطعی (کلید‌های مرتب) — PostgreSQL در ستون jsonb ترتیب کلید‌ها را
 * حفظ نمی‌کند، پس هش باید روی شکل نرمال‌شده محاسبه شود تا استعلام بعدی هم بخواند.
 */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
}

function degreeHash(serialNo: string, verifyCode: string, snapshot: unknown, ministryCode: string | null) {
  return crypto.createHash('sha256')
    .update(`${serialNo}|${verifyCode}|${canonical(snapshot)}|${ministryCode ?? ''}`)
    .digest('hex');
}

export async function issueDegree(input: {
  auditId: number; degreeType: 'TEMPORARY' | 'PERMANENT' | 'TRANSCRIPT'; userId: number;
  ministryVerificationCode?: string;
}) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, input.auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  if (input.degreeType !== 'TRANSCRIPT' && a.workflowStatus !== 'READY_TO_ISSUE' && a.workflowStatus !== 'ISSUED') {
    throw new Error('پرونده هنوز آمادهٔ صدور نیست؛ مراحل تسویه و مدارک پایانی باید کامل شود.');
  }
  const [s] = await db.select({
    studentCode: students.studentCode, entryYear: students.entryYear,
    firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
    majorName: majors.name, degreeTitle: degree_level_configs.title,
    universityId: students.universityId,
  }).from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(eq(students.id, a.studentId)).limit(1);

  /**
   * الزام «کد صحت وزارت علوم» از «تعریف مدرک» خوانده می‌شود، نه از کد.
   * پیش‌فرضِ تعریفِ نبوده = همان رفتار قبلی (فقط دانشنامه الزام دارد)؛ اما
   * مدیر آموزش می‌تواند برای هر نوع مدرک این الزام را در `/admin/documents/templates`
   * روشن/خاموش کند. شکست خواندن تعریف نباید صدور را بشکند → fail-safe به رفتار قبلی.
   */
  const degreeDef = await effectiveDocTemplate(degreeTypeToKind(input.degreeType), s?.universityId ?? null).catch(() => null);
  const needsMinistryCode = degreeDef ? degreeDef.requiresMinistryCode : input.degreeType === 'PERMANENT';
  if (needsMinistryCode && !input.ministryVerificationCode) {
    const existingCode = (await db.select({ code: issued_degrees.ministryVerificationCode }).from(issued_degrees)
      .where(and(eq(issued_degrees.studentId, a.studentId), sql`${issued_degrees.ministryVerificationCode} is not null`)).limit(1))[0]?.code;
    if (!existingCode) throw new Error('برای این مدرک، ابتدا «کد صحت» وزارت علوم (سجاد) باید دریافت شود.');
    // استفادهٔ مجدد از کد صحت قبلی: مقدار خام هرگز لاگ نمی‌شود (فقط ۴ رقم آخر)
    log.warn('degree_verification_code_reused', { studentId: a.studentId, codeSuffix: existingCode.slice(-4) });
    input.ministryVerificationCode = existingCode;
  }

  const prefix = (await getSetting('GRAD_SERIAL_PREFIX')) || 'AF';
  const year = new Date().getFullYear();
  // سریال بدون studentCode (عدم نشت شناسه) + بخش تصادفی؛ یکتایی در حلقه تضمین می‌شود
  let serialNo = '';
  for (let i = 0; i < 5; i++) {
    const cand = `${prefix}-${input.degreeType[0]}${year}-${rnd(4)}`;
    const [dup] = await db.select({ id: issued_degrees.id }).from(issued_degrees).where(eq(issued_degrees.serialNo, cand)).limit(1);
    if (!dup) { serialNo = cand; break; }
  }
  if (!serialNo) serialNo = `${prefix}-${input.degreeType[0]}${year}-${rnd(6)}`;
  // کد استعلام ۱۲۸ بیتی تصادفی (32 رقم hex)؛ یکتایی در حلقه تضمین می‌شود
  let verifyCode = '';
  for (let i = 0; i < 5; i++) {
    const cand = crypto.randomBytes(16).toString('hex').toUpperCase();
    const [dup] = await db.select({ id: issued_degrees.id }).from(issued_degrees).where(eq(issued_degrees.verifyCode, cand)).limit(1);
    if (!dup) { verifyCode = cand; break; }
  }
  if (!verifyCode) verifyCode = crypto.randomBytes(16).toString('hex').toUpperCase();

  const snapshot = {
    fullName: `${s.firstName} ${s.lastName}`,
    nationalCodeMasked: String(decryptPii(s.nationalCodeEnc) || '').replace(/^(\d{3})\d{4}(\d{3})$/, '$1****$2'),
    studentCode: s.studentCode, major: s.majorName, degree: s.degreeTitle,
    gpa: a.gpa, passedUnits: a.passedUnits, entryYear: s.entryYear,
    issuedAtIso: new Date().toISOString(), degreeType: input.degreeType,
  };
  const documentHash = degreeHash(serialNo, verifyCode, snapshot, input.ministryVerificationCode ?? null);

  // ── چهار نوشتار حیاتی در یک تراکنش: اگر هر یک شکست بخورد، هیچ‌کدام اعمال
  //    نمی‌شود — مدرک صادرشده بدون «GRADUATED» شدن دانشجو باقی نمی‌ماند (و برعکس).
  let deg: typeof issued_degrees.$inferSelect | null = null;
  let studentUserId: number | null = null;

  await db.transaction(async tx => {
    const [inserted] = await tx.insert(issued_degrees).values({
      studentId: a.studentId, degreeType: input.degreeType, serialNo, verifyCode,
      ministryVerificationCode: input.ministryVerificationCode ?? null,
      documentHash, snapshot: snapshot as never, issuedByUserId: input.userId,
    }).returning();
    deg = inserted;

    if (input.degreeType !== 'TRANSCRIPT') {
      await tx.update(graduation_audits).set({
        workflowStatus: 'ISSUED', completedAt: new Date(), lastEventAt: new Date(),
      }).where(eq(graduation_audits.id, input.auditId));
      await tx.update(students).set({ status: 'GRADUATED' }).where(eq(students.id, a.studentId));
      await tx.insert(alumni_profiles).values({ studentId: a.studentId }).onConflictDoNothing();
      const [stu] = await tx.select({ userId: students.userId }).from(students).where(eq(students.id, a.studentId)).limit(1);
      studentUserId = stu?.userId ?? null;
    }
  });

  // اعلان پس از commit شدن تراکنش — تا تراکنش کوتاه بماند
  if (input.degreeType !== 'TRANSCRIPT' && studentUserId) {
    await notifyUser(studentUserId, 'DEGREE_ISSUED',
      `${input.degreeType === 'PERMANENT' ? 'دانشنامهٔ' : 'گواهینامهٔ موقت'} شما با شمارهٔ ${serialNo} صادر شد. از «پورتال دانش‌آموختگان» قابل مشاهده و استعلام است.`);
  }

  log.info('degree_issued', { studentId: a.studentId, type: input.degreeType, serialNo });
  return deg!;
}

/** دریافت «کد صحت» از سامانهٔ سجاد (وزارت علوم) — پیش‌نیاز دانشنامه */
export async function requestMinistryCode(auditId: number) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('پرونده یافت نشد.');
  // کد صحت فقط وقتی قابل پیگیری است که خودِ دانشجو درخواستش را در سجاد ثبت کرده باشد
  if (await sajjadPending(a)) {
    throw new Error('ابتدا دانشجو باید در سامانهٔ سجاد درخواست کد صحت ثبت و کد رهگیری را در پرونده وارد کند.');
  }
  const [s] = await db.select({
    studentCode: students.studentCode, nationalCodeEnc: users.nationalCodeEnc,
    firstName: users.firstName, lastName: users.lastName,
  }).from(students).innerJoin(users, eq(users.id, students.userId)).where(eq(students.id, a.studentId)).limit(1);

  const base = (await getSetting('SAJJAD_BASE_URL')).replace(/\/+$/, '');
  let code: string;
  let online = false;
  if (base) {
    try {
      const timeout = (await getNumber('API_TIMEOUT_SECONDS', 10)) * 1000;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeout);
      // گارد SSRF: SAJJAD_BASE_URL از تنظیمات می‌آید (allow-list: saorg.ir)
      const resp = await ssrfFetch(`${base}/degree-verification`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${await getSetting('IRANDOC_TOKEN')}` },
        body: JSON.stringify({
          national_id: decryptPii(s.nationalCodeEnc), student_code: s.studentCode,
          full_name: `${s.firstName} ${s.lastName}`, request_code: a.sajjadRequestCode ?? null,
        }),
      }, { settingKey: 'SAJJAD_BASE_URL' });
      clearTimeout(t);
      const j = (await resp.json()) as { verificationCode?: string; code?: string };
      code = String(j.verificationCode || j.code || '');
      online = !!code;
    } catch {
      code = '';
    }
  } else code = '';

  if (!code) {
    // سرویس سجاد پیکربندی نشده یا در دسترس نیست: کد محلی تصادفی با پیشوند مشخص
    // تا پرونده قفل نشود — هرگز مشتق از PII (کد ملی/شماره دانشجویی) نیست.
    code = `LOCAL-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  }

  await db.update(graduation_audits).set({
    note: `کد صحت: ${code}`, sajjadStatus: 'CONFIRMED', sajjadConfirmedAt: new Date(), lastEventAt: new Date(),
  }).where(eq(graduation_audits.id, auditId));
  return { ok: true, code, online };
}

export async function markDelivered(degreeId: number, deliveredTo: string) {
  await db.update(issued_degrees).set({ isDelivered: 1, deliveredAt: new Date(), deliveredTo })
    .where(eq(issued_degrees.id, degreeId));
  return { ok: true };
}

/** استعلام عمومی مدرک با کد QR (بدون نیاز به ورود) */
export async function verifyDegree(verifyCode: string) {
  const [d] = await db.select().from(issued_degrees).where(eq(issued_degrees.verifyCode, verifyCode.trim().toUpperCase())).limit(1);
  if (!d) return { found: false as const };
  const snap = (d.snapshot ?? {}) as Record<string, unknown>;
  const expected = degreeHash(d.serialNo, d.verifyCode, snap, d.ministryVerificationCode ?? null);
  return {
    found: true as const,
    valid: !d.revokedAt && expected === d.documentHash,
    revoked: !!d.revokedAt,
    revokeReason: d.revokeReason,
    serialNo: d.serialNo, degreeType: d.degreeType,
    ministryVerificationCode: d.ministryVerificationCode,
    issuedAt: d.issuedAt, snapshot: snap, documentHash: d.documentHash,
  };
}

// ───────────────────── نما‌ها ─────────────────────

export type DossierView = Awaited<ReturnType<typeof getDossier>>;

export async function getDossier(auditId: number) {
  // 🔒 خواندنِ پرونده هم مرز دانشگاهی دارد (قبلاً با auditId دلخواه، پروندهٔ
  //    دانشگاه دیگر — با نام/کد دانشجو و مبالغ — خوانده می‌شد).
  await assertDossierTenant(auditId);
  return dossierView(auditId);
}

/**
 * نمای پرونده **بدون** گارد دانشگاهی — فقط برای مسیر‌هایی که پیش‌تر خودشان
 * مالکیت را ثابت کرده‌اند (نمای دانشجوی خودش). هرگز از actions فراخوانی نشود.
 */
async function dossierView(auditId: number) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) return null;
  const [s] = await db.select({
    studentCode: students.studentCode, firstName: users.firstName, lastName: users.lastName,
    majorName: majors.name, degreeTitle: degree_level_configs.title, status: students.status,
  }).from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(eq(students.id, a.studentId)).limit(1);
  const checklist = await db.select().from(clearance_checklist)
    .where(eq(clearance_checklist.auditId, auditId));
  const deps = await listDepartments(false);
  const degrees = await db.select().from(issued_degrees)
    .where(eq(issued_degrees.studentId, a.studentId)).orderBy(desc(issued_degrees.id));
  const [stuUser] = await db.select({ userId: students.userId }).from(students).where(eq(students.id, a.studentId)).limit(1);
  const deliveries = stuUser ? await deliveriesForUser(stuUser.userId, 12) : [];

  return {
    audit: {
      ...a,
      missingCourses: (a.missingCourses ?? []) as { code: string; title: string; units: number }[],
      startedAt: a.startedAt?.toISOString() ?? null,
      lastEventAt: a.lastEventAt?.toISOString() ?? null,
      completedAt: a.completedAt?.toISOString() ?? null,
      headApprovedAt: a.headApprovedAt?.toISOString() ?? null,
      irandocCheckedAt: a.irandocCheckedAt?.toISOString() ?? null,
      sajjadRequestedAt: a.sajjadRequestedAt?.toISOString() ?? null,
      sajjadConfirmedAt: a.sajjadConfirmedAt?.toISOString() ?? null,
      finalDocsAt: a.finalDocsAt?.toISOString() ?? null,
    },
    student: {
      studentCode: s?.studentCode ?? '', fullName: `${s?.firstName ?? ''} ${s?.lastName ?? ''}`.trim(),
      majorName: s?.majorName ?? null, degreeTitle: s?.degreeTitle ?? null, status: s?.status ?? '',
    },
    checklist: checklist.map(c => ({
      id: c.id, department: c.department,
      title: deps.find(d => d.code === c.department)?.title ?? c.department,
      status: c.status, amountDue: Number(c.amountDue ?? 0), detail: c.detail,
      autoChecked: c.autoChecked === 1,
      resolvedAt: c.resolvedAt ? c.resolvedAt.toISOString() : null,
    })),
    degrees: degrees.map(d => ({
      id: d.id, degreeType: d.degreeType, serialNo: d.serialNo, verifyCode: d.verifyCode,
      ministryVerificationCode: d.ministryVerificationCode, isDelivered: d.isDelivered === 1,
      issuedAt: d.issuedAt.toISOString(), documentHash: d.documentHash,
    })),
    deliveries,
  };
}

export async function listDossiers(filter: { status?: string; q?: string; universityId?: number } = {}) {
  const conds = [];
  if (filter.status && filter.status !== 'ALL') conds.push(eq(graduation_audits.workflowStatus, filter.status));
  // 🔒 همیشه شرط دانشگاه را بگذار؛ `0`/خالی یعنی «هیچ پرونده‌ای»، نه «همهٔ دانشگاه‌ها».
  conds.push(isRealUniversityId(filter.universityId)
    ? eq(students.universityId, filter.universityId)
    : sql`1 = 0`);
  const rows = await db.select({
    id: graduation_audits.id, studentId: graduation_audits.studentId,
    workflowStatus: graduation_audits.workflowStatus, gpa: graduation_audits.gpa,
    passedUnits: graduation_audits.passedUnits, requiredUnits: graduation_audits.requiredUnits,
    headApprovalStatus: graduation_audits.headApprovalStatus,
    thesisRequired: graduation_audits.thesisRequired, irandocStatus: graduation_audits.irandocStatus,
    startedAt: graduation_audits.startedAt, lastEventAt: graduation_audits.lastEventAt,
    studentCode: students.studentCode, firstName: users.firstName, lastName: users.lastName,
    majorName: majors.name, degreeTitle: degree_level_configs.title,
  }).from(graduation_audits)
    .innerJoin(students, eq(students.id, graduation_audits.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(conds.length ? and(...conds) : sql`true`)
    .orderBy(desc(graduation_audits.lastEventAt)).limit(300);

  const q = filter.q?.trim();
  const out = rows.map(r => ({
    id: r.id, studentId: r.studentId, workflowStatus: r.workflowStatus,
    gpa: r.gpa == null ? null : Number(r.gpa),
    passedUnits: Number(r.passedUnits ?? 0), requiredUnits: Number(r.requiredUnits ?? 0),
    headApproved: r.headApprovalStatus === 1, thesisRequired: r.thesisRequired === 1,
    irandocStatus: r.irandocStatus, studentCode: r.studentCode,
    fullName: `${r.firstName} ${r.lastName}`, majorName: r.majorName, degreeTitle: r.degreeTitle,
    startedAt: r.startedAt ? r.startedAt.toISOString() : null,
    lastEventAt: r.lastEventAt ? r.lastEventAt.toISOString() : null,
  }));
  return q ? out.filter(r => r.studentCode.includes(q) || r.fullName.includes(q)) : out;
}

export async function pipelineStats({ universityId }: { universityId?: number } = {}) {
  // 🔒 بدون دانشگاه معتبر هیچ آماری برنگردان (قبلاً undefined یعنی همهٔ دانشگاه‌ها)
  const whereCond = isRealUniversityId(universityId)
    ? eq(students.universityId, universityId)
    : sql`1 = 0`;
  const rows = await db.select({
    status: graduation_audits.workflowStatus, n: sql<number>`count(*)::int`,
  }).from(graduation_audits)
    .innerJoin(students, eq(students.id, graduation_audits.studentId))
    .where(whereCond)
    .groupBy(graduation_audits.workflowStatus);
  const map = new Map(rows.map(r => [r.status, Number(r.n)]));
  const [issued] = await db.select({ n: sql<number>`count(*)::int` }).from(issued_degrees);
  const [undelivered] = await db.select({ n: sql<number>`count(*)::int` }).from(issued_degrees).where(eq(issued_degrees.isDelivered, 0));
  return {
    steps: WORKFLOW_STEPS.map(s => ({ code: s.code, title: s.title, count: map.get(s.code) ?? 0 })),
    onHold: map.get('ON_HOLD') ?? 0,
    issuedDocs: Number(issued?.n ?? 0),
    undelivered: Number(undelivered?.n ?? 0),
  };
}

/** نمای دانشجو: نوار پیشرفت + تنها کاری که از خودش خواسته شده */
export async function getStudentTracker(studentId: number) {
  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.studentId, studentId)).limit(1);
  if (!a) {
    const audit = await auditStudent(studentId);
    return { open: false as const, audit };
  }
  const full = await dossierView(a.id);
  const needPhoto = await getBool('GRAD_REQUIRE_PHOTO');
  const sajjadRequired = await getBool('GRAD_REQUIRE_SAJJAD') && a.sajjadStatus !== 'SKIPPED';
  const steps = stepsFor({ thesisRequired: a.thesisRequired === 1, sajjadRequired });
  return {
    open: true as const,
    needPhoto,
    sajjadRequired,
    needSajjad: await sajjadPending(a),
    sajjadPortal: await sajjadPortalUrl(),
    dossier: full,
    steps: steps.map(s => ({
      code: s.code, title: s.title, actor: s.actor,
      state: stepState(a.workflowStatus, s.code),
    })),
  };
}

function stepState(current: string, code: string): 'DONE' | 'CURRENT' | 'TODO' {
  const order = WORKFLOW_STEPS.map(s => s.code) as string[];
  const ci = order.indexOf(current);
  const si = order.indexOf(code);
  if (ci < 0 || si < 0) return 'TODO';
  if (si < ci) return 'DONE';
  if (si === ci) return current === 'ISSUED' ? 'DONE' : 'CURRENT';
  return 'TODO';
}

// ═══════════════════════════════════════════════════════════════════
//  Thesis Progress Tracking (پیش‌نیاز: جدول thesis_progress migration)
// ══════════════════════════════════════════════════════════════════

/** ایجاد/دریافت رکورد پیشرفت پایان‌نامه برای یک پرونده فارغ‌التحصیلی */
export async function getOrCreateThesisProgress(auditId: number) {
  
  const [existing] = await db.select().from(thesis_progress).where(eq(thesis_progress.auditId, auditId)).limit(1);
  if (existing) return existing;

  const [a] = await db.select().from(graduation_audits).where(eq(graduation_audits.id, auditId)).limit(1);
  if (!a) throw new Error('Audit not found');

  const [created] = await db.insert(thesis_progress).values({
    auditId, studentId: a.studentId,
    proposalStatus: 'NOT_STARTED',
    defenseRequestStatus: 'NOT_REQUESTED',
  }).returning();
  return created;
}

/** فاز ۱: ثبت استاد راهنما و عنوان اولیه + استعلام پیشینه ایرانداک */
export async function submitThesisTitleAndSupervisor(input: {
  auditId: number;
  supervisorId: number;
  advisorId?: number;
  titleFa: string;
  titleEn?: string;
  keywords?: string;
  abstract?: string;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  // Irandoc prior-check قبل از نوشتن پروپوزال
  let priorTracking = '', priorSim = 0, priorStatus = 'SKIPPED';
  try {
    const [stu] = await db.select({
      nationalCodeEnc: users.nationalCodeEnc,
    }).from(students).innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.id, tp.studentId)).limit(1);

    const stuNcTitle = decryptPii(stu?.nationalCodeEnc) || '';
    if (stuNcTitle) {
      const r = await executeIrandocCheck({
        nationalCode: stuNcTitle,
        trackingCode: '', // prior check doesn't need tracking code
        thesisTitle: input.titleFa,
        maxAllowedThreshold: await maxSimilarityThreshold(),
      });
      priorTracking = r.trackingCode || '';
      priorSim = r.similarityPercentage;
      priorStatus = r.decision === 'AUTO_APPROVE' ? 'PASSED' : 'REJECTED';
    }
  } catch (e) {
    log.warn('irandoc_prior_check_failed', { auditId: input.auditId, err: (e as Error).message });
  }

  const [updated] = await db.update(thesis_progress)
    .set({
      supervisorId: input.supervisorId,
      advisorId: input.advisorId,
      titleFa: input.titleFa,
      titleEn: input.titleEn,
      keywords: input.keywords,
      abstract: input.abstract,
      irandocPriorTracking: priorTracking,
      irandocPriorSimilarity: String(priorSim),
      irandocPriorStatus: priorStatus,
      irandocPriorCheckedAt: new Date(),
      proposalStatus: priorStatus === 'PASSED' ? 'NOT_STARTED' : 'PRIOR_REJECTED',
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  return { thesisProgress: updated, priorStatus, priorSim };
}

/** بازبینی دستی پیشینهٔ ایرانداک توسط کارشناس/ادمین وقتی سرویس رد کرده یا در دسترس نیست. */
export async function adminOverrideIrandocPrior(input: {
  auditId: number;
  approvedBy: number;
  note?: string;
}) {
  const tp = await getOrCreateThesisProgress(input.auditId);
  if (!tp.titleFa) throw new Error('ابتدا عنوان و استاد راهنما ثبت شود.');
  if (tp.irandocPriorStatus === 'PASSED') {
    return { thesisProgress: tp, changed: false };
  }

  const [updated] = await db.update(thesis_progress)
    .set({
      irandocPriorStatus: 'PASSED',
      irandocPriorCheckedAt: new Date(),
      proposalStatus: tp.proposalStatus === 'PRIOR_REJECTED' ? 'NOT_STARTED' : tp.proposalStatus,
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  await logIrandocCheck({
    thesisProgressId: tp.id,
    studentId: tp.studentId,
    checkType: 'PRIOR',
    trackingCode: tp.irandocPriorTracking || 'MANUAL-OVERRIDE',
    title: tp.titleFa,
    similarity: tp.irandocPriorSimilarity == null ? null : Number(tp.irandocPriorSimilarity),
    decision: 'MANUAL_REVIEW',
    raw: { manualOverride: true, approvedBy: input.approvedBy, note: input.note ?? null, previousStatus: tp.irandocPriorStatus },
  });

  return { thesisProgress: updated, changed: true };
}

/** بازبینی دستی استعلام نهایی ایرانداک توسط کارشناس/ادمین وقتی سرویس نتیجهٔ قطعی نمی‌دهد. */
export async function adminOverrideIrandocFinal(input: {
  auditId: number;
  approvedBy: number;
  note?: string;
}) {
  const tp = await getOrCreateThesisProgress(input.auditId);
  if (!tp.finalThesisFileId) {
    throw new Error('ابتدا نسخهٔ نهایی پایان‌نامه را بارگذاری کنید؛ استعلام نهایی پیش از آن مجاز نیست.');
  }
  if (tp.defenseRequestStatus !== 'PASSED') {
    throw new Error('دفاع پایان‌نامه هنوز با موفقیت برگزار نشده است؛ ثبت استعلام نهایی پیش از قبولی دفاع مجاز نیست.');
  }
  if (tp.finalIrandocStatus === 'PASSED') {
    return { thesisProgress: tp, changed: false };
  }

  const [updated] = await db.update(thesis_progress)
    .set({
      finalIrandocStatus: 'PASSED',
      finalIrandocCheckedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  await logIrandocCheck({
    thesisProgressId: tp.id,
    studentId: tp.studentId,
    checkType: 'FINAL',
    trackingCode: tp.finalIrandocTracking || 'MANUAL-OVERRIDE',
    title: tp.titleFa,
    similarity: tp.finalIrandocSimilarity == null ? null : Number(tp.finalIrandocSimilarity),
    decision: 'MANUAL_REVIEW',
    raw: { manualOverride: true, approvedBy: input.approvedBy, note: input.note ?? null, previousStatus: tp.finalIrandocStatus },
  });

  await advanceDossier(input.auditId);
  return { thesisProgress: updated, changed: true };
}

/** فاز ۲: آپلود پروپوزال → بررسی همانندجویی → تأیید کارشناس → آپلود ایرانداک */
export async function submitProposal(input: {
  auditId: number;
  fileId: number; // object_store reference
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  if (!tp.titleFa) throw new Error('ابتدا عنوان و استاد راهنما را ثبت کنید (فاز ۱)');
  if (tp.irandocPriorStatus === 'REJECTED') throw new Error('پیشینه ایرانداک رد شده؛ ابتدا عنوان را تغییر دهید');

  const configuredThreshold = await maxSimilarityThreshold();

  // محاسبه همانندجویی پروپوزال (نیاز به متن کامل یا Fitch - فعلاً شبیه‌سازی)
  let propSim: number | null = null;
  let propStatus: 'SIMILARITY_PASSED' | 'SIMILARITY_HIGH' | 'SIMILARITY_CHECK' = 'SIMILARITY_CHECK';
  let reason: string | null = IRANDOC_INCONCLUSIVE_MSG;
  let usedThreshold = configuredThreshold;
  try {
    const [stu] = await db.select({ nationalCodeEnc: users.nationalCodeEnc })
      .from(students).innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.id, tp.studentId)).limit(1);
    const stuNc = decryptPii(stu?.nationalCodeEnc) || '';
    if (!stuNc) {
      log.warn('proposal_similarity_no_national_code', { auditId: input.auditId });
    } else {
      const r = await executeIrandocCheck({
        nationalCode: stuNc,
        trackingCode: '',
        thesisTitle: tp.titleFa,
        maxAllowedThreshold: configuredThreshold,
      });
      const sim = Number(r.similarityPercentage);
      // خطای سرویس/درخواست بررسی دستی هرگز «قبول» یا «رد» قطعی نیست
      const serviceOk = r.status !== 'FAILED' && r.decision !== 'MANUAL_REVIEW'
        && Number.isFinite(r.similarityPercentage);
      if (!serviceOk) {
        log.warn('proposal_similarity_inconclusive', {
          auditId: input.auditId, status: r.status, decision: r.decision,
        });
      } else {
        usedThreshold = effectiveSimilarityThreshold(configuredThreshold, r.maxAllowedThreshold);
        propSim = sim;
        if (r.decision === 'REJECT_EXCEED_LIMIT' || sim > usedThreshold) {
          propStatus = 'SIMILARITY_HIGH';
          reason = `درصد همانندجویی پروپوزال (${sim}٪) از سقف مجاز (${usedThreshold}٪) بیشتر است؛ متن را اصلاح و دوباره بارگذاری کنید.`;
        } else {
          propStatus = 'SIMILARITY_PASSED';
          reason = null;
        }
      }
      await logIrandocCheck({
        thesisProgressId: tp.id, studentId: tp.studentId, checkType: 'PROPOSAL',
        trackingCode: '', title: tp.titleFa, similarity: propSim,
        decision: serviceOk ? r.decision : 'MANUAL_REVIEW',
        raw: { status: r.status, decision: r.decision, threshold: usedThreshold, message: reason },
      });
    }
  } catch (e) {
    log.warn('proposal_similarity_failed', { auditId: input.auditId, err: (e as Error).message });
    propStatus = 'SIMILARITY_CHECK';
    reason = IRANDOC_INCONCLUSIVE_MSG;
  }

  const [updated] = await db.update(thesis_progress)
    .set({
      proposalFileId: input.fileId,
      proposalSubmittedAt: new Date(),
      proposalSimilarity: propSim == null ? null : String(propSim),
      proposalStatus: propStatus,
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  // ارجاع به کارشناس: قبولی همانندجویی یا بررسی دستی (استعلام انجام‌نشده)
  const party = await thesisParty(tp.studentId);
  const who = `${party.fullName || 'دانشجو'}${party.studentCode ? ` (${party.studentCode})` : ''}`;
  if (propStatus === 'SIMILARITY_PASSED') {
    await notifyRole('EDU_EXPERT', 'THESIS_PROPOSAL_REVIEW',
      `پروپوزال ${who} همانندجویی را گذراند (${propSim ?? 0}٪) و آمادهٔ تأیید کارشناس است.`);
  } else if (propStatus === 'SIMILARITY_CHECK') {
    await notifyRole('EDU_EXPERT', 'THESIS_PROPOSAL_MANUAL_REVIEW',
      `استعلام همانندجویی پروپوزال ${who} انجام نشد؛ پرونده برای بررسی دستی به کارشناس ارجاع شد.`);
  } else if (party.userId) {
    await notifyUser(party.userId, 'THESIS_PROPOSAL_SIMILARITY_HIGH',
      reason ?? `درصد همانندجویی پروپوزال بیش از سقف مجاز (${usedThreshold}٪) است.`);
  }

  return { thesisProgress: updated, similarity: propSim ?? 0, status: propStatus, reason };
}

/** تأیید پروپوزال توسط کارشناس آموزش + آپلود به ایرانداک */
export async function approveProposalAndUploadIrandoc(input: {
  auditId: number;
  approvedBy: number;
  irandocTrackingCode: string;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  // پروپوزالِ با استعلام ناموفق (SIMILARITY_CHECK) هم پس از بررسی دستی کارشناس قابل تأیید است
  if (!['SIMILARITY_PASSED', 'EXPERT_REVIEW', 'SIMILARITY_CHECK'].includes(tp.proposalStatus ?? '')) {
    throw new Error('پروپوزال در وضعیت قابل تأیید نیست');
  }

  const trackingCode = (input.irandocTrackingCode ?? '').trim();
  if (!trackingCode) throw new Error('کد رهگیری بارگذاری پروپوزال در ایرانداک را وارد کنید.');

  // دو نوشتار اتمیک: تأیید پروپوزال و بستن مرحلهٔ ایرانداک پرونده باید با هم ثبت شوند،
  // وگرنه پرونده تا ابد در IRANDOC_VERIFICATION می‌ماند (irandocStatus هرگز PASSED نمی‌شد).
  const updated = await db.transaction(async tx => {
    const [row] = await tx.update(thesis_progress)
      .set({
        proposalStatus: 'APPROVED',
        proposalApprovedAt: new Date(),
        proposalApprovedBy: input.approvedBy,
        irandocUploadTracking: trackingCode,
        irandocUploadStatus: 'UPLOADED',
        irandocUploadedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(thesis_progress.id, tp.id))
      .returning();

    await tx.update(graduation_audits)
      .set({
        irandocStatus: 'PASSED',
        irandocCheckedAt: new Date(),
        lastEventAt: new Date(),
      })
      .where(eq(graduation_audits.id, input.auditId));

    return row;
  });

  // پیشروی بیرون از تراکنش: ساخت چک‌لیست تسویه و اعلان‌ها
  await advanceDossier(input.auditId);

  return updated;
}

/** فاز ۳: درخواست دفاع + گزارش‌های پیشرفت */
export type DefenseGate = { code: string; level: 'warn' | 'block'; message: string; overridableByExpert: boolean };

export async function evaluateDefenseGates(auditId: number): Promise<{ gates: DefenseGate[]; blocks: DefenseGate[]; warnings: DefenseGate[] }> {
  const tp = await getOrCreateThesisProgress(auditId);
  const gates: DefenseGate[] = [];

  if (tp.proposalStatus !== 'APPROVED') {
    gates.push({ code: 'PROPOSAL_NOT_APPROVED', level: 'block', message: 'پروپوزال تأیید نشده است.', overridableByExpert: false });
  }
  if (tp.irandocUploadStatus !== 'UPLOADED') {
    gates.push({ code: 'IRANDOC_NOT_UPLOADED', level: 'block', message: 'کد رهگیری ایرانداک ثبت نشده است.', overridableByExpert: false });
  }

  // دروازه ۳: خروجی علمی — تأیید دستاورد پژوهشی بر اساس آیین‌نامه
  if (Number(tp.scientificOutputApproved ?? 0) !== 1) {
    gates.push({
      code: 'SCIENTIFIC_OUTPUTS_UNVERIFIED',
      level: 'block',
      message: 'خروجی علمی: کارشناس مربوطه باید تأیید کند که دستاورد پژوهشی (مقاله، پروژه یا گزارش نهایی) مطابق آیین‌نامه ثبت شده است. بدون تأیید خروجی علمی، درخواست دفاع مسدود میماند.',
      overridableByExpert: true,
    });
  } else if (tp.scientificOutputNote) {
    gates.push({
      code: 'SCIENTIFIC_OUTPUTS_APPROVED',
      level: 'warn',
      message: `خروجی علمی: تأیید کارشناس ثبت شده است${tp.scientificOutputNote ? ` (یادداشت: ${tp.scientificOutputNote})` : ''}.`,
      overridableByExpert: false,
    });
  }

  // دروازه ۲: تلاش دفاع — حداکثر دو تلاش؛ تلاش دوم نیازمند بررسی کارشناس
  const attemptCount = Number(tp.defenseAttemptCount ?? 0);
  if (tp.defenseResult === 'FAILED') {
    if (attemptCount >= 2) {
      gates.push({
        code: 'DEFENSE_ATTEMPT_LIMIT_REACHED',
        level: 'block',
        message: 'دفاع (تلاش دوم): دانشجو قبلاً یک بار مردود شده و تنها یک تلاش باقی مانده است. ادامه فقط با تأیید کارشناس و ثبت دلیل معتبر امکانپذیر است.',
        overridableByExpert: true,
      });
    } else {
      gates.push({
        code: 'REDEFENSE_NEEDS_EXPERT_REVIEW',
        level: 'block',
        message: `دفاع (پس از مردودی): نتیجهٔ دفاع قبلی مردود ثبت شده (تعداد تلاش: ${attemptCount}). برای تلاش مجدد، تأیید کارشناس و ثبت دلیل لازم است.`,
        overridableByExpert: true,
      });
    }
  } else if (attemptCount >= 2) {
    gates.push({
      code: 'DEFENSE_ATTEMPT_LIMIT_WARNING',
      level: 'warn',
      message: `تعداد تلاش‌های دفاع: ${attemptCount}. دانشجو تنها دو تلاش مجاز دارد.`,
      overridableByExpert: true,
    });
  }

  // دروازه ۴: اصلاحات پس از دفاع — مهلت سه ماهه از تاریخ برگزاری دفاع
  if (tp.defenseResult === 'PASSED' && tp.defenseConductedAt) {
    const deadline = new Date(tp.defenseConductedAt);
    deadline.setMonth(deadline.getMonth() + 3);
    const now = new Date();
    if (now > deadline) {
      gates.push({
        code: 'POST_DEFENSE_CORRECTION_OVERDUE',
        level: 'block',
        message: `اصلاحات پس از دفاع: مهلت سهماههٔ ثبت اصلاحات به پایان رسیده است (سررسید: ${formatJalaliDate(deadline)}).`,
        overridableByExpert: true,
      });
    } else {
      const daysLeft = Math.ceil((deadline.getTime() - now.getTime()) / 86400000);
      if (daysLeft <= 30) {
        gates.push({
          code: 'POST_DEFENSE_CORRECTION_DUE_SOON',
          level: 'warn',
          message: `اصلاحات پس از دفاع: ${daysLeft} روز تا سررسید ثبت اصلاحات باقی مانده است.`,
          overridableByExpert: true,
        });
      }
    }
  }

  // دانشجویانی که دفاع آن‌ها مردود شده (FAILED) تنها با تأیید کارشناس اجازهٔ تلاش مجدد دارند
  // (دروازه‌ها پیش از رندر هشدار‌ها برگردانده میشوند)
  return { gates, blocks: gates.filter(g => g.level === 'block'), warnings: gates.filter(g => g.level === 'warn') };
}

/** درخواست دفاع: بررسی دروازه‌ها + ذخیرهٔ تلاش */
export async function requestDefense(input: {
  auditId: number;
  expertOverride?: boolean;
  overrideReason?: string;
  actorRole?: string | null;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);
  const gateResult = await evaluateDefenseGates(input.auditId);
  const canOverride = !!input.expertOverride && ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(String(input.actorRole ?? ''));
  const blocking = gateResult.blocks.filter(g => !(canOverride && g.overridableByExpert));
  if (blocking.length > 0) {
    throw new Error(blocking.map(g => g.message).join(' '));
  }
  // basic gates enforced by evaluateDefenseGates above

  // محاسبه تاریخ رسیدن گزارش بعدی (۳ ماهه برای کارشناسی ارشد، ۶ ماهه برای دکتری)
  const [a] = await db.select({ degreeLevelId: students.degreeLevelId })
    .from(students).where(eq(students.id, tp.studentId)).limit(1);
  const isPhD = a?.degreeLevelId === 4; // PHD code
  const months = isPhD ? 6 : 3;
  const nextDue = new Date();
  nextDue.setMonth(nextDue.getMonth() + months);

  const [updated] = await db.update(thesis_progress)
    .set({
      defenseRequestStatus: 'SUPERVISOR_REVIEW',
      defenseRequestedAt: new Date(),
      nextProgressReportDue: nextDue,
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  // اطلاع به استاد راهنما برای تأیید یا رد درخواست دفاع
  const party = await thesisParty(tp.studentId);
  const who = `${party.fullName || 'دانشجو'}${party.studentCode ? ` (${party.studentCode})` : ''}`;
  await notifyStaffIds([tp.supervisorId], 'THESIS_DEFENSE_REQUEST',
    `${who} درخواست برگزاری دفاع پایان‌نامه ثبت کرد. لطفاً در میز «زمان‌بندی دفاع» درخواست را تأیید یا رد کنید.`);
  return updated;
}

/** تأیید استاد راهنما برای دفاع */
export async function supervisorApproveDefense(input: {
  auditId: number;
  supervisorId: number;
  approved: boolean;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  if (tp.defenseRequestStatus !== 'SUPERVISOR_REVIEW') throw new Error('درخواست دفاع در مرحله بررسی راهنما نیست');
  if (tp.supervisorId !== input.supervisorId) throw new Error('تنها استاد راهنما می‌تواند تأیید کند');

  const newStatus = input.approved ? 'EXPERT_REVIEW' : 'SUPERVISOR_REJECTED';
  const [updated] = await db.update(thesis_progress)
    .set({
      defenseRequestStatus: newStatus,
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  if (input.approved) {
    // اطلاع به کارشناس آموزش برای تعیین وقت و هیأت داوران
    const party = await thesisParty(tp.studentId);
    const who = `${party.fullName || 'دانشجو'}${party.studentCode ? ` (${party.studentCode})` : ''}`;
    await notifyRole('EDU_EXPERT', 'THESIS_DEFENSE_APPROVED',
      `درخواست دفاع ${who} توسط استاد راهنما تأیید شد؛ تعیین وقت و هیأت داوران در انتظار کارشناس آموزش است.`);
  }
  return updated;
}

/** تأیید کارشناس آموزش + تعیین اتاق و هیأت داوران (اتوماتیک از jury_pools) */
export async function expertScheduleDefense(input: {
  auditId: number;
  expertId: number;
  scheduledAt: Date;
  expertOverride?: boolean;
  overrideReason?: string;
  actorRole?: string | null;
}) {
  const tp = await getOrCreateThesisProgress(input.auditId);
  const gateResult = await evaluateDefenseGates(input.auditId);
  const canOverride = !!input.expertOverride && ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(String(input.actorRole ?? ''));
  const blocking = gateResult.blocks.filter(g => !(canOverride && g.overridableByExpert));
  if (blocking.length > 0) {
    throw new Error(blocking.map(g => g.message).join(' '));
  }

  if (tp.defenseRequestStatus !== 'EXPERT_REVIEW') throw new Error('درخواست دفاع در مرحله بررسی کارشناس نیست');

  // انتخاب خودکار اتاق و داوران از pool مربوط به رشته
  const [stu] = await db.select({ majorId: students.majorId })
    .from(students).where(eq(students.id, tp.studentId)).limit(1);
  const majorId = stu?.majorId ?? null;

  // استخر داور: اول pool مخصوص رشته (majorId = رشتهٔ دانشجو)، وگرنه pool عمومی (majorId = NULL)
  const poolRows = await db.select().from(defense_jury_pools)
    .where(eq(defense_jury_pools.isActive, 1))
    .orderBy(asc(defense_jury_pools.id));
  const scopedPools = majorId != null ? poolRows.filter(p => p.majorId === majorId) : [];
  const genericPools = poolRows.filter(p => p.majorId == null);
  // pool دارای اتاق بر pool بدون اتاق مقدم است
  const pickPool = (list: typeof poolRows) =>
    list.find(p => p.roomId != null) ?? list[0];
  const pool = pickPool(scopedPools) ?? pickPool(genericPools);

  // اتاق: اول roomId خودِ pool — فقط اگر واقعاً در جدول classrooms وجود داشته باشد
  let roomId: number | null = null;
  if (pool?.roomId != null) {
    const [poolRoom] = await db.select({ id: classrooms.id })
      .from(classrooms).where(eq(classrooms.id, pool.roomId)).limit(1);
    roomId = poolRoom?.id ?? null;
  }

  if (roomId == null) {
    // Fallback: اتاقِ دانشکدهٔ دانشجو، وگرنه اتاق عمومی — همیشه بزرگ‌ترین ظرفیت
    // (classrooms ستون isActive ندارد؛ فقط capacity/name/facultyId موجود است)
    const [m] = majorId != null
      ? await db.select({ facultyId: majors.facultyId })
        .from(majors).where(eq(majors.id, majorId)).limit(1)
      : [{ facultyId: null }];
    const facultyId = m.facultyId ?? null;

    const rooms = await db.select({
      id: classrooms.id, capacity: classrooms.capacity, facultyId: classrooms.facultyId,
    }).from(classrooms)
      .orderBy(desc(classrooms.capacity), asc(classrooms.name));
    roomId = (facultyId != null ? rooms.find(r => r.facultyId === facultyId)?.id : undefined)
      ?? rooms.find(r => r.facultyId == null)?.id
      ?? rooms[0]?.id
      ?? null;
  }

  if (roomId == null) {
    log.warn('defense_room_not_assigned', { auditId: input.auditId, poolId: pool?.id ?? null });
  }

  const [updated] = await db.update(thesis_progress)
    .set({
      defenseRequestStatus: 'SCHEDULED',
      defenseScheduledAt: input.scheduledAt,
      defenseRoomId: roomId,
      juryChairId: pool?.chairId,
      jurySupervisorId: tp.supervisorId,
      juryInternalId: pool?.internalIds?.[0],
      juryExternalId: pool?.externalIds?.[0],
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  // Create defense_sessions record
  await db.insert(defense_sessions)
    .values({
      thesisProgressId: tp.id,
      studentId: tp.studentId,
      scheduledAt: input.scheduledAt,
      roomId,
      chairId: pool?.chairId,
      supervisorId: tp.supervisorId,
      internalId: pool?.internalIds?.[0],
      externalId: pool?.externalIds?.[0],
      status: 'SCHEDULED',
    });

  // اعلان زمان و مکان دفاع به دانشجو، استاد راهنما و هیأت داوران
  const party = await thesisParty(tp.studentId);
  const when = input.scheduledAt.toLocaleString('fa-IR', { dateStyle: 'full', timeStyle: 'short' });
  let roomName: string | null = null;
  if (roomId != null) {
    const [roomRow] = await db.select({ name: classrooms.name })
      .from(classrooms).where(eq(classrooms.id, roomId)).limit(1);
    roomName = roomRow?.name ?? null;
  }
  const place = roomName ? `اتاق «${roomName}»` : 'محل دانشکده (طبق اعلام کارشناس)';
  const who = `${party.fullName || 'دانشجو'}${party.studentCode ? ` (${party.studentCode})` : ''}`;
  if (party.userId) {
    await notifyUser(party.userId, 'THESIS_DEFENSE_SCHEDULED',
      `جلسهٔ دفاع پایان‌نامهٔ شما در ${when} — ${place} برگزار می‌شود. لطفاً پیش از جلسه، نسخهٔ نهایی پایان‌نامه و مدارک لازم را آماده کنید.`);
  }
  await notifyStaffIds(
    [updated.jurySupervisorId, updated.juryChairId, updated.juryInternalId, updated.juryExternalId],
    'THESIS_DEFENSE_SCHEDULED',
    `جلسهٔ دفاع ${who} در ${when} — ${place} برگزار می‌شود؛ حضور شما به‌عنوان عضو هیأت داوران/استاد راهنما الزامی است.`,
  );

  return updated;
}

/** ثبت نتیجه دفاع */
export async function recordDefenseResult(input: {
  auditId: number;
  result: 'PASSED' | 'FAILED' | 'CONDITIONAL';
  minutes?: string;
  conductedAt: Date;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  /**
   * نتیجهٔ «قبول مشروط» هرگز نباید PASSED تلقی شود (وگرنه دانشجو بدون اصلاحات
   * به مرحلهٔ پایان‌نامهٔ نهایی می‌رود). enum و رابط کاربری مقدار CONDUCTED را
   * می‌شناسند («برگزار شده»)، پس برای مشروط همان ثبت می‌شود تا از FAILED متمایز
   * بماند؛ نتیجهٔ واقعی هم در defenseResult و defense_sessions.result می‌ماند.
   */
  const requestStatus = input.result === 'PASSED'
    ? 'PASSED'
    : input.result === 'CONDITIONAL' ? 'CONDUCTED' : 'FAILED';
  /**
   * ⚠ `defenseDate` ستونی با برچسب **شمسی** است (`schema.ts`)؛ تا پیش از این
   * `toISOString().slice(0,10)` یعنی تاریخ میلادی خام (`2027-01-18`) که در
   * گزارشهای رعایت و نمایش، روزِ اشتباه نشان میداد.
   */
  const defenseDate = examDateColumnValue(input.conductedAt);

  const updated = await db.transaction(async tx => {
    const [row] = await tx.update(thesis_progress)
      .set({
        defenseRequestStatus: requestStatus,
        defenseConductedAt: input.conductedAt,
        defenseResult: input.result,
        defenseNote: input.minutes,
        defenseAttemptCount: sql`COALESCE(${thesis_progress.defenseAttemptCount}, 0) + 1`,
        updatedAt: new Date(),
      })
      .where(eq(thesis_progress.id, tp.id))
      .returning();

    // Update/ایجاد defense_sessions — تاریخِ واقعی برگزاری مبنای «تاریخ دانش‌آموختگی» است
    await tx.insert(defense_sessions)
      .values({
        thesisProgressId: tp.id,
        studentId: tp.studentId,
        scheduledAt: tp.defenseScheduledAt ?? input.conductedAt,
        roomId: tp.defenseRoomId,
        chairId: tp.juryChairId,
        supervisorId: tp.jurySupervisorId ?? tp.supervisorId,
        internalId: tp.juryInternalId,
        externalId: tp.juryExternalId,
        status: 'CONDUCTED',
        result: input.result,
        minutes: input.minutes,
        defenseDate,
      })
      .onConflictDoUpdate({
        target: defense_sessions.thesisProgressId,
        set: { status: 'CONDUCTED', result: input.result, minutes: input.minutes, defenseDate },
      });

    return row;
  });

  // اعلان نتیجه به دانشجو و استاد راهنما
  const label = DEFENSE_RESULT_FA[input.result];
  const party = await thesisParty(tp.studentId);
  const who = `${party.fullName || 'دانشجو'}${party.studentCode ? ` (${party.studentCode})` : ''}`;
  if (party.userId) {
    const next = input.result === 'PASSED'
      ? ' می‌توانید نسخهٔ نهایی پایان‌نامه را بارگذاری کنید.'
      : input.result === 'CONDITIONAL'
        ? ' اصلاحات اعلام‌شده را انجام دهید و برای بررسی دوباره با کارشناس آموزش پیگیری کنید.'
        : ' برای پیگیری وضعیت با کارشناس آموزش تماس بگیرید.';
    await notifyUser(party.userId, 'THESIS_DEFENSE_RESULT',
      `نتیجهٔ دفاع پایان‌نامهٔ شما ثبت شد: ${label}.${next}`);
  }
  await notifyStaffIds([tp.supervisorId], 'THESIS_DEFENSE_RESULT',
    `نتیجهٔ دفاع ${who} ثبت شد: ${label}.`);

  return updated;
}

/** آپلود پایان‌نامه نهایی + استعلام ایرانداک نهایی */
export async function submitFinalThesis(input: {
  auditId: number;
  fileId: number;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  if (tp.defenseRequestStatus !== 'PASSED') throw new Error('دفاع هنوز انجام نشده یا رد شده');

  const [updated] = await db.update(thesis_progress)
    .set({
      finalThesisFileId: input.fileId,
      finalThesisSubmittedAt: new Date(),
      finalIrandocStatus: 'PENDING',
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  // TODO: Trigger Irandoc final check (async)
  return updated;
}

/** بررسی نهایی ایرانداک (اجرای دستی یا خودکار) */
export async function runFinalIrandocCheck(input: {
  auditId: number;
  trackingCode: string;
  title?: string;
}) {
  
  const tp = await getOrCreateThesisProgress(input.auditId);

  // 🔒 پیش‌نیاز‌های قطعی: فایل پایان‌نامهٔ نهایی و دفاعِ قبول‌شده
  if (!tp.finalThesisFileId) {
    throw new Error('ابتدا نسخهٔ نهایی پایان‌نامه را بارگذاری کنید؛ استعلام نهایی پیش از آن مجاز نیست.');
  }
  if (tp.defenseRequestStatus !== 'PASSED') {
    throw new Error('دفاع پایان‌نامه هنوز با موفقیت برگزار نشده است؛ ثبت استعلام نهایی پیش از قبولی دفاع مجاز نیست.');
  }

  const trackingCode = (input.trackingCode ?? '').trim();
  if (!trackingCode) throw new Error('کد رهگیری استعلام نهایی ایرانداک را وارد کنید.');

  const [stu] = await db.select({
    nationalCodeEnc: users.nationalCodeEnc,
  }).from(students).innerJoin(users, eq(users.id, students.userId))
    .where(eq(students.id, tp.studentId)).limit(1);

  const title = input.title || tp.titleFa || '';
  const configuredThreshold = await maxSimilarityThreshold();

  let passed = false;
  let similarity: number | null = null;
  let status: 'PENDING' | 'PASSED' | 'REJECTED' = 'PENDING';
  let reason: string | null = IRANDOC_INCONCLUSIVE_MSG;
  let usedThreshold = configuredThreshold;

  try {
    const stuNcFinal = decryptPii(stu?.nationalCodeEnc) || '';
    const r = await executeIrandocCheck({
      nationalCode: stuNcFinal,
      trackingCode,
      thesisTitle: title,
      maxAllowedThreshold: configuredThreshold,
    });
    const sim = Number(r.similarityPercentage);
    // خطای سرویس/نبود کد ملی/درخواست بررسی دستی: نتیجهٔ قطعی ثبت نمی‌شود (fail-closed)
    const inconclusive = !stuNcFinal
      || r.status === 'FAILED'
      || r.decision === 'MANUAL_REVIEW'
      || !Number.isFinite(r.similarityPercentage);
    if (inconclusive) {
      log.warn('final_irandoc_inconclusive', {
        auditId: input.auditId, status: r.status, decision: r.decision,
      });
    } else {
      usedThreshold = effectiveSimilarityThreshold(configuredThreshold, r.maxAllowedThreshold);
      similarity = sim;
      if (r.decision === 'REJECT_EXCEED_LIMIT' || sim > usedThreshold) {
        status = 'REJECTED';
        reason = `درصد همانندجویی پایان‌نامهٔ نهایی (${sim}٪) از سقف مجاز (${usedThreshold}٪) بیشتر است؛ متن را اصلاح و دوباره بارگذاری کنید.`;
      } else {
        status = 'PASSED';
        passed = true;
        reason = null;
      }
    }
    await logIrandocCheck({
      thesisProgressId: tp.id, studentId: tp.studentId, checkType: 'FINAL',
      trackingCode, title, similarity,
      decision: inconclusive ? 'MANUAL_REVIEW' : r.decision,
      raw: { status: r.status, decision: r.decision, threshold: usedThreshold, message: reason },
    });
  } catch (e) {
    log.error('final_irandoc_failed', { auditId: input.auditId, err: (e as Error).message });
    await logIrandocCheck({
      thesisProgressId: tp.id, studentId: tp.studentId, checkType: 'FINAL',
      trackingCode, title, similarity: null, decision: 'MANUAL_REVIEW',
      raw: { error: (e as Error).message, threshold: configuredThreshold, message: IRANDOC_INCONCLUSIVE_MSG },
    });
  }

  const [updated] = await db.update(thesis_progress)
    .set({
      finalIrandocTracking: trackingCode,
      finalIrandocSimilarity: similarity == null ? null : String(similarity),
      finalIrandocStatus: status,
      finalIrandocCheckedAt: status === 'PENDING' ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(eq(thesis_progress.id, tp.id))
    .returning();

  const party = await thesisParty(tp.studentId);
  if (party.userId) {
    if (status === 'PENDING') {
      await notifyUser(party.userId, 'THESIS_FINAL_IRANDOC', IRANDOC_INCONCLUSIVE_MSG);
    } else if (status === 'REJECTED') {
      await notifyUser(party.userId, 'THESIS_FINAL_IRANDOC', reason ?? 'استعلام نهایی ایرانداک رد شد؛ برای اصلاح متن با کارشناس آموزش پیگیری کنید.');
    }
  }

  // مسیر عادی پرونده: همهٔ دروازه‌های تسویه/تأیید مدیر گروه/عکس باید دوباره اعمال شوند
  if (passed) await advanceDossier(input.auditId);

  return { thesisProgress: updated, passed, similarity: similarity ?? 0, status, reason };
}

/** دریافت پیشرفت پایان‌نامه برای نمایش در پورتال دانشجو/استاد/ادمین */
export async function getThesisProgress(auditId: number) {
  
  const tp = await getOrCreateThesisProgress(auditId);

  let supervisorId = tp.supervisorId;
  if (!supervisorId) {
    try {
      const { thesis_supervision_requests } = await import('@/db/schema');
      const [req] = await db.select({ sid: thesis_supervision_requests.requestedSupervisorStaffId })
        .from(thesis_supervision_requests)
        .where(and(eq(thesis_supervision_requests.studentId, tp.studentId), eq(thesis_supervision_requests.status, 'CONFIRMED')))
        .orderBy(desc(thesis_supervision_requests.id)).limit(1);
      if (req?.sid) supervisorId = req.sid;
    } catch { /* ignore */ }
  }

  const [supervisor] = supervisorId ? await db.select({
    id: staff.id, name: users.firstName, family: users.lastName
  }).from(staff).innerJoin(users, eq(users.id, staff.userId)).where(eq(staff.id, supervisorId)).limit(1) : [null];

  const [advisor] = tp.advisorId ? await db.select({
    id: staff.id, name: users.firstName, family: users.lastName
  }).from(staff).innerJoin(users, eq(users.id, staff.userId)).where(eq(staff.id, tp.advisorId)).limit(1) : [null];

  const [room] = tp.defenseRoomId ? await db.select({ name: classrooms.name }).from(classrooms).where(eq(classrooms.id, tp.defenseRoomId)).limit(1) : [null];

  return {
    ...tp,
    supervisorId: supervisorId ?? tp.supervisorId,
    supervisor: supervisor ? `${supervisor.name} ${supervisor.family}` : null,
    advisor: advisor ? `${advisor.name} ${advisor.family}` : null,
    defenseRoom: room?.name ?? null,
  };
}
