import { and, desc, eq, inArray } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { db } from '@/db';
import {
  academic_terms, course_offerings, courses, departments, document_signatures,
  electronic_documents, professor_term_contracts, schedules, staff, signature_otps,
  teaching_rates,
} from '@/db/schema';
import { getFiscalYear, getSetting } from '@/lib/settings';
import { formatJalaliDate } from '@/lib/calendar';
import { isDemoMode } from '@/lib/auth';
import { logger as log } from '@/lib/logger';
import { legacyOtpDigest, newOtpCode, otpDigest, otpEqual } from '@/lib/otp';
import { groupIntoMerged, mergedDisplayTitle, mergedGroupKey, offeringSharedKeys } from '@/lib/professor-data';

/** تعداد هفته‌های تدریس در هر نیمسال (هم‌راستا با مولد جلسات) */
export const TERM_WEEKS = 16;

export type ContractLine = {
  offeringId: number;
  code: string;
  title: string;
  groupNumber: number;
  theoryUnits: number;
  practicalUnits: number;
  weeklyHours: number;
  termTotalHours: number;
};

export type ContractDraft = {
  contractNo: string;
  contractDate: string;
  termTitle: string;
  professorName: string;
  nationalCode: string;
  staffCode: string;
  bankAccountNo: string;
  staffType: string;
  academicRank: string;
  academicBase: string;
  degree: string;
  departmentName: string;
  cooperationType: string;
  hourlyRate: number;
  minutesPerUnit?: number;
  lines: ContractLine[];
  totalTermHours: number;
  totalUnits: number;
  grossAmount: number;
  taxRatePercent: number;
  taxDeduction: number;
  insuranceRatePercent: number;
  insuranceDeduction: number;
  netAmount: number;
  midtermPayment: number;
  finalPayment: number;
};

