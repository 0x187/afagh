import 'server-only';
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq, sql, and, desc, or } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, course_offerings, courses, degree_level_configs, exam_course_packets, exam_halls,
  exam_minutes, exam_sessions, instructor_deliveries, majors, short_term_certificates,
  short_term_courses, short_term_learners, short_term_registrations, staff, student_cards, student_ledger, students, users, request_step_logs, roles, user_roles,
} from '@/db/schema';
import { getNumber, getSetting } from '@/lib/settings';
import { calculateOfficialGpaBreakdown } from '@/lib/regulations-engine';
import { studentStatusFa } from '@/lib/student-labels';
import { getStudentFinance } from '@/lib/finance-engine/student-detail';
import { currentTermFor } from '@/lib/terms';
import { ledgerBalance } from '@/lib/ledger-balance';
import { createLogger } from '@/lib/logger';
import { decryptPii, userNcBlindIndex } from '@/lib/pii';

const ncOf = (row: { nationalCodeEnc?: string | null }) => decryptPii(row.nationalCodeEnc) || '';

// ══════════════════════════════════════════════════════════════════════
//  موتور استعلام عمومی (Verification Engine)
//
//  سه درگاه عمومی که پیش‌تر دادهٔ ساختگی برمی‌گرداندند:
//    /id/[token]            — گیت حراست: استعلام کارت دانشجویی
//    /exam-ticket/[token]   — گیت حوزهٔ امتحان: کارت ورود به جلسه
//    /verify-certificate    — اصالت‌سنجی گواهینامهٔ دوره‌های آزاد
//
//  هر سه پیش‌تر یک «fallback ساختگی» داشتند: هر توکن ناشناخته یک دانشجو/کارت/
//  گواهینامهٔ معتبرِ جعلی نشان می‌داد. یعنی درگاه اصالت‌سنجی عملاً هر چیزی را
//  تأیید می‌کرد. حالا همهٔ پاسخ‌ها از پایگاه داده می‌آیند و توکن ناشناخته
//  صریحاً «یافت نشد» است.
//
//  توکن‌ها امضاشده‌اند (HMAC-SHA256 با کلید تنظیم‌شدنی) تا قابل حدس/شمارش
//  نباشند؛ پیش‌تر توکن کارت آزمون فقط `VERIFY-<userId>` بود.
// ══════════════════════════════════════════════════════════════════════

const log = createLogger({ mod: 'verification' });

/**
 * بدهی ریالی دانشجو از تراز کانونی دفتر مالی (مثبت = بدهکار، صفر = تسویه).
 * هر سه گیت (کارت، آزمون، کارت ورود به جلسه) از همین استفاده می‌کنند تا
 * انواع قدیمی (TUITION_FIXED/VARIABLE) و POS_PAYMENT نامرئی نمانند.
 */
/** بدهی مالی دانشجو (ریال) — صادرشده برای نمایش در سربرگ پنل دانشجو */
export async function studentDebtRials(studentId: number): Promise<number> {
  const rows = await db
    .select({ transactionType: student_ledger.transactionType, amount: student_ledger.amount })
    .from(student_ledger)
    .where(eq(student_ledger.studentId, studentId));
  return Math.max(0, Math.round(ledgerBalance(rows)));
}

const b64u = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * 🔒 استعلام‌های عمومی (توکن/QR): فیلد `nationalId` در نتایج زیر **فقط ماسک‌شده**
 * برگردانده می‌شود. کد ملی کامل هرگز روی صفحهٔ عمومی (verify-*، /id، exam-ticket)
 * نمایش داده نمی‌شود؛ مصرف‌کننده‌های داخلی باید از مسیر‌های احرازشده استفاده کنند.
 */
/** کد ملی ماسک‌شده — فقط سه رقم اول و دو رقم آخر */
export function maskNationalCode(code: string | null | undefined): string {
  const c = String(code ?? '').trim();
  if (!c) return '—';
  // 🎯 گام ۳ سند: طول خروجی همیشه ثابت است تا طول واقعی کد ملی لو نرود
  // (کد ۹ رقمی و ۱۰ رقمی هر دو «۳+۵+۲» ستاره/رقم می‌شوند).
  if (c.length <= 5) return '*****';
  return `${c.slice(0, 3)}*****${c.slice(-2)}`;
}

/**
 * ترتیب قطعیِ انتخاب پروندهٔ دانشجو.
 *
 * یک کاربر می‌تواند چند پروندهٔ دانشجویی داشته باشد (مثلاً یک NO_SHOW قدیمیِ
 * بی‌داده + یک ACTIVE جدید). بدون ترتیب، `limit(1)` پروندهٔ خالی را برمی‌داشت و
 * استعلام کارنامه ۰/۰/۰ نشان می‌داد در حالی که کارنامهٔ چاپی عدد واقعی داشت.
 * قاعده: ACTIVE اول، بعد پرونده‌ای که دادهٔ بیشتری دارد، بعد جدیدترین.
 */
const STUDENT_PICK_ORDER = [
  sql`CASE WHEN "students"."status" = 'ACTIVE' THEN 0 ELSE 1 END`,
  sql`(select count(*) from enrollments e where e."studentId" = "students"."id") desc`,
  sql`"students"."id" desc`,
];

/**
 * انتخاب قطعیِ پروندهٔ دانشجوی هدف برای یک توکن استعلام.
 *
 * 🔒 چرا؟ یک شخص می‌تواند چند پروندهٔ دانشجویی داشته باشد: یک NO_SHOW قدیمی،
 * **دو فارغ‌التحصیلی در دو مقطع** (کاردانی/کارشناسی/ارشد)، یا حتی دو حساب
 * کاربری با یک کد ملی. اگر توکن فقط `uid` داشته باشد، استعلام باید بین
 * پرونده‌ها «حدس» بزند و ممکن است کارنامهٔ مقطع دیگر را نشان دهد.
 *
 * پس سه چیز در توکن امضاشده نهفته می‌شود:
 *   • `uid` — کاربرِ صادرکنندهٔ سند
 *   • `sid` — شناسهٔ دقیق پروندهٔ دانشجویی (کلید اصلی؛ قطعیِ قطعی)
 *   • `sc`  — شمارهٔ دانشجویی (خوانا/قابل‌ممیزی)
 *   • `uni` — دانشگاهِ سند
 * چون **شمارهٔ دانشجویی می‌تواند در دو دانشگاه یکی باشد**، جست‌وجو با `sc`
 * هرگز بدون `uid` انجام نمی‌شود و در تطبیق‌های چندگانه، دانشگاهِ سند و
 * دانشگاهِ خودِ کاربر اولویت می‌گیرند. قید نهایی همیشه «همان شخص» است:
 * همان کاربر، یا همان کد ملی.
 */
async function resolveTargetStudentId(
  payload: { uid?: unknown; sid?: unknown; sc?: unknown; uni?: unknown },
): Promise<{ id: number; via: 'SID' | 'SC' | 'UID_FALLBACK' } | null> {
  const uid = Number(payload.uid ?? 0) || 0;
  const sid = Number(payload.sid ?? 0) || 0;
  const sc = String(payload.sc ?? '').trim();
  const uni = Number(payload.uni ?? 0) || 0;
  if (!uid) return null;

  // پرونده باید مالِ همین شخص باشد: همان کاربر، یا همان کد ملی
  const samePerson = sql`(${students.userId} = ${uid} OR ${users.nationalCodeBlindIndex} = (select "nationalCodeBlindIndex" from users where id = ${uid}))`;

  if (sid) {
    const pinned = await db
      .select({ id: students.id })
      .from(students)
      .innerJoin(users, eq(users.id, students.userId))
      .where(and(eq(students.id, sid), samePerson))
      .limit(1);
    if (pinned[0]?.id) return { id: pinned[0].id, via: 'SID' };
  }

  if (sc) {
    const byCode = await db
      .select({ id: students.id })
      .from(students)
      .innerJoin(users, eq(users.id, students.userId))
      .where(and(eq(students.studentCode, sc), samePerson))
      .orderBy(
        sql`CASE WHEN "students"."universityId" = ${uni} AND ${uni} <> 0 THEN 0 ELSE 1 END`,
        sql`CASE WHEN "students"."universityId" = (select "universityId" from users where id = ${uid}) THEN 0 ELSE 1 END`,
        desc(students.id),
      )
      .limit(1);
    if (byCode[0]?.id) return { id: byCode[0].id, via: 'SC' };
  }

  const fallback = await db
    .select({ id: students.id })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .where(eq(users.id, uid))
    .orderBy(...STUDENT_PICK_ORDER)
    .limit(1);
  return fallback[0]?.id ? { id: fallback[0].id, via: 'UID_FALLBACK' } : null;
}

// ─────────────────── تأیید کد ملی بدون افشای آن ───────────────────

/** ارقام فارسی/عربی → لاتین و حذف هر کاراکتر غیررقمی */
function normalizeDigits(value: unknown): string {
  return String(value ?? '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
}

/** مقایسهٔ ثابت‌زمان دو رشته */
function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && timingSafeEqual(A, B);
}

/**
 * تأیید کد ملی برای یک سند استعلام، **بدون افشای کد**.
 *
 * چرا این‌گونه؟ کد ملی + نام + شمارهٔ دانشجویی + عکس در یک صفحهٔ عمومی با لینک
 * بلندمدت، «پروندهٔ هویتی کامل» می‌سازد. پس کد ملی در HTML نمی‌آید و
 * استعلام‌کننده آن را وارد می‌کند؛ سرور فقط «می‌خواند/نمی‌خواند» را برمی‌گرداند.
 * ورودی باید **۱۰ رقم کامل** باشد (چند رقم آخر قابل‌حدس/بروت‌فورس است) و
 * محدودیت نرخ در لایهٔ HTTP اعمال می‌شود.
 */
