/**
 * منطق خالص «پرتال خودخدمت داوطلب» (P2-01 / فاز ۱ نقشهٔ راه) — بدون DB/Next.
 *
 * مرز هویتی داوطلب با سه قید طراحی میشود:
 *   ۱) ورود کماختیار: کد ملی + کد دسترسی + OTP، با نشست زماندار و امضاشده؛
 *   ۲) قفل سمت سرور: وضعیت DRAFT تنها وضعیت قابلویرایش است؛
 *   ۳) کمینهسازی: خروجیهای audit و رسید هیچ PII خامی ندارند و شمارهٔ دانشجویی
 *      پیش از تأیید نهایی آموزش صادر نمیشود.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const APPLICANT_PORTAL_VERSION = '1.0';
export const APPLICANT_CONSENT_VERSION = 'applicant-registration-v1';
export const APPLICANT_OTP_TARGET = 'APPLICANT_PORTAL_LOGIN';
export const APPLICANT_COOKIE_NAME = 'afagh_applicant_session';
export const APPLICANT_TRACK_PREFIX = 'APF';

export type ApplicantStatus = 'DRAFT' | 'SUBMITTED';

export const APPLICANT_STEPS = ['IDENTITY', 'EDUCATION', 'CONFIRM'] as const;
export type ApplicantStep = (typeof APPLICANT_STEPS)[number];

export type ApplicantSessionPayload = {
  submissionId: number;
  universityId: number;
  exp: number;
};

export type ApplicantSessionVerifyResult =
  | { ok: true; payload: ApplicantSessionPayload }
  | { ok: false };

export type ApplicantStepValidation = { ok: boolean; errors: string[] };

export type ApplicantExpectedFields = {
  nationalCode?: string | null;
  fullName?: string | null;
  mobile?: string | null;
  majorId?: number | null;
  entryYear?: number | null;
  degreeLevelId?: number | null;
};

export type ApplicantSnapshot = Record<string, unknown>;

const EN_DIGITS = '0123456789';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** تبدیل ارقام فارسی/عربی و حذف جداسازها — فقط شکل ورودی را یکسان میکند. */
function toEnDigits(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => EN_DIGITS[FA_DIGITS.indexOf(d)])
    .replace(/[٠-٩]/g, (d) => EN_DIGITS[AR_DIGITS.indexOf(d)])
    .replace(/[\s\-_،,]/g, '');
}

/** رقمهای انگلیسی را جدا میکند — برخلاف normalize کد ملی، طول را کوتاه نمیکند. */
function digitsOnly(raw: unknown): string {
  return toEnDigits(raw).replace(/\D/g, '');
}

function cleanUpper(raw: unknown, max: number): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, max);
}