/** نرخ‌ها و درصدها از تنظیمات سامانه (قابل مدیریت توسط مدیر در «تنظیمات») */
export async function contractSettings() {
  const hourlyRate = Number((await getSetting('HOURLY_RATE_TMN')) || 850000);
  const taxRatePercent = Number((await getSetting('CONTRACT_TAX_PERCENT')) || 10);
  const insuranceRatePercent = Number((await getSetting('CONTRACT_INSURANCE_PERCENT')) || 7);
  const minutesPerUnit = Number((await getSetting('CONTRACT_MINUTES_PER_UNIT')) || 0);
  return { hourlyRate, taxRatePercent, insuranceRatePercent, minutesPerUnit };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** قراردادِ واقعیِ استاد از درس‌های واقعی او در ترم (نه دادهٔ ثابت) */
export async function buildContractDraft(staffId: number, termId: number): Promise<ContractDraft | null> {
  const [me] = await db.select().from(staff).where(eq(staff.id, staffId)).limit(1);
  if (!me) return null;
  const [term] = await db.select().from(academic_terms).where(eq(academic_terms.id, termId)).limit(1);
  if (!term) return null;
  const { hourlyRate, taxRatePercent, insuranceRatePercent, minutesPerUnit } = await contractSettings();

  const offers = await db
    .select({ offering: course_offerings, course: courses })
    .from(course_offerings)
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(eq(course_offerings.professorId, staffId), eq(course_offerings.termId, termId), eq(course_offerings.isActive, 1)));

  const directed = offers.filter(o => o.offering.offeringType === 'DIRECTED_READING');
  const teachable = offers.filter(o => o.offering.offeringType !== 'DIRECTED_READING');
  const offeringIds = teachable.map(o => o.offering.id);
  const allSched = offeringIds.length
    ? await db
        .select({
          offeringId: schedules.offeringId,
          dayOfWeek: schedules.dayOfWeek,
          startTime: schedules.startTime,
          endTime: schedules.endTime,
          roomId: schedules.roomId,
        })
        .from(schedules)
        .where(and(inArray(schedules.offeringId, offeringIds), eq(schedules.scheduleType, 'CLASS')))
    : [];
  const schedByOffering = new Map<number, typeof allSched>();
  for (const r of allSched) {
    const list = schedByOffering.get(r.offeringId) ?? [];
    list.push(r);
    schedByOffering.set(r.offeringId, list);
  }
  const sharedKeys = await offeringSharedKeys(offeringIds);
  const groups = groupIntoMerged(
    teachable,
    o => o.offering.id,
    o => mergedGroupKey(
      sharedKeys.get(o.offering.id) ?? null,
      (schedByOffering.get(o.offering.id) ?? []).map(s => ({
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime ? String(s.startTime).slice(0, 5) : null,
        endTime: s.endTime ? String(s.endTime).slice(0, 5) : null,
        roomKey: s.roomId,
      })),
    ),
  );

  const lines: ContractLine[] = [];
  for (const g of groups) {
    const primary = g.members.find(m => m.offering.id === g.primaryId) ?? g.members[0];
    const codes = [...new Set(g.members.map(m => m.course.code))];
    const rows = schedByOffering.get(primary.offering.id) ?? [];
    const weekly = rows.reduce((acc, r) => {
      const [sh, sm] = String(r.startTime).split(':').map(Number);
      const [eh, em] = String(r.endTime).split(':').map(Number);
      return acc + ((eh * 60 + em) - (sh * 60 + sm)) / 60;
    }, 0);
    const baseUnits = Number(primary.course.units) || 0;
    const weeklyHours = minutesPerUnit > 0
      ? (baseUnits * minutesPerUnit) / 60
      : Math.max(weekly, baseUnits || 1);
    lines.push({
      offeringId: primary.offering.id,
      code: codes.join(' / '),
      title: g.merged ? mergedDisplayTitle(primary.course.title, codes) : primary.course.title,
      groupNumber: primary.offering.groupNumber,
      theoryUnits: Number(primary.course.theoreticalUnits ?? 0),
      practicalUnits: Number(primary.course.practicalUnits ?? 0),
      weeklyHours: round2(weeklyHours),
      termTotalHours: round2(weeklyHours * TERM_WEEKS),
    });
  }
  for (const d of directed) {
    lines.push({
      offeringId: d.offering.id,
      code: d.course.code,
      title: `${d.course.title} (معرفی به استاد)`,
      groupNumber: d.offering.groupNumber,
      theoryUnits: 0,
      practicalUnits: 0,
      weeklyHours: 0,
      termTotalHours: 0,
    });
  }

  const totalTermHours = round2(lines.reduce((s, l) => s + l.termTotalHours, 0));
  const totalUnits = round2(lines.reduce((s, l) => s + l.theoryUnits + l.practicalUnits, 0));
  const grossAmount = Math.round(totalTermHours * hourlyRate);
  const taxDeduction = Math.round((grossAmount * taxRatePercent) / 100);
  const insuranceDeduction = Math.round((grossAmount * insuranceRatePercent) / 100);
  const netAmount = grossAmount - taxDeduction - insuranceDeduction;

  const [dep] = me.departmentId
    ? await db.select({ name: departments.name }).from(departments).where(eq(departments.id, me.departmentId)).limit(1)
    : [];

  const contractNo = `CON-${term.termCode}-${me.staffCode.replace(/\D/g, '').slice(-4)}`;

  return {
    contractNo,
    contractDate: formatJalaliDate(new Date()),
    termTitle: term.title,
    professorName: '',
    nationalCode: '',
    staffCode: me.staffCode,
    minutesPerUnit,
    bankAccountNo: me.bankAccountNo || '',
    staffType: me.staffType || '',
    academicRank: me.academicRank || '',
    academicBase: me.academicBase || '',
    degree: me.degree || '',
    departmentName: dep?.name || '',
    cooperationType: me.cooperationType || 'حق‌التدریس',
    hourlyRate,
    lines,
    totalTermHours,
    totalUnits,
    grossAmount,
    taxRatePercent,
    taxDeduction,
    insuranceRatePercent,
    insuranceDeduction,
    netAmount,
    midtermPayment: Math.round(netAmount / 2),
    finalPayment: netAmount - Math.round(netAmount / 2),
  };
}

/** بازسازی «نام استاد» از کاربر (سرویس‌ساید) هنگام ساخت سند */
export function attachProfessorIdentity(draft: ContractDraft, name: string, nationalCode: string): ContractDraft {
  return { ...draft, professorName: name, nationalCode };
}