export async function checkNationalIdForToken(
  token: string,
  entered: string,
): Promise<{ ok: true; match: boolean } | { ok: false; reason: 'FORMAT' | 'BAD_TOKEN' | 'NOT_FOUND' }> {
  const digits = normalizeDigits(entered);
  if (!/^\d{10}$/.test(digits)) return { ok: false, reason: 'FORMAT' };

  const raw = String(token ?? '').trim();
  if (!raw) return { ok: false, reason: 'BAD_TOKEN' };

  // ۱) توکن امضاشدهٔ استعلام (T1.*) — همان مسیر تطبیق پروندهٔ دقیق
  if (raw.startsWith('T1.')) {
    const sig = await verifyTokenSignature<{ uid?: number; sid?: number; sc?: string; uni?: number; kind?: string }>(raw);
    if (!sig.ok) return { ok: false, reason: 'BAD_TOKEN' };
    const kind = String(sig.payload.kind ?? '');
    if (!['TRANSCRIPT', 'FINANCE_STMT', 'ENROLL_CONFIRM', 'EXAM'].includes(kind)) {
      return { ok: false, reason: 'BAD_TOKEN' };
    }
    const target = await resolveTargetStudentId(sig.payload);
    if (!target) return { ok: false, reason: 'NOT_FOUND' };
    const [row] = await db
      .select({ nationalCodeEnc: users.nationalCodeEnc })
      .from(students)
      .innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.id, target.id))
      .limit(1);
    if (!row) return { ok: false, reason: 'NOT_FOUND' };
    return { ok: true, match: safeEqual(normalizeDigits(ncOf(row)), digits) };
  }

  // ۲) توکن کارت دانشجویی (گیت حراست)
  const [card] = await db
    .select({ nationalCodeEnc: users.nationalCodeEnc })
    .from(student_cards)
    .innerJoin(students, eq(students.id, student_cards.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .where(eq(student_cards.secureToken, raw))
    .limit(1);
  if (!card) return { ok: false, reason: 'NOT_FOUND' };
  return { ok: true, match: safeEqual(normalizeDigits(ncOf(card)), digits) };
}

// ─────────────────── امضای توکن ───────────────────

async function tokenSecret(): Promise<string> {
  const secret = (await getSetting('TICKET_TOKEN_SECRET')).trim();
  if (!secret) throw new Error('کلید امضای توکن (TICKET_TOKEN_SECRET) تنظیم نشده است.');
  return secret;
}

/**
 * ساخت توکن امضاشدهٔ کوتاه‌مدت: `T1.<payload>.<signature>`
 *
 * `jti` تصادفی دارد تا دو صدور پشت‌سرهم یک توکن یکسان نسازند (توکن قطعی یعنی
 * قابل پیش‌بینی/بازپخش). اعتبار توکن عیناً همان `ttlSeconds` است — کف‌گذاری
 * اینجا انجام نمی‌شود تا انقضای واقعی همیشه صادق باشد؛ صحت مقدار تنظیم‌شده
 * در نقطهٔ صدور بررسی می‌شود.
 */
export async function signToken(payload: Record<string, string | number>, ttlSeconds: number): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const jti = randomBytes(8).toString('hex');
  const body = b64u(Buffer.from(JSON.stringify({ ...payload, jti, exp }), 'utf8'));
  const sig = b64u(createHmac('sha256', await tokenSecret()).update(body).digest());
  return `T1.${body}.${sig}`;
}

/** بررسی امضا و انقضا — بدون هیچ حدس و تفسیر دلخواه از توکن */
export async function verifyTokenSignature<T extends Record<string, unknown>>(token: string): Promise<{ ok: true; payload: T & { exp: number } } | { ok: false; reason: 'MALFORMED' | 'BAD_SIGNATURE' | 'EXPIRED' }> {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'T1') return { ok: false, reason: 'MALFORMED' };
  const [, body, sig] = parts;
  // 🎯 گام ۳ سند (Soft Key Rotation): اگر ادمین کلید را وسط دوره چرخش بدهد،
  // کارت‌هایی که با کلید قبلی صادر شده‌اند نباید یک‌شبه باطل شوند. بررسی:
  // ۱) کلید جاری  ۲) کلید قبلی (PREVIOUS_TICKET_TOKEN_SECRET) — زمان‌ثابت (timingSafeEqual)
  const currentSecret = await tokenSecret();
  const previousSecret = (await getSetting('PREVIOUS_TICKET_TOKEN_SECRET').catch(() => '')).trim();
  const a = Buffer.from(sig);
  const expectedCurrent = b64u(createHmac('sha256', currentSecret).update(body).digest());
  const bCurrent = Buffer.from(expectedCurrent);
  let valid = a.length === bCurrent.length && timingSafeEqual(a, bCurrent);
  if (!valid && previousSecret) {
    const expectedPrev = b64u(createHmac('sha256', previousSecret).update(body).digest());
    const bPrev = Buffer.from(expectedPrev);
    valid = a.length === bPrev.length && timingSafeEqual(a, bPrev);
  }
  if (!valid) return { ok: false, reason: 'BAD_SIGNATURE' };
  let payload: T & { exp: number };
  try {
    payload = JSON.parse(unb64u(body).toString('utf8'));
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }
  if (!Number.isFinite(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, payload };
}

// ─────────────────── الف) کارت دانشجویی — گیت حراست ───────────────────

export type CardVerdict = 'VALID' | 'NOT_FOUND' | 'REVOKED' | 'LOST' | 'EXPIRED' | 'BLOCKED' | 'INACTIVE';

export type StudentCardVerification =
  | { verdict: 'NOT_FOUND' }
  | {
      verdict: Exclude<CardVerdict, 'NOT_FOUND'>;
      reason: string;
      allowed: boolean;
      token: string;
      studentId: number;
      userId: number;
      universityId: number | null;
      studentCode: string;
      fullName: string;
      /** کد ملی کامل (برای مقایسهٔ حضوری با کارت ملی) */
      nationalId: string;
      nationalIdMasked: string;
      /** وضعیت تحصیلی به فارسی */
      statusLabel: string;
      majorName: string | null;
      degreeLevel: string | null;
      entranceYear: number;
      studentStatus: string;
      debt: number;
      rfidSerialNumber: string | null;
      printStatus: string | null;
      issuedAt: string | null;
      expiresAt: string | null;
      checkedAt: string;
    };

/** صدور/تمدید کارت دانشجویی — توکن تصادفی ۳۲ بایتی در student_cards */
export async function issueStudentCard(
  studentId: number,
  opts: { validDays?: number; force?: boolean; designId?: string | null } = {},
) {
  const validDays = opts.validDays ?? (await getNumber('STUDENT_CARD_VALID_DAYS', 365));
  const existing = await db.select().from(student_cards).where(eq(student_cards.studentId, studentId)).limit(1);
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + validDays * 86400000);
  // طراحیِ انتخابی هنگام صدور؛ اگر داده نشود، طراحیِ قبلیِ همان کارت حفظ می‌شود
  const designId = opts.designId ?? existing[0]?.designId ?? null;
  if (existing[0] && !opts.force) {
    await db.update(student_cards)
      .set({ printStatus: 'PRINTED', issuedAt, expiresAt, designId })
      .where(eq(student_cards.id, existing[0].id));
    return { token: existing[0].secureToken, expiresAt, renewed: true };
  }
  const token = randomBytes(24).toString('hex');
  if (existing[0]) {
    await db.update(student_cards)
      .set({ secureToken: token, printStatus: 'PRINTED', issuedAt, expiresAt, designId })
      .where(eq(student_cards.id, existing[0].id));
  } else {
    await db.insert(student_cards).values({
      studentId, secureToken: token, printStatus: 'PRINTED', designId,
      rfidSerialNumber: `E280-${randomBytes(2).toString('hex').toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`,
      issuedAt, expiresAt,
    });
  }
  return { token, expiresAt, renewed: false };
}

export async function revokeStudentCard(studentId: number, status: 'REVOKED' | 'LOST' = 'REVOKED') {
  await db.update(student_cards).set({ printStatus: status }).where(eq(student_cards.studentId, studentId));
}

