/**
 * سیاست‌های خالص موج ۱ حسابرسی آزمون آنلاین (بدون وابستگی به DB/Next — قابل تست واحد).
 *
 * پوشش:
 *  - وضعیت‌های مجاز ثبت‌نام برای شروع/فهرست آزمون (حذف DROPPED و WAITLISTED).
 *  - سیاست دلیل ارسال تلاش توسط دانشجو و قفل ارسال TIMEOUT زودهنگام.
 *  - نرمال‌سازی شمارهٔ توالی پاسخ (seq) برای حل تعارض در سطح DB.
 *  - بررسی جادویی (magic bytes) فایل‌های آپلود پاسخ تشریحی.
 *  - کلیدی‌شدن ریت‌لیمیت بر پایهٔ کاربر/تلاش (جلوگیری از قربانی‌شدن کلاس‌های پشت NAT).
 */

/** وضعیت‌هایی که دانشجو را «ثبت‌نام‌کرده در درس» می‌دانند (برخلاف DROPPED/WAITLISTED). */
export const EXAM_ENROLL_STATUSES = ['REGISTERED', 'FINALIZED', 'PENDING_COUNCIL'] as const;

/** دلیل‌هایی که دانشجو مجاز است در درخواست ارسال خودش بفرستد. */
export type StudentSubmitReason = 'MANUAL' | 'TIMEOUT';

export function normalizeStudentSubmitReason(input: unknown): StudentSubmitReason {
  return input === 'TIMEOUT' ? 'TIMEOUT' : 'MANUAL';
}

/**
 * ارسال TIMEOUT توسط خود دانشجو فقط وقتی مجاز است که deadline واقعی سرور گذشته باشد
 * (مهلت شبکه برای دریافت آخرین بسته است، نه دلیلی برای ارسال خودکارِ ۱ ساعت زودتر).
 */
export function isEarlyStudentTimeout(
  reason: string,
  actorStudentId: number | null,
  nowMs: number,
  expiresAtMs: number,
): boolean {
  return actorStudentId != null && reason === 'TIMEOUT' && nowMs < expiresAtMs;
}

/** نرمال‌سازی seq کلاینت: فقط عدد صحیح نامنفی معتبر پذیرفته می‌شود. */
export function normalizeAnswerSeq(seq: unknown): number | null {
  if (seq == null || seq === '') return null;
  const n = Number(seq);
  if (!Number.isInteger(n) || n < 0 || n > 2_147_483_647) return null;
  return n;
}

/**
 * بررسی جادویی فایل بر اساس فرمت واقعی محتوا (نه فقط MIME ادعایی کلاینت).
 * از اجرای فایل مخرب با نام .jpg/.pdf جلوگیری می‌کند.
 */
export function matchesUploadMagic(buf: Buffer, ext: string): boolean {
  if (!buf || buf.length < 4) return false;
  switch (ext.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'png':
      return buf.length >= 8
        && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
        && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
    case 'webp':
      return buf.length >= 12
        && buf.toString('ascii', 0, 4) === 'RIFF'
        && buf.toString('ascii', 8, 12) === 'WEBP';
    case 'pdf':
      return buf.toString('ascii', 0, 5) === '%PDF-';
    case 'doc':
      // OLE2 Compound Document
      return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from('D0CF11E0A1B11AE1', 'hex'));
    case 'docx':
      // ZIP archive (OOXML)
      return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && buf[3] === 0x04;
    default:
      return false;
  }
}

/** حد مجاز حجم بدنهٔ HTTP (به بایت) — سقف multipart = سقف فایل + ۵۱۲KB حاشیه. */
export function maxMultipartBodyBytes(maxFileBytes: number): number {
  return maxFileBytes + 512 * 1024;
}

/**
 * تصفیهٔ کلیدهای فایل قدیمیِ متصل به یک سؤال برای پاک‌سازی اشیا یتیم.
 * فقط کلیدهای زیر همان پوشهٔ تلاش/سؤال و بدون «..» پذیرفته می‌شوند.
 */
export function orphanAnswerKeysToRemove(
  answerJson: unknown,
  attemptId: number,
  attemptQuestionId: number,
  newKey: string,
): string[] {
  const prefix = `exam-answers/${attemptId}/${attemptQuestionId}/`;
  const out = new Set<string>();
  const addKey = (k: unknown) => {
    if (typeof k !== 'string' || !k.startsWith(prefix) || k.includes('..')) return;
    if (k === newKey) return;
    out.add(k);
  };
  if (answerJson && typeof answerJson === 'object') {
    const a = answerJson as { fileId?: unknown; files?: unknown };
    addKey(a.fileId);
    if (Array.isArray(a.files)) {
      for (const f of a.files) {
        if (f && typeof f === 'object') addKey((f as { id?: unknown }).id);
      }
    }
  }
  return [...out].slice(0, 10);
}

/**
 * سیاست «بانک مشترک در درس چنداستاده» — تصمیم خالص و قابل تست.
 *
 * منبع استخر تصادفی هر آزمون بانکِ مالکِ آزمون است:
 *   ۱) سازندهٔ آزمون اگر استادِ یکی از ارائه‌های همان آزمون باشد (اصلی یا مشترک)؛
 *   ۲) در غیر این صورت استاد اصلی ارائهٔ آزمون.
 * این مقدار قطعی است (مستقل از این که چه کسی انتشار می‌دهد) تا استخر آزمون بین
 * دو استاد همکار جابه‌جا نشود. بانک سؤال هر استاد همچنان خصوصی است.
 */
export function pickExamBankOwnerStaffId(input: {
  creatorStaffId: number | null;
  creatorIsExamProfessor: boolean;
  primaryProfessorId: number | null;
}): number | null {
  if (input.creatorStaffId != null && input.creatorIsExamProfessor) return input.creatorStaffId;
  return input.primaryProfessorId ?? null;
}