/** JSON پایدار (مرتب) برای هش واقعی SHA-256 سند */
export function canonicalJson(obj: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        const val = (v as Record<string, unknown>)[k];
        if (val !== undefined && val !== null) out[k] = normalize(val);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(normalize(obj));
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * ساخت/بروزرسانی رکورد قرارداد و سند الکترونیک (idempotent):
 * سند PENDING هر بار با آخرین دادهٔ واقعی بازنویسی می‌شود؛ سند SIGNED دست‌نخورده می‌ماند.
 */
export async function ensureContractDocument(staffId: number, termId: number, identity: { name: string; nationalCode: string }) {
  const draft = await buildContractDraft(staffId, termId);
  if (!draft) return { ok: false as const, error: 'دادهٔ قرارداد قابل ساخت نیست (پروندهٔ استاد یا ترم ناقص است).' };
  const full = attachProfessorIdentity(draft, identity.name, identity.nationalCode);

  const [existing] = await db.select().from(electronic_documents)
    .where(and(eq(electronic_documents.staffId, staffId), eq(electronic_documents.termId, termId), eq(electronic_documents.docType, 'TEACHING_CONTRACT')))
    .limit(1);

  const snapshot = JSON.stringify(full);
  const hash = sha256Hex(canonicalJson(full));

  if (existing) {
    if (existing.signatureStatus === 'SIGNED') {
      return { ok: true as const, documentId: existing.id, signed: true, contract: full };
    }
    await db.update(electronic_documents).set({ documentSnapshot: snapshot, documentHash: hash }).where(eq(electronic_documents.id, existing.id));
    return { ok: true as const, documentId: existing.id, signed: false, contract: full };
  }

  // ردیف قرارداد ترم (معیار حقوقی/مالی)
  // مهاجرت 0056 — مهر اسنپ‌شات ترمیِ مرتبه/پایه/نرخ از پروندهٔ جاری استاد؛
  // محاسبهٔ مجددِ ترم قدیمی همین اعداد را می‌خواند نه اعداد امروز را.
  const [stRow] = await db
    .select({ academicRank: staff.academicRank, academicBase: staff.academicBase, degree: staff.degree })
    .from(staff).where(eq(staff.id, staffId)).limit(1);
  let snapRate: string | null = null;
  try {
    const year = Number(await getFiscalYear());
    const allRates = await db.select().from(teaching_rates);
    const rank = stRow?.academicRank ?? null;
    const degree = stRow?.degree ?? null;
    const base = stRow?.academicBase ?? null;
    const applicable = allRates
      .filter(r =>
        r.academicRank === rank &&
        r.degree === degree &&
        Number(r.effectiveYear ?? 0) <= year &&
        (r.academicBase == null || (base != null && r.academicBase === base)))
      .sort((a, b) =>
        ((b.academicBase != null ? 1 : 0) - (a.academicBase != null ? 1 : 0)) ||
        Number(b.effectiveYear ?? 0) - Number(a.effectiveYear ?? 0));
    if (applicable[0]?.baseRatePerUnit != null) snapRate = String(applicable[0].baseRatePerUnit);
  } catch { snapRate = null; }
  const [contractRow] = await db.insert(professor_term_contracts).values({
    staffId, termId,
    contractType: 'HOUR_RATE',
    taxRate: String(full.taxRatePercent),
    rankSnapshot: stRow?.academicRank ?? null,
    baseSnapshot: stRow?.academicBase ?? null,
    rateSnapshot: snapRate,
  }).returning({ id: professor_term_contracts.id });

  const [doc] = await db.insert(electronic_documents).values({
    contractId: contractRow.id,
    staffId, termId,
    docType: 'TEACHING_CONTRACT',
    title: `قرارداد تدریس — ${full.termTitle} — ${full.professorName}`,
    documentSnapshot: snapshot,
    documentHash: hash,
    signatureStatus: 'PENDING',
  }).returning({ id: electronic_documents.id });

  return { ok: true as const, documentId: doc.id, signed: false, contract: full };
}

/**
 * صدور کد یکبارمصرف امضای قرارداد.
 *
 * 🔐 پیش از این: کد **۵ رقمی** با `sha256` ساده ذخیره می‌شد (فضای ۹۰٬۰۰۰ و
 *    بدون نمک ⇒ با یک خواندن از بکاپ در چند میلی‌ثانیه قابل معکوس بود و امضای
 *    قرارداد قابل جعل می‌شد). حالا کد ۶ رقمی با HMAC فلفل‌دار و بافت یکتای
 *    `contract:<staffId>:<documentId>` ذخیره می‌شود و کد قبلی باطل می‌گردد.
 */
export async function issueContractOtp(staffId: number, documentId: number): Promise<{ ok: boolean; demoOtp?: string; error?: string }> {
  // 🔒 سقف صدور: ۳ کد در ۱۵ دقیقه (پیش از این بدون محدودیت بود ⇒ فرسایش پیامک
  //    و امکان چرخشِ کد برای دور زدن قفلِ ۵ تلاش).
  const { rateLimit } = await import('@/lib/rateLimit');
  const rl = await rateLimit(`contractotp:issue:${staffId}:${documentId}`, 3, 15 * 60);
  if (!rl.ok) {
    return { ok: false, error: 'تعداد درخواست کد بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.' };
  }
  const code = newOtpCode();
  const hash = otpDigest(code, `contract:${staffId}:${documentId}`);
  // کد قبلیِ مصرف‌نشده باطل می‌شود تا فقط آخرین کد معتبر باشد
  await db.delete(signature_otps).where(and(
    eq(signature_otps.staffId, staffId),
    eq(signature_otps.purpose, 'CONTRACT_SIGN'),
    eq(signature_otps.refId, documentId),
    eq(signature_otps.isUsed, 0),
  ));
  await db.insert(signature_otps).values({
    staffId, purpose: 'CONTRACT_SIGN', refId: documentId, otpHash: hash,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });
  return { ok: true, demoOtp: isDemoMode() ? code : undefined };
}

/** تأیید و امضای قرارداد — فقط با OTP معتبرِ استفاده‌نشده و منقضی‌نشده */
export async function signContract(
  staffId: number, documentId: number, otp: string, ip: string, userAgent: string,
): Promise<{ ok: boolean; error?: string }> {
  // ⚠️ پیش از این `orderBy(signature_otps.id)` صعودی بود ⇒ **قدیمی‌ترین** کدِ
  //    مصرف‌نشده بررسی می‌شد. حالا نزولی است: آخرین کد صادرشده.
  const [row] = await db.select().from(signature_otps)
    .where(and(eq(signature_otps.staffId, staffId), eq(signature_otps.purpose, 'CONTRACT_SIGN'), eq(signature_otps.refId, documentId), eq(signature_otps.isUsed, 0)))
    .orderBy(desc(signature_otps.id)).limit(1);
  if (!row) return { ok: false, error: 'کد تأییدی فعالی وجود ندارد؛ دوباره درخواست کد بدهید.' };
  if (new Date(row.expiresAt).getTime() < Date.now()) return { ok: false, error: 'کد منقضی شده است؛ کد جدید بگیرید.' };
  if (row.lockedAt) return { ok: false, error: 'به دلیل تلاش‌های ناموفق، درخواست امضا قفل شده است.' };

  // 🔐 مقایسهٔ زمان-ثابت؛ هشِ قدیمیِ در‌جریان هم پذیرفته می‌شود (سازگاری)
  const inputHash = otpDigest(otp, `contract:${staffId}:${documentId}`);
  const legacyHash = legacyOtpDigest(otp);
  if (!otpEqual(inputHash, row.otpHash) && !otpEqual(legacyHash, row.otpHash)) {
    const attempts = (row.attempts ?? 0) + 1;
    await db.update(signature_otps).set({ attempts, lockedAt: attempts >= 5 ? new Date() : null }).where(eq(signature_otps.id, row.id));
    return { ok: false, error: `کد تأیید نادرست است. (تلاش ${attempts} از ۵)` };
  }

  await db.update(signature_otps).set({ isUsed: 1 }).where(eq(signature_otps.id, row.id));
  const now = new Date();
  const [doc] = await db.select({ hash: electronic_documents.documentHash, contractNo: electronic_documents.title })
    .from(electronic_documents).where(eq(electronic_documents.id, documentId)).limit(1);
  await db.update(electronic_documents).set({ signatureStatus: 'SIGNED', signedAt: now }).where(eq(electronic_documents.id, documentId));
  await db.insert(document_signatures).values({
    documentId, staffId, signedAt: now, ipAddress: ip, userAgent: String(userAgent).slice(0, 300), otpUsed: `***${otp.trim().slice(-2)}`,
  });
  log.info('contract_signed', { documentId, staffId, hash: doc?.hash?.slice(0, 16) ?? '' });
  return { ok: true };
}