/** استعلام کارت با توکن — یک کوئری JOIN، بدون هیچ دادهٔ ساختگی */
export async function verifyStudentCard(rawToken: string): Promise<StudentCardVerification> {
  const token = String(rawToken ?? '').trim();
  const [card] = await db
    .select({
      token: student_cards.secureToken,
      printStatus: student_cards.printStatus,
      rfid: student_cards.rfidSerialNumber,
      issuedAt: student_cards.issuedAt,
      expiresAt: student_cards.expiresAt,
      studentId: students.id,
      userId: students.userId,
      universityId: students.universityId,
      studentCode: students.studentCode,
      studentStatus: students.status,
      samaStatusCode: students.samaStatusCode,
      entryYear: students.entryYear,
      firstName: users.firstName,
      lastName: users.lastName,
      nationalCodeEnc: users.nationalCodeEnc,
      majorName: majors.name,
      degreeLevel: degree_level_configs.title,
    })
    .from(student_cards)
    .innerJoin(students, eq(students.id, student_cards.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(eq(student_cards.secureToken, token))
    .limit(1);

  if (!card) return { verdict: 'NOT_FOUND' };

  const debt = await studentDebtRials(card.studentId);

  const base = {
    token: card.token,
    studentId: card.studentId,
    userId: card.userId,
    universityId: card.universityId ?? null,
    studentCode: card.studentCode,
    fullName: `${card.firstName} ${card.lastName}`,
    nationalId: maskNationalCode(ncOf(card)),
    nationalIdMasked: maskNationalCode(ncOf(card)),
    statusLabel: studentStatusFa(card.studentStatus, card.samaStatusCode),
    majorName: card.majorName,
    degreeLevel: card.degreeLevel,
    entranceYear: card.entryYear,
    studentStatus: card.studentStatus,
    debt,
    rfidSerialNumber: card.rfid,
    printStatus: card.printStatus,
    issuedAt: card.issuedAt ? new Date(card.issuedAt).toISOString().slice(0, 10) : null,
    expiresAt: card.expiresAt ? new Date(card.expiresAt).toISOString().slice(0, 10) : null,
    checkedAt: new Date().toISOString(),
  };

  if (card.printStatus === 'REVOKED') return { ...base, verdict: 'REVOKED', allowed: false, reason: 'کارت باطل شده است (اعلام سرقت/تعویض).' };
  if (card.printStatus === 'LOST') return { ...base, verdict: 'LOST', allowed: false, reason: 'کارت مفقودی اعلام شده است.' };
  if (card.expiresAt && new Date(card.expiresAt).getTime() < Date.now()) {
    return { ...base, verdict: 'EXPIRED', allowed: false, reason: 'تاریخ انقضای کارت گذشته است؛ نیاز به تمدید دارد.' };
  }
  if (card.studentStatus !== 'ACTIVE') {
    return { ...base, verdict: 'INACTIVE', allowed: false, reason: `وضعیت تحصیلی دانشجو «${card.studentStatus}» است.` };
  }
  if (debt > 0) {
    return { ...base, verdict: 'BLOCKED', allowed: false, reason: `مسدودی مالی — بدهی ${debt.toLocaleString('fa-IR')} ریال.` };
  }
  return { ...base, verdict: 'VALID', allowed: true, reason: 'کارت معتبر است — ورود مجاز.' };
}

/** جست‌وجوی کارت با شمارهٔ دانشجویی (کمک به حراست وقتی QR خوانده نمی‌شود) */
export async function findCardTokenByStudentCode(studentCode: string) {
  const [row] = await db
    .select({ token: student_cards.secureToken, studentId: students.id, fullName: sql<string>`${users.firstName} || ' ' || ${users.lastName}` })
    .from(student_cards)
    .innerJoin(students, eq(students.id, student_cards.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .where(eq(students.studentCode, String(studentCode).trim()))
    .limit(1);
  return row ?? null;
}

// ─────────────────── ب) کارت ورود به جلسهٔ امتحان ───────────────────

export type ExamTicketVerification =
  | { ok: false; reason: 'BAD_TOKEN' | 'EXPIRED' | 'NOT_FOUND' | 'NOT_CLEARED'; message: string; debt?: number }
  | {
      ok: true;
      studentId: number;
      userId: number;
      universityId: number | null;
      studentName: string;
      studentCode: string;
      nationalId: string;
      nationalIdMasked: string;
      majorName: string | null;
      termTitle: string;
      isFinancialCleared: boolean;
      debt: number;
      exams: {
        courseTitle: string;
        courseCode: string;
        examDate: string;
        examTime: string;
        hallName: string | null;
        buildingName: string | null;
        seatNumber: number | null;
        professorName: string | null;
      }[];
      checkedAt: string;
    };

/** توکن کارت آزمون — امضاشده و کوتاه‌مدت (قابل تنظیم) */
export async function issueExamTicketToken(userId: number): Promise<{ token: string; expiresAt: string }> {
  const configured = await getNumber('EXAM_TICKET_TTL_MINUTES', 180);
  if (!Number.isFinite(configured) || configured <= 0) {
    log.warn('exam_ticket_ttl_invalid', { configured });
    throw new Error('مدت اعتبار کارت ورود به جلسه (EXAM_TICKET_TTL_MINUTES) باید عددی بزرگ‌تر از صفر باشد.');
  }
  const ttlMin = Math.min(configured, 4320); // سقف ۷۲ ساعت — کارت آزمون نباید دائمی شود
  const token = await signToken({ uid: userId, kind: 'EXAM' }, ttlMin * 60);
  return { token, expiresAt: new Date(Date.now() + ttlMin * 60_000).toISOString() };
}

export async function verifyExamTicket(rawToken: string): Promise<ExamTicketVerification> {
  const sig = await verifyTokenSignature<{ uid: number; kind: string }>(rawToken);
  if (!sig.ok) {
    return {
      ok: false,
      reason: sig.reason === 'EXPIRED' ? 'EXPIRED' : 'BAD_TOKEN',
      message: sig.reason === 'EXPIRED'
        ? 'این کارت ورود منقضی شده است؛ دانشجو باید از سامانه کارت جدید بگیرد.'
        : 'توکن نامعتبر یا دستکاری‌شده است.',
    };
  }
  if (sig.payload.kind !== 'EXAM') return { ok: false, reason: 'BAD_TOKEN', message: 'نوع توکن با کارت ورود به جلسه همخوانی ندارد.' };

  // پروندهٔ دقیقِ همین سند (شناسه/شمارهٔ دانشجویی نهفته در توکن؛ نه حدس)
  const target = await resolveTargetStudentId(sig.payload);
  if (!target) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  const [stu] = await db
    .select({
      studentId: students.id, userId: students.userId, studentCode: students.studentCode,
      firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
      majorName: majors.name, universityId: students.universityId,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .where(eq(students.id, target.id))
    .limit(1);
  if (!stu) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  // نیمسال فعال: انتخاب تاریخ‌محور برای همان دانشگاه (پرچم isCurrent ممکن است روی
  // چند ترم کهنه مانده باشد و باعث شود کارت آزمون ترمِ اشتباه را فیلتر کند).
  const term = await currentTermFor(stu.universityId).catch(() => null);
  const debt = await studentDebtRials(stu.studentId);
  if (debt > 0) {
    return { ok: false, reason: 'NOT_CLEARED', message: 'تسویهٔ مالی انجام نشده است؛ صدور کارت ورود مجاز نیست.', debt };
  }

  // برنامهٔ امتحانات: تخصیص صندلی (سالن + شماره) و در نبود آن، زمان‌بندی EXAM کلاس
  const seats = ((await db.execute(sql`
    select c.title as "courseTitle", c.code as "courseCode",
           es."examDate" as "examDate", es."startTime" as "startTime", es."endTime" as "endTime",
           eh.name as "hallName", eh."buildingName" as "buildingName",
           sa."seatNumber" as "seatNumber",
           (pu."firstName" || ' ' || pu."lastName") as "professorName"
      from seat_allocations sa
      join enrollments en on en.id = sa."enrollmentId"
      join exam_sessions es on es.id = sa."sessionId"
      join exam_halls eh on eh.id = sa."hallId"
      join course_offerings o on o.id = en."offeringId"
      join courses c on c.id = o."courseId"
      left join staff st on st.id = o."professorId"
      left join users pu on pu.id = st."userId"
     where en."studentId" = ${stu.studentId}
       and (${term ? sql`es."termId" = ${term.id}` : sql`true`})
     order by es."examDate", es."startTime"
  `)).rows ?? []) as unknown as {
    courseTitle: string; courseCode: string; examDate: string; startTime: string; endTime: string;
    hallName: string | null; buildingName: string | null; seatNumber: number | null; professorName: string | null;
  }[];

  let exams = seats.map(r => ({
    courseTitle: r.courseTitle, courseCode: r.courseCode,
    examDate: r.examDate, examTime: `${r.startTime} – ${r.endTime}`,
    hallName: r.hallName, buildingName: r.buildingName,
    seatNumber: r.seatNumber, professorName: r.professorName,
  }));

  if (!exams.length) {
    // بدون تخصیص صندلی: از ردیف EXAM زمان‌بندی همان کلاس‌ها
    const sched = ((await db.execute(sql`
      select c.title as "courseTitle", c.code as "courseCode",
             coalesce(sc."examDate"::text, '') as "examDate",
             coalesce(sc."startTime"::text, '') as "startTime", coalesce(sc."endTime"::text, '') as "endTime",
             (pu."firstName" || ' ' || pu."lastName") as "professorName"
        from enrollments en
        join course_offerings o on o.id = en."offeringId"
        join courses c on c.id = o."courseId"
        join schedules sc on sc."offeringId" = o.id and sc."scheduleType" = 'EXAM'
        left join staff st on st.id = o."professorId"
        left join users pu on pu.id = st."userId"
       where en."studentId" = ${stu.studentId}
         and (${term ? sql`o."termId" = ${term.id}` : sql`true`})
       order by sc."examDate", sc."startTime"
    `)).rows ?? []) as unknown as {
      courseTitle: string; courseCode: string; examDate: string; startTime: string; endTime: string; professorName: string | null;
    }[];
    exams = sched.map(r => ({
      courseTitle: r.courseTitle, courseCode: r.courseCode,
      examDate: r.examDate, examTime: r.startTime ? `${r.startTime} – ${r.endTime}` : '—',
      hallName: null, buildingName: null, seatNumber: null, professorName: r.professorName,
    }));
  }

  return {
    ok: true,
    studentId: stu.studentId,
    userId: stu.userId,
    universityId: stu.universityId ?? null,
    studentName: `${stu.firstName} ${stu.lastName}`,
    studentCode: stu.studentCode,
    nationalId: maskNationalCode(ncOf(stu)),
    nationalIdMasked: maskNationalCode(ncOf(stu)),
    majorName: stu.majorName,
    termTitle: term?.title ?? '—',
    isFinancialCleared: true,
    debt: 0,
    exams,
    checkedAt: new Date().toISOString(),
  };
}

// ─────────────────── ج) تأییدیهٔ انتخاب واحد (گزارش چاپی با QR) ───────────────────

export type EnrollConfirmVerification =
  | { ok: false; reason: 'BAD_TOKEN' | 'EXPIRED' | 'NOT_FOUND' | 'EMPTY'; message: string }
  | {
      ok: true;
      studentId: number;
      userId: number;
      universityId: number | null;
      studentName: string;
      studentCode: string;
      nationalId: string;
      nationalIdMasked: string;
      majorName: string | null;
      termId: number;
      termTitle: string;
      courses: {
        courseTitle: string;
        courseCode: string;
        units: number;
        groupNumber: number;
        professorName: string | null;
        status: string;
        examDate: string | null;
        examTime: string | null;
      }[];
      totalUnits: number;
      passedUnits: number;
      gpa: number | null;
      checkedAt: string;
    };

/** توکن تأییدیهٔ انتخاب واحد — امضاشده و میان‌مدت (پیش‌فرض ۳۰ روز، سقف ۱ سال) */
export async function issueEnrollConfirmToken(
  userId: number,
  termId: number,
  student?: { id: number; code: string | null; universityId?: number | null } | null,
): Promise<{ token: string; expiresAt: string }> {
  const configured = await getNumber('ENROLL_CONFIRM_TTL_MINUTES', 20160);
  if (!Number.isFinite(configured) || configured <= 0) {
    log.warn('enroll_confirm_ttl_invalid', { configured });
    throw new Error('مدت اعتبار تأییدیهٔ انتخاب واحد (ENROLL_CONFIRM_TTL_MINUTES) باید عددی بزرگ‌تر از صفر باشد.');
  }
  const ttlMin = Math.min(configured, 525600); // سقف ۱ سال — تأییدیه نباید دائمی شود
  const token = await signToken({
    uid: userId,
    term: termId,
    sid: Number(student?.id ?? 0),
    sc: String(student?.code ?? ''),
    uni: Number(student?.universityId ?? 0),
    kind: 'ENROLL_CONFIRM',
  }, ttlMin * 60);
  return { token, expiresAt: new Date(Date.now() + ttlMin * 60_000).toISOString() };
}

export async function verifyEnrollConfirm(rawToken: string): Promise<EnrollConfirmVerification> {
  const sig = await verifyTokenSignature<{ uid: number; kind: string; term: number }>(rawToken);
  if (!sig.ok) {
    return {
      ok: false,
      reason: sig.reason === 'EXPIRED' ? 'EXPIRED' : 'BAD_TOKEN',
      message: sig.reason === 'EXPIRED'
        ? 'این تأییدیه منقضی شده است؛ دانشجو باید از سامانه تأییدیهٔ تازه بگیرد.'
        : 'توکن نامعتبر یا دستکاری‌شده است.',
    };
  }
  if (sig.payload.kind !== 'ENROLL_CONFIRM') return { ok: false, reason: 'BAD_TOKEN', message: 'نوع توکن با تأییدیهٔ انتخاب واحد همخوانی ندارد.' };

  // پروندهٔ دقیقِ همین سند (شناسه/شمارهٔ دانشجویی نهفته در توکن؛ نه حدس)
  const target = await resolveTargetStudentId(sig.payload);
  if (!target) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  const [stuRow] = await db
    .select({
      studentId: students.id, userId: students.userId, studentCode: students.studentCode,
      firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
      majorName: majors.name, universityId: students.universityId,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .where(eq(students.id, target.id))
    .limit(1);
  if (!stuRow) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };
  let stu = stuRow;

  const [term] = await db.select({ id: academic_terms.id, title: academic_terms.title })
    .from(academic_terms).where(eq(academic_terms.id, sig.payload.term)).limit(1);
  if (!term) return { ok: false, reason: 'NOT_FOUND', message: 'نیمسال این تأییدیه در سامانه یافت نشد.' };

  // لیست زندهٔ دروس ثبت‌شدهٔ همان نیمسال (به‌جز حذف‌شده‌ها) — استعلام برخط، بدون اسنپ‌شات جدا
  let courses = ((await db.execute(sql`
    select c.title as "courseTitle", c.code as "courseCode",
           coalesce(c.units, 0)::int as "units",
           o."groupNumber" as "groupNumber",
           (pu."firstName" || ' ' || pu."lastName") as "professorName",
           en.status as "status",
           ex."examDate" as "examDate",
           case when ex."startTime" is not null and ex."startTime" <> ''
                then ex."startTime" || case when ex."endTime" is not null and ex."endTime" <> '' then ' – ' || ex."endTime" else '' end
                else null end as "examTime"
      from enrollments en
      join course_offerings o on o.id = en."offeringId"
      join courses c on c.id = o."courseId"
      left join staff st on st.id = o."professorId"
      left join users pu on pu.id = st."userId"
      left join lateral (
        select sc."examDate"::text as "examDate", sc."startTime"::text as "startTime", sc."endTime"::text as "endTime"
          from schedules sc
         where sc."offeringId" = o.id and sc."scheduleType" = 'EXAM' and sc."examDate" is not null
         order by sc."examDate", sc."startTime"
         limit 1
      ) ex on true
     where en."studentId" = ${stu.studentId}
       and o."termId" = ${term.id}
       and en.status <> 'DROPPED'
     order by c.title
  `)).rows ?? []) as unknown as {
    courseTitle: string; courseCode: string; units: number;
    groupNumber: number; professorName: string | null; status: string;
    examDate: string | null; examTime: string | null;
  }[];

  // اگر پروندهٔ توکن ثبت‌نام ندارد (مثلاً تکرار هویت سنجش NO_SHOW)،
  // همان کد ملی در پروندهٔ فعالِ دیگری ممکن است ثبت‌نام داشته باشد.
  // فقط وقتی دقیقاً یک کاندیدا وجود دارد سوئیچ می‌کنیم.
  if (!courses.length) {
    const nc = ncOf(stu).trim();
    if (/^\d{10}$/.test(nc) && !/^0+$/.test(nc)) {
      const candidates = ((await db.execute(sql`
        select en."studentId" as "studentId", count(*)::int as cnt
          from enrollments en
          join course_offerings o on o.id = en."offeringId"
          join students s on s.id = en."studentId"
          join users u on u.id = s."userId"
         where u."nationalCodeBlindIndex" = ${userNcBlindIndex(nc)}
           and o."termId" = ${term.id}
           and en.status <> 'DROPPED'
         group by en."studentId"
         order by cnt desc
         limit 2
      `)).rows ?? []) as { studentId: number; cnt: number }[];
      if (candidates.length === 1 && Number(candidates[0].studentId) !== stu.studentId) {
        const [alt] = await db
          .select({
            studentId: students.id, userId: students.userId, studentCode: students.studentCode,
            firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
            majorName: majors.name, universityId: students.universityId,
          })
          .from(students)
          .innerJoin(users, eq(users.id, students.userId))
          .leftJoin(majors, eq(majors.id, students.majorId))
          .where(eq(students.id, Number(candidates[0].studentId)))
          .limit(1);
        if (alt) {
          stu = alt;
          courses = ((await db.execute(sql`
            select c.title as "courseTitle", c.code as "courseCode",
                   coalesce(c.units, 0)::int as "units",
                   o."groupNumber" as "groupNumber",
                   (pu."firstName" || ' ' || pu."lastName") as "professorName",
                   en.status as "status",
                   ex."examDate" as "examDate",
                   case when ex."startTime" is not null and ex."startTime" <> ''
                        then ex."startTime" || case when ex."endTime" is not null and ex."endTime" <> '' then ' – ' || ex."endTime" else '' end
                        else null end as "examTime"
              from enrollments en
              join course_offerings o on o.id = en."offeringId"
              join courses c on c.id = o."courseId"
              left join staff st on st.id = o."professorId"
              left join users pu on pu.id = st."userId"
              left join lateral (
                select sc."examDate"::text as "examDate", sc."startTime"::text as "startTime", sc."endTime"::text as "endTime"
                  from schedules sc
                 where sc."offeringId" = o.id and sc."scheduleType" = 'EXAM' and sc."examDate" is not null
                 order by sc."examDate", sc."startTime"
                 limit 1
              ) ex on true
             where en."studentId" = ${stu.studentId}
               and o."termId" = ${term.id}
               and en.status <> 'DROPPED'
             order by c.title
          `)).rows ?? []) as typeof courses;
        }
      }
    }
  }

  if (!courses.length) {
    return { ok: false, reason: 'EMPTY', message: 'برای این دانشجو در این نیمسال ثبت‌نامی (به‌جز حذف‌شده) وجود ندارد.' };
  }

  const gpaData = await calculateOfficialGpaBreakdown(stu.studentId).catch(() => null);

  return {
    ok: true,
    studentId: stu.studentId,
    userId: stu.userId,
    universityId: stu.universityId ?? null,
    studentName: `${stu.firstName} ${stu.lastName}`,
    studentCode: stu.studentCode,
    nationalId: maskNationalCode(ncOf(stu)),
    nationalIdMasked: maskNationalCode(ncOf(stu)),
    majorName: stu.majorName,
    termId: term.id,
    termTitle: term.title,
    courses,
    totalUnits: courses.reduce((s, c) => s + (Number(c.units) || 0), 0),
    passedUnits: gpaData?.passedUnits ?? 0,
    gpa: gpaData?.gpa ?? null,
    checkedAt: new Date().toISOString(),
  };
}

// ─────────────────── هـ) کارنامهٔ مالی دانشجو (گزارش چاپی با QR) ───────────────────

export type FinanceStatementVerification =
  | { ok: false; reason: 'BAD_TOKEN' | 'EXPIRED' | 'NOT_FOUND' | 'EMPTY'; message: string }
  | {
      ok: true;
      studentId: number;
      userId: number;
      universityId: number | null;
      studentName: string;
      studentCode: string;
      nationalId: string;
      nationalIdMasked: string;
      majorName: string | null;
      totals: {
        charges: number;
        discounts: number;
        sponsorships: number;
        payments: number;
        balance: number;
        chequesPending: number;
      };
      terms: {
        termTitle: string;
        charges: number;
        discounts: number;
        payments: number;
        balance: number;
      }[];
      checkedAt: string;
    };

/** توکن کارنامهٔ مالی — امضاشده و میان‌مدت (پیش‌فرض ۳۰ روز، سقف ۱ سال) */
export async function issueFinanceStatementToken(
  userId: number,
  student?: { id: number; code: string | null; universityId?: number | null } | null,
): Promise<{ token: string; expiresAt: string }> {
  const configured = await getNumber('FINANCE_STMT_TTL_MINUTES', 10080);
  if (!Number.isFinite(configured) || configured <= 0) {
    log.warn('finance_stmt_ttl_invalid', { configured });
    throw new Error('مدت اعتبار کارنامهٔ مالی (FINANCE_STMT_TTL_MINUTES) باید عددی بزرگ‌تر از صفر باشد.');
  }
  const ttlMin = Math.min(configured, 525600); // سقف ۱ سال — کارنامه نباید دائمی شود
  const token = await signToken({
    uid: userId,
    sid: Number(student?.id ?? 0),
    sc: String(student?.code ?? ''),
    uni: Number(student?.universityId ?? 0),
    kind: 'FINANCE_STMT',
  }, ttlMin * 60);
  return { token, expiresAt: new Date(Date.now() + ttlMin * 60_000).toISOString() };
}

export async function verifyFinanceStatement(rawToken: string): Promise<FinanceStatementVerification> {
  const sig = await verifyTokenSignature<{ uid: number; kind: string }>(rawToken);
  if (!sig.ok) {
    return {
      ok: false,
      reason: sig.reason === 'EXPIRED' ? 'EXPIRED' : 'BAD_TOKEN',
      message: sig.reason === 'EXPIRED'
        ? 'این کارنامه منقضی شده است؛ دانشجو باید از سامانه کارنامهٔ تازه بگیرد.'
        : 'توکن نامعتبر یا دستکاری‌شده است.',
    };
  }
  if (sig.payload.kind !== 'FINANCE_STMT') return { ok: false, reason: 'BAD_TOKEN', message: 'نوع توکن با کارنامهٔ مالی همخوانی ندارد.' };

  // پروندهٔ دقیقِ همین سند (شناسه/شمارهٔ دانشجویی نهفته در توکن؛ نه حدس)
  const target = await resolveTargetStudentId(sig.payload);
  if (!target) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  const [stu] = await db
    .select({
      studentId: students.id, userId: students.userId, studentCode: students.studentCode,
      firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
      majorName: majors.name, universityId: students.universityId,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .where(eq(students.id, target.id))
    .limit(1);
  if (!stu) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  // کارنامهٔ زنده از موتور مالی (تک‌منبع: getStudentFinance) — استعلام برخط، بدون اسنپ‌شات جدا
  const fin = await getStudentFinance(stu.studentId);
  if (!fin || fin.transcript.length === 0) {
    return { ok: false, reason: 'EMPTY', message: 'برای این دانشجو هیچ تراکنش مالی ثبت نشده است.' };
  }

  return {
    ok: true,
    studentId: stu.studentId,
    userId: stu.userId,
    universityId: stu.universityId ?? null,
    studentName: `${stu.firstName} ${stu.lastName}`,
    studentCode: stu.studentCode,
    nationalId: maskNationalCode(ncOf(stu)),
    nationalIdMasked: maskNationalCode(ncOf(stu)),
    majorName: stu.majorName,
    totals: {
      charges: fin.totals.charges,
      discounts: fin.totals.discounts,
      sponsorships: fin.totals.sponsorships,
      payments: fin.totals.payments,
      balance: fin.totals.balance,
      chequesPending: fin.totals.chequesPending,
    },
    terms: fin.transcript.map((t) => ({
      termTitle: t.termTitle,
      charges: t.charges,
      discounts: t.discounts,
      payments: t.payments,
      balance: t.balance,
    })),
    checkedAt: new Date().toISOString(),
  };
}

// ─────────────────── ج) اصالت‌سنجی کارنامهٔ تحصیلی ───────────────────
export type TranscriptVerification =
  | { ok: false; reason: 'BAD_TOKEN' | 'EXPIRED' | 'NOT_FOUND' | 'EMPTY'; message: string }
  | {
      ok: true;
      studentId: number;
      userId: number;
      universityId: number | null;
      studentName: string;
      studentCode: string;
      /** کد ملی کامل — استعلام‌کننده باید آن را با کارت ملی شخص مقایسه کند */
      nationalId: string;
      nationalIdMasked: string;
      /** وضعیت تحصیلی کل (فعال/فارغ‌التحصیل/…) به فارسی */
      statusLabel: string;
      majorName: string | null;
      degreeTitle: string | null;
      entryYear: number | null;
      gpa: number;
      totalUnits: number;
      passedUnits: number;
      policy: string;
      /** مرز مشروطی همین مقطع از آیین‌نامه */
      probationThreshold: number;
      /** آیا پرونده با شناسه/شمارهٔ نهفته در خود QR تطبیق داده شد؟ (نه با حدس) */
      pinned: boolean;
      /** صادرکنندهٔ همین QR: کارشناس/مدیری که از کارتابلش صادر شده (یا خود دانشجو) */
      issuer: {
        name: string;
        roleTitle: string;
        /** true = صدور خودکار از کارتابل خود دانشجو (نه کارشناس) */
        self: boolean;
      } | null;
      /** روش تطبیق پرونده: شناسهٔ دقیق / شمارهٔ دانشجویی / انتخاب قطعی کاربر */
      resolvedVia: 'SID' | 'SC' | 'UID_FALLBACK';
      /** سایر مقاطع همین شخص (دانش‌آموختهٔ چندمقطعی) */
      otherRecords: {
        studentCode: string;
        degreeTitle: string | null;
        statusLabel: string;
        entryYear: number | null;
        isGraduated: boolean;
      }[];
      /** وضعیت هر نیمسال: معدل، واحد و مشروطی */
      terms: {
        termCode: string | null;
        termTitle: string;
        gpa: number | null;
        units: number;
        passedUnits: number;
        isProbation: boolean;
      }[];
      checkedAt: string;
    };

/** توکن کارنامهٔ تحصیلی — امضاشده و میان‌مدت (پیش‌فرض ۳۰ روز، سقف ۱ سال) */
export async function issueTranscriptToken(
  userId: number,
  /**
   * پروندهٔ دقیقی که این کارنامه به آن تعلق دارد (شناسه + شمارهٔ دانشجویی).
   * برای افراد چندمقطعی حیاتی است: بدون آن، استعلام بین پرونده‌ها حدس می‌زند.
   */
  student?: { id: number; code: string | null; universityId?: number | null } | null,
  /** کاربری که از کارتابلش این سند صادر شده (برای درج نام صادرکننده در استعلام) */
  opts?: { issuedByUserId?: number | null },
): Promise<{ token: string; expiresAt: string }> {
  // تنظیم ممکن است هنوز ثبت نشده باشد؛ نبودِ آن نباید صدور کارنامه را بشکند
  // (پیش‌تر getNumber برای تنظیم ناشناخته خطا می‌داد و بلوک QR رندر نمی‌شد).
  const configured = await getNumber('TRANSCRIPT_TTL_MINUTES', 10080).catch(() => 10080);
  if (!Number.isFinite(configured) || configured <= 0) {
    throw new Error('مدت اعتبار کارنامهٔ تحصیلی (TRANSCRIPT_TTL_MINUTES) باید عددی بزرگ‌تر از صفر باشد.');
  }
  const ttlMin = Math.min(configured, 525600);
  const token = await signToken({
    uid: userId,
    sid: Number(student?.id ?? 0),
    sc: String(student?.code ?? ''),
    uni: Number(student?.universityId ?? 0),
    kind: 'TRANSCRIPT',
    iby: Number(opts?.issuedByUserId ?? 0),
  }, ttlMin * 60);
  return { token, expiresAt: new Date(Date.now() + ttlMin * 60_000).toISOString() };
}

/**
 * کاربری که درخواست را تأیید کرده (از `request_step_logs` → staff.userId).
 * برای درج «صادرکننده» در QR کارنامهٔ معتبرِ دانشجو؛ نبودش نباید صدور را بشکند.
 */
export async function issuerUserIdOfRequest(requestId: number): Promise<number | null> {
  try {
    const [r] = await db
      .select({ uid: staff.userId })
      .from(request_step_logs)
      .innerJoin(staff, eq(staff.id, request_step_logs.actorStaffId))
      .where(and(eq(request_step_logs.requestId, requestId), eq(request_step_logs.action, 'APPROVE')))
      .orderBy(desc(request_step_logs.completedAt))
      .limit(1);
    return r?.uid ?? null;
  } catch {
    return null;
  }
}

/**
 * استعلام برخط کارنامهٔ تحصیلی — خلاصهٔ رسمی (هویت + واحد‌ها + معدل).
 * ارقام زنده از موتور قوانین آموزشی (`calculateOfficialGPA`) خوانده می‌شود، پس
 * استعلام هیچ‌وقت با کارنامهٔ چاپی واگرا نمی‌شود.
 */
export async function verifyTranscript(rawToken: string): Promise<TranscriptVerification> {
  const sig = await verifyTokenSignature<{ uid: number; kind: string; iby?: number }>(rawToken);
  if (!sig.ok) {
    return {
      ok: false,
      reason: sig.reason === 'EXPIRED' ? 'EXPIRED' : 'BAD_TOKEN',
      message: sig.reason === 'EXPIRED'
        ? 'این کارنامهٔ تحصیلی منقضی شده است؛ دانشجو باید از سامانه کارنامهٔ تازه بگیرد.'
        : 'توکن نامعتبر یا دستکاری‌شده است.',
    };
  }
  if (sig.payload.kind !== 'TRANSCRIPT') {
    return { ok: false, reason: 'BAD_TOKEN', message: 'نوع توکن با کارنامهٔ تحصیلی همخوانی ندارد.' };
  }

  // پروندهٔ دقیقِ همین سند (نه حدس بین پرونده‌های شخص — مهم برای چندمقطعی‌ها)
  const target = await resolveTargetStudentId(sig.payload);
  if (!target) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  const [stu] = await db
    .select({
      studentId: students.id,
      userId: students.userId,
      universityId: students.universityId,
      studentCode: students.studentCode,
      entryYear: students.entryYear,
      status: students.status,
      samaStatusCode: students.samaStatusCode,
      firstName: users.firstName,
      lastName: users.lastName,
      nationalCodeEnc: users.nationalCodeEnc,
      majorName: majors.name,
      degreeTitle: degree_level_configs.title,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(eq(students.id, target.id))
    .limit(1);
  if (!stu) return { ok: false, reason: 'NOT_FOUND', message: 'دانشجویی با این توکن یافت نشد.' };

  // سایر مقاطع همین شخص (دانش‌آموختهٔ دو/چند مقطعی) — تا استعلام‌کننده ببیند
  // این شخص در مقطع دیگری هم پرونده دارد و همان کارنامه را اشتباه نگیرد.
  let otherRecords: {
    studentCode: string;
    degreeTitle: string | null;
    statusLabel: string;
    entryYear: number | null;
    isGraduated: boolean;
  }[] = [];
  const nc = ncOf(stu).trim();
  if (nc) {
    try {
      const others = await db
        .select({
          studentCode: students.studentCode,
          degreeTitle: degree_level_configs.title,
          status: students.status,
          samaStatusCode: students.samaStatusCode,
          entryYear: students.entryYear,
        })
        .from(students)
        .innerJoin(users, eq(users.id, students.userId))
        .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
        .where(and(
          (() => { const b = userNcBlindIndex(nc); return b ? eq(users.nationalCodeBlindIndex, b) : sql`1 = 0`; })(),
          sql`"students"."id" <> ${stu.studentId}`,
        ))
        .orderBy(desc(students.entryYear), desc(students.id))
        .limit(5);
      otherRecords = others.map(o => ({
        studentCode: o.studentCode,
        degreeTitle: o.degreeTitle,
        statusLabel: studentStatusFa(o.status, o.samaStatusCode),
        entryYear: o.entryYear ?? null,
        isGraduated: o.status === 'GRADUATED',
      }));
    } catch { /* فهرست سایر مقاطع اختیاری است */ }
  }

  // معدل کل + ریز ترم‌به‌ترم؛ اگر پرونده فقط در سیستم قدیمی نمره دارد، همان‌ها
  // خوانده می‌شوند تا استعلام با کارنامهٔ چاپی واگرا نشود.
  const gpaData = await calculateOfficialGpaBreakdown(stu.studentId).catch(() => null);
  if (!gpaData) {
    return { ok: false, reason: 'EMPTY', message: 'محاسبهٔ کارنامهٔ تحصیلی برای این دانشجو ممکن نشد.' };
  }

  // صادرکنندهٔ همین QR — کارشناس/مدیری که از کارتابلش صادر شده (یا خود دانشجو).
  // قدیمی‌ترها `iby` ندارند؛ آن حالت‌ها null می‌مانند و صفحه چیز اضافه‌ای نشان نمی‌دهد.
  let issuer: { name: string; roleTitle: string; self: boolean } | null = null;
  const issuerUserId = Number(sig.payload.iby ?? 0);
  if (issuerUserId > 0) {
    try {
      const [iu] = await db.select({ firstName: users.firstName, lastName: users.lastName })
        .from(users).where(eq(users.id, issuerUserId)).limit(1);
      if (iu) {
        let roleCode = '';
        try {
          const rs = await db.select({ code: roles.code })
            .from(user_roles).innerJoin(roles, eq(roles.id, user_roles.roleId))
            .where(eq(user_roles.userId, issuerUserId)).limit(8);
          roleCode = rs.map(r => r.code).find(c => c !== 'STUDENT') ?? rs[0]?.code ?? '';
        } catch { /* نقش اختیاری است */ }
        const { ROLE_LABELS } = await import('@/lib/panel-links');
        issuer = {
          name: `${iu.firstName ?? ''} ${iu.lastName ?? ''}`.trim() || 'کاربر سامانه',
          roleTitle: ROLE_LABELS[roleCode] ?? (roleCode || 'کارتابل سامانه'),
          self: issuerUserId === stu.userId,
        };
      }
    } catch { /* نبودِ صادرکننده استعلام را نمی‌شکند */ }
  }

  return {
    ok: true,
    studentId: stu.studentId,
    userId: stu.userId,
    universityId: stu.universityId ?? null,
    studentName: `${stu.firstName} ${stu.lastName}`,
    studentCode: stu.studentCode,
    // کد ملی کامل: استعلام‌کننده باید آن را با کارت ملی شخص مقایسه کند
    // (تصمیم مالک سامانه — نسخهٔ ماسک‌شده هم در nationalIdMasked موجود است).
    nationalId: maskNationalCode(ncOf(stu)),
    nationalIdMasked: maskNationalCode(ncOf(stu)),
    statusLabel: studentStatusFa(stu.status, stu.samaStatusCode),
    majorName: stu.majorName,
    degreeTitle: stu.degreeTitle,
    entryYear: stu.entryYear ?? null,
    gpa: gpaData.gpa,
    totalUnits: gpaData.totalUnits,
    passedUnits: gpaData.passedUnits,
    policy: String(gpaData.policy ?? ''),
    probationThreshold: gpaData.probationThreshold,
    pinned: target.via !== 'UID_FALLBACK',
    issuer,
    resolvedVia: target.via,
    otherRecords,
    terms: gpaData.terms.map(t => ({
      termCode: t.termCode,
      termTitle: t.termTitle,
      gpa: t.gpa,
      units: t.units,
      passedUnits: t.passedUnits,
      isProbation: t.isProbation,
    })),
    checkedAt: new Date().toISOString(),
  };
}

// ─────────────────── ه) زنجیرهٔ تحویل اوراق امتحان (QR تحویل) ───────────────────
export type ExamHandoverStep = 'VAULT' | 'FINALIZE' | 'INSTRUCTOR' | 'ARCHIVE';

export type ExamHandoverVerification =
  | { ok: false; reason: 'BAD_TOKEN' | 'EXPIRED' | 'NOT_FOUND'; message: string }
  | {
      ok: true;
      step: ExamHandoverStep;
      sessionId: number | null;
      hallId: number | null;
      offeringId: number | null;
      /** شرح خوانا برای تحویلگیرنده */
      title: string;
      details: { label: string; value: string }[];
      checkedAt: string;
    };

const HANDOVER_TTL_MINUTES = 180;

/**
 * توکن تحویل اوراق — امضاشده و کوتاه‌مدت (پیش‌فرض ۳ ساعت).
 *
 * فرستندهٔ اوراق (مراقب/مخزن) این توکن را به‌شکل QR نشان می‌دهد و تحویلگیرنده
 * (مخزن یا استاد) آن را اسکن می‌کند؛ صفحهٔ `/exam-handover/<token>` جزئیات
 * تحویل را نشان می‌دهد و با تأیید تحویلگیرنده، همان اکشنِ موتور اجرا می‌شود.
 */
export async function issueExamHandoverToken(px: {
  step: ExamHandoverStep;
  sessionId?: number | null;
  hallId?: number | null;
  offeringId?: number | null;
}): Promise<{ token: string; expiresAt: string }> {
  const payload: Record<string, string | number> = {
    kind: 'EXAM_HANDOVER',
    step: px.step,
    sid: Number(px.sessionId ?? 0),
    hid: Number(px.hallId ?? 0),
    oid: Number(px.offeringId ?? 0),
  };
  const token = await signToken(payload, HANDOVER_TTL_MINUTES * 60);
  return { token, expiresAt: new Date(Date.now() + HANDOVER_TTL_MINUTES * 60_000).toISOString() };
}

/** اعتبارسنجی توکن تحویل + خواندن شرح تحویل از پایگاه داده */
export async function verifyExamHandover(rawToken: string): Promise<ExamHandoverVerification> {
  const sig = await verifyTokenSignature<{ kind?: string; step?: string; sid?: number; hid?: number; oid?: number }>(rawToken);
  if (!sig.ok) {
    return {
      ok: false,
      reason: sig.reason === 'EXPIRED' ? 'EXPIRED' : 'BAD_TOKEN',
      message: sig.reason === 'EXPIRED'
        ? 'این کد تحویل منقضی شده است؛ فرستنده باید کد تازه بسازد.'
        : 'کد تحویل نامعتبر یا دستکاری‌شده است.',
    };
  }
  const step = String(sig.payload.step ?? '') as ExamHandoverStep;
  if (sig.payload.kind !== 'EXAM_HANDOVER' || !['VAULT', 'FINALIZE', 'INSTRUCTOR', 'ARCHIVE'].includes(step)) {
    return { ok: false, reason: 'BAD_TOKEN', message: 'نوع کد با تحویل اوراق همخوانی ندارد.' };
  }
  const sessionId = Number(sig.payload.sid ?? 0) || null;
  const hallId = Number(sig.payload.hid ?? 0) || null;
  const offeringId = Number(sig.payload.oid ?? 0) || null;

  const details: { label: string; value: string }[] = [];
  let title = 'تحویل اوراق امتحان';

  if (step === 'INSTRUCTOR' || step === 'ARCHIVE') {
    if (!offeringId) return { ok: false, reason: 'NOT_FOUND', message: 'ارائهٔ درس در کد تحویل مشخص نیست.' };
    const [row] = await db
      .select({
        courseTitle: courses.title, courseCode: courses.code,
        professorName: sql<string>`${users.firstName} || ' ' || ${users.lastName}`,
        termTitle: academic_terms.title,
        deliveryStatus: instructor_deliveries.status,
        returnedAt: instructor_deliveries.returnedAt,
        sheets: instructor_deliveries.sheetCount,
      })
      .from(course_offerings)
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .leftJoin(academic_terms, eq(academic_terms.id, course_offerings.termId))
      .leftJoin(staff, eq(staff.id, course_offerings.professorId))
      .leftJoin(users, eq(users.id, staff.userId))
      .leftJoin(instructor_deliveries, and(
        eq(instructor_deliveries.courseOfferingId, course_offerings.id),
        sql`${instructor_deliveries.status} <> 'ARCHIVED'`,
      ))
      .where(eq(course_offerings.id, offeringId))
      .limit(1);
    if (!row) return { ok: false, reason: 'NOT_FOUND', message: 'ارائهٔ درس یافت نشد.' };
    title = step === 'ARCHIVE' ? 'بازگشت اوراق اصلاح‌شده به بایگانی' : 'تحویل اوراق امتحان به استاد';
    details.push(
      { label: 'درس', value: `${row.courseCode} — ${row.courseTitle}` },
      { label: 'استاد', value: row.professorName ?? '—' },
      { label: 'نیمسال', value: row.termTitle ?? '—' },
      { label: 'وضعیت تحویل', value: row.deliveryStatus ?? 'تحویل فعالی نیست' },
      { label: 'تعداد اوراق', value: row.sheets != null ? String(row.sheets) : '—' },
    );
  } else {
    if (!sessionId) return { ok: false, reason: 'NOT_FOUND', message: 'جلسهٔ امتحان در کد تحویل مشخص نیست.' };
    const [row] = await db
      .select({
        examDate: exam_sessions.examDate, startTime: exam_sessions.startTime, endTime: exam_sessions.endTime,
        hallName: exam_halls.name, buildingName: exam_halls.buildingName,
        present: sql<number>`(select count(*) from exam_attendances ea where ea."examId" = ${exam_sessions.id} and ea."isPresent" = 1)::int`,
        total: sql<number>`(select count(*) from exam_attendances ea where ea."examId" = ${exam_sessions.id})::int`,
        minutesSigned: sql<number>`(select count(*) from exam_minutes m where m."sessionId" = ${exam_sessions.id} and m."isSignedAndFinalized" = 1)::int`,
        vaultReceived: sql<number>`(select count(*) from exam_minutes m where m."sessionId" = ${exam_sessions.id} and m."vaultReceivedAt" is not null)::int`,
        packets: sql<number>`(select count(*) from exam_course_packets p where p."examId" = ${exam_sessions.id})::int`,
        delivered: sql<number>`(select count(*) from exam_course_packets p where p."examId" = ${exam_sessions.id} and p."handoverStatus" = 'DELIVERED')::int`,
      })
      .from(exam_sessions)
      .leftJoin(exam_halls, hallId ? eq(exam_halls.id, hallId) : sql`true`)
      .where(eq(exam_sessions.id, sessionId))
      .limit(1);
    if (!row) return { ok: false, reason: 'NOT_FOUND', message: 'جلسهٔ امتحان یافت نشد.' };
    title = step === 'VAULT' ? 'تحویل اوراق سالن به مخزن' : 'نهایی‌سازی تحویل اوراق به مخزن';
    details.push(
      { label: 'سالن', value: `${row.hallName ?? '—'}${row.buildingName ? ` (${row.buildingName})` : ''}` },
      { label: 'تاریخ/ساعت', value: `${row.examDate} — ${row.startTime} تا ${row.endTime}` },
      { label: 'حضور ثبت‌شده', value: `${row.present} از ${row.total}` },
      { label: 'صورت‌جلسه', value: row.minutesSigned ? 'امضا شده ✓' : 'امضا نشده ✗' },
      { label: 'دریافت مخزن', value: row.vaultReceived ? 'ثبت شده ✓' : 'ثبت نشده ✗' },
      { label: 'بسته‌های اوراق', value: `${row.packets} بسته (${row.delivered} تحویل‌شده)` },
    );
  }

  return { ok: true, step, sessionId, hallId, offeringId, title, details, checkedAt: new Date().toISOString() };
}

// ─────────────────── د) اصالت‌سنجی گواهینامهٔ دوره‌های آزاد ───────────────────
/** اثر انگشت SHA-256 روی فیلد‌های اساسی گواهینامه — برای کشف دستکاری */
export function certificateFingerprint(input: {
  certificateNumber: string; learnerId: number; courseId: number; grade: string | number; totalHours: number; issueDate: string;
}): string {
  const canonical = [
    input.certificateNumber.trim().toUpperCase(),
    input.learnerId, input.courseId,
    Number(input.grade).toFixed(2),
    input.totalHours,
    String(input.issueDate).trim(),
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export type CertificateVerdict = 'VALID' | 'REVOKED' | 'NOT_FOUND' | 'TAMPERED';

export type CertificateVerification =
  | { verdict: 'NOT_FOUND' }
  | {
      verdict: Exclude<CertificateVerdict, 'NOT_FOUND'>;
      certificateNumber: string;
      verificationHash: string;
      fullNameFa: string;
      fullNameEn: string | null;
      nationalIdMasked: string;
      courseTitleFa: string;
      courseTitleEn: string | null;
      instructorName: string;
      courseHours: number;
      grade: number;
      gradeStatus: string;
      issueDate: string;
      message: string;
    };

const gradeLabel = (g: number) => (g >= 19 ? 'عالی (A+)' : g >= 17 ? 'خیلی خوب (A)' : g >= 15 ? 'خوب (B)' : 'قبول (Pass)');

export async function issueShortTermCertificate(registrationId: number) {
  // check-then-insert اتمیک: قفل FOR UPDATE روی ثبت‌نام (سریال‌سازی صدور
  // تکراری برای یک ثبت‌نام) + قفل توافقی برای شمارهٔ سریال سراسری.
  return db.transaction(async tx => {
    const [reg] = await tx
      .select()
      .from(short_term_registrations)
      .where(eq(short_term_registrations.id, registrationId))
      .limit(1)
      .for('update');
    if (!reg) throw new Error('ثبت‌نام یافت نشد.');
    if (!reg.isPassed) throw new Error('فقط برای پذیرفته‌شدگان گواهینامه صادر می‌شود.');
    if (reg.certificateIssued) throw new Error('برای این ثبت‌نام پیش‌تر گواهینامه صادر شده است.');

    const [course] = await tx.select().from(short_term_courses).where(eq(short_term_courses.id, reg.courseId)).limit(1);
    const [learner] = await tx.select().from(short_term_learners).where(eq(short_term_learners.id, reg.learnerId)).limit(1);
    if (!course || !learner) throw new Error('دوره یا شرکت‌کننده یافت نشد.');

    // شمارهٔ سریال از دنبالهٔ پایگاه داده (نه count(*) که در race تکراری می‌دهد).
    // init زیر قفل توافقی انجام می‌شود تا دو تراکنش همزمان دنباله را به عقب برنگردانند.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('short_term_certificate_seq', 0))`);
    await tx.execute(sql`CREATE SEQUENCE IF NOT EXISTS short_term_certificate_seq`);
    await tx.execute(sql`
      SELECT setval('short_term_certificate_seq',
        GREATEST((SELECT count(*)::int FROM short_term_certificates),
                 (SELECT last_value::int FROM short_term_certificate_seq)), true)
    `);
    const seqRes = await tx.execute(sql`SELECT nextval('short_term_certificate_seq') AS seq`);
    const seq = Number((seqRes.rows[0] as unknown as { seq: string | number }).seq);
    if (!Number.isFinite(seq) || seq <= 0) throw new Error('تولید شمارهٔ گواهینامه ناموفق بود.');
    const year = new Date().getFullYear();
    const certificateNumber = `AFQ-CERT-${year}-${String(1000 + seq)}`;
    const grade = Number(reg.finalGrade ?? 0);
    const issueDate = `${year}/${String(new Date().getMonth() + 1).padStart(2, '0')}/${String(new Date().getDate()).padStart(2, '0')}`;
    const verificationHash = certificateFingerprint({
      certificateNumber, learnerId: reg.learnerId, courseId: reg.courseId, grade, totalHours: course.hours, issueDate,
    });

    const [ins] = await tx.insert(short_term_certificates).values({
      certificateNumber, verificationHash,
      learnerId: reg.learnerId, courseId: reg.courseId, registrationId: reg.id,
      fullNameFa: learner.fullName, fullNameEn: learner.fullNameEn,
      courseTitleFa: course.title, courseTitleEn: course.titleEn,
      grade: String(grade), totalHours: course.hours, issueDate,
      universityId: reg.universityId ?? course.universityId ?? learner.universityId ?? null,
    }).returning({ id: short_term_certificates.id });

    await tx.update(short_term_registrations)
      .set({ certificateIssued: 1, certificateId: ins.id })
      .where(eq(short_term_registrations.id, reg.id));

    log.info('certificate_issued', { certificateNumber, registrationId: reg.id });
    return { id: ins.id, certificateNumber, verificationHash };
  });
}

export async function revokeCertificate(certificateNumber: string) {
  await db.update(short_term_certificates).set({ isRevoked: 1 }).where(eq(short_term_certificates.certificateNumber, certificateNumber.trim().toUpperCase()));
}

/** اصالت‌سنجی عمومی — اثر انگشت دوباره محاسبه و با مقدار ذخیره‌شده مقایسه می‌شود */
export async function verifyCertificate(rawCode: string): Promise<CertificateVerification> {
  const code = String(rawCode ?? '').trim().toUpperCase();
  const [c] = await db
    .select({
      certificateNumber: short_term_certificates.certificateNumber,
      verificationHash: short_term_certificates.verificationHash,
      fullNameFa: short_term_certificates.fullNameFa,
      fullNameEn: short_term_certificates.fullNameEn,
      courseTitleFa: short_term_certificates.courseTitleFa,
      courseTitleEn: short_term_certificates.courseTitleEn,
      grade: short_term_certificates.grade,
      totalHours: short_term_certificates.totalHours,
      issueDate: short_term_certificates.issueDate,
      isRevoked: short_term_certificates.isRevoked,
      learnerId: short_term_certificates.learnerId,
      courseId: short_term_certificates.courseId,
      nationalId: short_term_learners.nationalId,
      instructorName: short_term_courses.instructorName,
    })
    .from(short_term_certificates)
    .innerJoin(short_term_learners, eq(short_term_learners.id, short_term_certificates.learnerId))
    .innerJoin(short_term_courses, eq(short_term_courses.id, short_term_certificates.courseId))
    .where(eq(short_term_certificates.certificateNumber, code))
    .limit(1);

  if (!c) return { verdict: 'NOT_FOUND' };

  const recomputed = certificateFingerprint({
    certificateNumber: c.certificateNumber, learnerId: c.learnerId, courseId: c.courseId,
    grade: c.grade, totalHours: c.totalHours, issueDate: c.issueDate,
  });
  const grade = Math.round(Number(c.grade) * 100) / 100;
  const base = {
    certificateNumber: c.certificateNumber,
    verificationHash: c.verificationHash,
    fullNameFa: c.fullNameFa,
    fullNameEn: c.fullNameEn,
    nationalIdMasked: maskNationalCode(c.nationalId),
    courseTitleFa: c.courseTitleFa,
    courseTitleEn: c.courseTitleEn,
    instructorName: c.instructorName,
    courseHours: c.totalHours,
    grade,
    gradeStatus: gradeLabel(grade),
    issueDate: c.issueDate,
  };

  if (recomputed !== c.verificationHash) {
    log.warn('certificate_tampered', { certificateNumber: c.certificateNumber });
    return { ...base, verdict: 'TAMPERED', message: 'اثر انگشت امنیتی گواهینامه با محتوای آن همخوانی ندارد — احتمال دستکاری در سوابق.' };
  }
  if (c.isRevoked) return { ...base, verdict: 'REVOKED', message: 'این گواهینامه توسط اداره کل آموزش باطل شده است.' };
  return { ...base, verdict: 'VALID', message: 'گواهینامه معتبر است و در سوابق دانشگاه آفاق ثبت شده است.' };
}

// ─────────────────── د) دادهٔ کارت ورود به جلسه (پنل دانشجو) ───────────────────

export type ExamCardData = {
  studentId: number;
  studentCode: string;
  fullName: string;
  nationalIdMasked: string;
  majorName: string | null;
  entryYear: number | null;
  termTitle: string;
  debt: number;
  isFinancialCleared: boolean;
  courses: {
    enrollmentId: number;
    courseCode: string;
    courseTitle: string;
    units: number;
    professorName: string | null;
    classRoomName: string | null;
    examDate: string;
    examTime: string;
    examHall: string | null;
    seatNumber: number | null;
    hasEvaluated: boolean;
  }[];
};

/**
 * دادهٔ واقعی کارت ورود به جلسه برای پنل دانشجو.
 *
 * پیش‌تر این صفحه چهار درس ساختگی با «سالن آمفی‌تئاتر مرکزی / صندلی ۳۰۱» و
 * بدهی ثابت ۵٬۰۰۰٬۰۰۰ ریال نشان می‌داد و دکمهٔ پرداخت فقط یک setState بود.
 * حالا درس‌ها از ثبت‌نام‌های واقعی، سالن/صندلی از تخصیص صندلی (و در نبود آن از
 * زمان‌بندی EXAM) و بدهی از دفتر کل مالی خوانده می‌شود.
 */
export async function getExamCardData(
  userId: number,
  resolvedTerm?: { id: number; title: string } | null,
): Promise<ExamCardData | null> {
  // ترتیب قطعیِ رکورد دانشجویی — همان قانون getStudentByUser (ACTIVE اول،
  // سپس جدیدترین). کاربرِ چندشماره‌ای (چند پروندهٔ دانشجویی) باید در همهٔ
  // صفحات یک پروندهٔ واحد ببیند؛ limit(1) بدون ترتیب پروندهٔ تصادفی می‌داد.
  const [stu] = await db
    .select({
      studentId: students.id, studentCode: students.studentCode, entryYear: students.entryYear,
      universityId: students.universityId,
      firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
      majorName: majors.name,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .where(eq(users.id, userId))
    .orderBy(sql`CASE WHEN ${students.status} = 'ACTIVE' THEN 0 ELSE 1 END`, desc(students.id))
    .limit(1);
  if (!stu) return null;

  const term = resolvedTerm !== undefined ? resolvedTerm : await currentTermFor(stu.universityId);
  const debt = await studentDebtRials(stu.studentId);

  const rows = ((await db.execute(sql`
    select en.id as "enrollmentId",
           c.code as "courseCode", c.title as "courseTitle", coalesce(c.units, 0)::int as "units",
           (pu."firstName" || ' ' || pu."lastName") as "professorName",
           cr.name as "classRoomName",
           coalesce(es."examDate", sc."examDate"::text, '') as "examDate",
           coalesce(es."startTime", sc."startTime"::text, '') as "startTime",
           coalesce(es."endTime", sc."endTime"::text, '') as "endTime",
           eh.name as "hallName", sa."seatNumber" as "seatNumber",
           en."hasEvaluated"::int as "hasEvaluated"
      from enrollments en
      join course_offerings o on o.id = en."offeringId"
      join courses c on c.id = o."courseId"
      left join staff st on st.id = o."professorId"
      left join users pu on pu.id = st."userId"
      left join schedules sc on sc."offeringId" = o.id and sc."scheduleType" = 'EXAM'
      left join classrooms cr on cr.id = sc."roomId"
      left join seat_allocations sa on sa."enrollmentId" = en.id
      left join exam_sessions es on es.id = sa."sessionId"
      left join exam_halls eh on eh.id = sa."hallId"
     where en."studentId" = ${stu.studentId}
       and (${term ? sql`o."termId" = ${term.id}` : sql`true`})
     order by coalesce(es."examDate", sc."examDate"::text, ''), coalesce(es."startTime", sc."startTime"::text, '')
  `)).rows ?? []) as unknown as {
    enrollmentId: number; courseCode: string; courseTitle: string; units: number;
    professorName: string | null; classRoomName: string | null; examDate: string;
    startTime: string; endTime: string; hallName: string | null; seatNumber: number | null; hasEvaluated: number;
  }[];

  return {
    studentId: stu.studentId,
    studentCode: stu.studentCode,
    fullName: `${stu.firstName} ${stu.lastName}`,
    nationalIdMasked: maskNationalCode(ncOf(stu)),
    majorName: stu.majorName,
    entryYear: stu.entryYear,
    termTitle: term?.title ?? '—',
    debt,
    isFinancialCleared: debt === 0,
    courses: rows.map(r => ({
      enrollmentId: r.enrollmentId,
      courseCode: r.courseCode,
      courseTitle: r.courseTitle,
      units: r.units,
      professorName: r.professorName,
      classRoomName: r.classRoomName,
      examDate: r.examDate || '—',
      examTime: r.startTime ? `${r.startTime} – ${r.endTime}` : '—',
      examHall: r.hallName,
      seatNumber: r.seatNumber,
      hasEvaluated: r.hasEvaluated === 1,
    })),
  };
}