function normalizeText(raw: unknown, max: number): string {
  return String(raw ?? '')
    .replace(/[\u200c\u200f\u200e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function normalizeApplicantNationalCode(raw: unknown): string {
  return digitsOnly(raw).slice(0, 10);
}

export function normalizeApplicantMobile(raw: unknown): string {
  return digitsOnly(raw).slice(0, 11);
}

export function isValidApplicantNationalCodeShape(code: string): boolean {
  return /^\d{10}$/.test(code);
}

export function normalizeApplicantPortalCode(raw: unknown): string {
  return cleanUpper(raw, 20);
}

export function isValidApplicantPortalCodeShape(code: string): boolean {
  return /^[A-Z0-9]{8,20}$/.test(code);
}

export function normalizeApplicantOtp(raw: unknown): string {
  return toEnDigits(raw).slice(0, 6);
}

/** کد دسترسی انسانی: از رشتهٔ تصادفی سمت سرور ساخته میشود،自身 تصادفی ایجاد نمیکند. */
export function buildApplicantPortalCode(random: string): string {
  const clean = cleanUpper(random, 10).padEnd(10, '0');
  return `AP-${clean}`;
}

export function buildApplicantTrackingCode(input: {
  entryYear: number | string;
  universityCode: string;
  random: string;
}): string {
  const year = digitsOnly(input.entryYear).slice(0, 4).padStart(4, '0');
  const uni = cleanUpper(input.universityCode, 6).padEnd(3, 'X');
  const rnd = cleanUpper(input.random, 8).padEnd(8, '0');
  return `${APPLICANT_TRACK_PREFIX}-${year}-${uni}-${rnd}`;
}

export function isValidApplicantTrackingCodeShape(code: string): boolean {
  return /^APF-\d{4}-[A-Z0-9]{3,6}-[A-Z0-9]{8}$/.test(code);
}

/** DRAFT تنها وضعیتی است که اجازهٔ نوشتن دارد؛ قفل پس از SUBMITTED سروری است. */
export function canEditApplicantSubmission(status: string | null | undefined): boolean {
  return normalizeText(status, 20).toUpperCase() === 'DRAFT';
}

export function isApplicantSubmissionLocked(status: string | null | undefined): boolean {
  return !canEditApplicantSubmission(status);
}

export function nextApplicantStep(completed: readonly string[]): ApplicantStep | null {
  const done = new Set(completed.map((s) => normalizeText(s, 20).toUpperCase()));
  return APPLICANT_STEPS.find((s) => !done.has(s)) ?? null;
}

export function allApplicantStepsCompleted(completed: readonly string[]): boolean {
  return nextApplicantStep(completed) === null;
}

const STAGE_LABELS: Record<ApplicantStatus, { label: string; step: number; description: string }> = {
  DRAFT: {
    label: 'در حال تکمیل',
    step: 1,
    description: 'فرمها قابل ویرایشاند و هنوز کد رهگیری صادر نشده است.',
  },
  SUBMITTED: {
    label: 'ثبت نهایی شده',
    step: 4,
    description: 'اطلاعات قفل شده و کد رهگیری صادر شده است.',
  },
};

export function mapApplicantStatusToPublicStage(status: string | null | undefined) {
  const key = normalizeText(status, 20).toUpperCase() as ApplicantStatus;
  const stage = STAGE_LABELS[key] ?? STAGE_LABELS.DRAFT;
  return { ...stage, totalSteps: 4 };
}

/** اعتبارسنجی مرحلهٔ هویتی — فیلدهای قفلشده حتماً با دادهٔ سنجش برابرند. */
function validateIdentity(payload: Record<string, unknown>, expected: ApplicantExpectedFields): ApplicantStepValidation {
  const errors: string[] = [];
  const nc = normalizeApplicantNationalCode(payload.nationalCode);
  const expNc = normalizeApplicantNationalCode(expected.nationalCode);
  if (!isValidApplicantNationalCodeShape(nc)) errors.push('کد ملی باید ۱۰ رقم باشد.');
  if (expNc && nc !== expNc) errors.push('کد ملی با اطلاعات سنجش مطابقت ندارد.');

  const fullName = normalizeText(payload.fullName, 150);
  const expName = normalizeText(expected.fullName, 150);
  if (fullName.length < 3) errors.push('نام و نام خانوادگی را کامل وارد کنید.');
  if (expName && fullName !== expName) errors.push('نام و نام خانوادگی با اطلاعات سنجش مطابقت ندارد.');

  const mobile = normalizeApplicantMobile(payload.mobile);
  const expMobile = normalizeApplicantMobile(expected.mobile);
  if (!/^09\d{9}$/.test(mobile)) errors.push('شمارهٔ موبایل معتبر نیست.');
  if (expMobile && mobile !== expMobile) errors.push('شمارهٔ موبایل با اطلاعات سنجش مطابقت ندارد.');

  return { ok: errors.length === 0, errors };
}

function asPositiveInt(raw: unknown): number | null {
  const s = toEnDigits(raw);
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** مرحلهٔ آموزشی فقط بازبینی است؛ همۀ مقادیر از سنجش قفلاند. */
function validateEducation(payload: Record<string, unknown>, expected: ApplicantExpectedFields): ApplicantStepValidation {
  const errors: string[] = [];
  const fields: Array<keyof ApplicantExpectedFields> = ['majorId', 'entryYear', 'degreeLevelId'];
  for (const field of fields) {
    const got = asPositiveInt(payload[field]);
    const want = asPositiveInt(expected[field]);
    if (want === null) {
      errors.push(`اطلاعات ${field} در پروندهٔ سنجش موجود نیست.`);
    } else if (got !== want) {
      errors.push(`اطلاعات ${field} قابل تغییر توسط داوطلب نیست.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function validateConfirm(payload: Record<string, unknown>): ApplicantStepValidation {
  const errors: string[] = [];
  if (payload.accepted !== true) errors.push('تأیید صحت اطلاعات الزامی است.');
  if (payload.ackLock !== true) errors.push('باید قفل شدن اطلاعات پس از ثبت نهایی را بپذیرید.');
  if (normalizeText(payload.consentVersion, 80) !== APPLICANT_CONSENT_VERSION) {
    errors.push('نسخهٔ رضایت نامعتبر است.');
  }
  return { ok: errors.length === 0, errors };
}

export function validateApplicantStep(
  step: string | null | undefined,
  payload: Record<string, unknown>,
  expected: ApplicantExpectedFields = {},
): ApplicantStepValidation {
  const key = normalizeText(step, 20).toUpperCase();
  if (key === 'IDENTITY') return validateIdentity(payload, expected);
  if (key === 'EDUCATION') return validateEducation(payload, expected);
  if (key === 'CONFIRM') return validateConfirm(payload);
  return { ok: false, errors: ['مرحلۀ نامعتبر است.'] };
}

/** فقط فیلدهای مجاز هر مرحله واردnapshot میشوند — ورودی اضافی نادیدهگرفته میشود. */
export function mergeApplicantSnapshot(
  snapshot: ApplicantSnapshot,
  step: ApplicantStep,
  payload: Record<string, unknown>,
  expected: ApplicantExpectedFields = {},
): ApplicantSnapshot {
  const next: ApplicantSnapshot = { ...snapshot };
  if (step === 'IDENTITY') {
    next.nationalCode = normalizeApplicantNationalCode(payload.nationalCode ?? expected.nationalCode);
    next.fullName = normalizeText(payload.fullName ?? expected.fullName, 150);
    next.mobile = normalizeApplicantMobile(payload.mobile ?? expected.mobile);
  } else if (step === 'EDUCATION') {
    next.majorId = asPositiveInt(payload.majorId ?? expected.majorId);
    next.entryYear = asPositiveInt(payload.entryYear ?? expected.entryYear);
    next.degreeLevelId = asPositiveInt(payload.degreeLevelId ?? expected.degreeLevelId);
  } else if (step === 'CONFIRM') {
    next.accepted = payload.accepted === true;
    next.ackLock = payload.ackLock === true;
    next.consentVersion = normalizeText(payload.consentVersion, 80);
  }
  return next;
}

export function canSubmitApplicant(input: {
  status: string | null | undefined;
  completedSteps: readonly string[];
  snapshot: ApplicantSnapshot;
}): ApplicantStepValidation {
  const errors: string[] = [];
  if (!canEditApplicantSubmission(input.status)) errors.push('اطلاعات قبلاً ثبت نهایی شده و قفل است.');
  if (!allApplicantStepsCompleted(input.completedSteps)) errors.push('همۀ مراحل فرم باید تکمیل شوند.');
  if (input.snapshot.accepted !== true || input.snapshot.ackLock !== true) {
    errors.push('تأیید نهایی و پذیرش قفل اطلاعات الزامی است.');
  }
  if (normalizeText(input.snapshot.consentVersion, 80) !== APPLICANT_CONSENT_VERSION) {
    errors.push('نسخۀ رضایت معتبر نیست.');
  }
  return { ok: errors.length === 0, errors };
}

export function maskApplicantNationalCode(raw: unknown): string {
  const nc = normalizeApplicantNationalCode(raw);
  if (!isValidApplicantNationalCodeShape(nc)) return '—';
  return `${nc.slice(0, 3)}****${nc.slice(-2)}`;
}

export function maskApplicantMobile(raw: unknown): string {
  const m = normalizeApplicantMobile(raw);
  if (!/^09\d{9}$/.test(m)) return '—';
  return `${m.slice(0, 4)}****${m.slice(-3)}`;
}

/** جزئیات audit بدون نام، کد ملی، موبایل یا شمارهٔ دانشجویی. */
export function buildApplicantAuditDetails(input: {
  submissionId?: number | null;
  universityId?: number | null;
  action: string;
  status?: string | null;
  step?: string | null;
  trackingCode?: string | null;
}): string {
  const safeInt = (v: number | null | undefined): number | null =>
    Number.isInteger(v) && Number(v) > 0 ? Number(v) : null;
  return JSON.stringify({
    module: 'applicant-portal',
    version: APPLICANT_PORTAL_VERSION,
    action: normalizeText(input.action, 60) || 'UNKNOWN',
    submissionId: safeInt(input.submissionId),
    universityId: safeInt(input.universityId),
    status: normalizeText(input.status, 20).toUpperCase() || null,
    step: normalizeText(input.step, 20).toUpperCase() || null,
    trackingCode: normalizeText(input.trackingCode, 30).toUpperCase() || null,
  });
}

/** متادیتای رسید چاپی — صریحاً فاقد شمارهٔ دانشجویی است. */
export function buildApplicantReceiptMeta(input: {
  trackingCode: string;
  universityTitle: string;
  nowMs: number;
}) {
  let generatedAt = '';
  let jalali = '';
  try {
    generatedAt = new Date(input.nowMs).toISOString();
    jalali = new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'Asia/Tehran',
    }).format(new Date(input.nowMs));
  } catch {
    generatedAt = '';
    jalali = '';
  }
  return {
    title: 'رسید ثبت اطلاعات داوطلب',
    trackingCode: normalizeText(input.trackingCode, 30),
    universityTitle: normalizeText(input.universityTitle, 150) || 'دانشگاه',
    generatedAt,
    jalali,
    studentCode: null,
    version: APPLICANT_PORTAL_VERSION,
  };
}

function b64url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function fromB64url(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** نشست کماختیار داوطلب: امضای HMAC با انقضا و اتصال به دانشگاه/رکورد. */
export function buildApplicantSessionToken(payload: ApplicantSessionPayload, secret: string): string {
  const body = b64url(JSON.stringify({
    submissionId: payload.submissionId,
    universityId: payload.universityId,
    exp: payload.exp,
  }));
  return `${body}.${sign(body, secret)}`;
}

export function verifyApplicantSessionToken(
  token: string | null | undefined,
  secret: string,
  nowMs: number,
): ApplicantSessionVerifyResult {
  if (!token) return { ok: false };
  const parts = String(token).split('.');
  if (parts.length !== 2) return { ok: false };
  const [body, mac] = parts;
  if (!body || !mac || !safeEqual(mac, sign(body, secret))) return { ok: false };
  try {
    const raw = JSON.parse(fromB64url(body)) as Partial<ApplicantSessionPayload>;
    const submissionId = Number(raw.submissionId);
    const universityId = Number(raw.universityId);
    const exp = Number(raw.exp);
    if (!Number.isInteger(submissionId) || submissionId <= 0) return { ok: false };
    if (!Number.isInteger(universityId) || universityId <= 0) return { ok: false };
    if (!Number.isFinite(exp) || exp <= nowMs) return { ok: false };
    return { ok: true, payload: { submissionId, universityId, exp } };
  } catch {
    return { ok: false };
  }
}
