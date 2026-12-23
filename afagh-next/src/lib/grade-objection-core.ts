/**
 * هستهٔ خالص (بدون DB / server-only) برای کارتابل اعتراض و بازبینی نمره.
 *
 * این فایل قواعد اعتبارسنجی، مجوزدهی، دامنهٔ دانشگاهی و ساخت جزئیات audit
 * (بدون هیچ دادهٔ شناسایی‌کنندهٔ شخصی) را نگه می‌دارد تا در سرور و تست‌های
 * سادهٔ tsx قابل استفاده باشد.
 */

export const OBJECTION_PRIVILEGED_ROLES = ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'] as const;

/** وضعیت‌هایی که پرونده هنوز باز/در جریان است */
export const OPEN_REVIEW_STATUSES = [
  'OBJECTION_PENDING',
  'PENDING_HEAD',
  'ASSIGNED',
  'COUNCIL',
] as const;

/** وضعیت‌های پایانی که دانشجو می‌تواند نتیجه/دلیل آن را ببیند */
export const CLOSED_REVIEW_STATUSES = [
  'OBJECTION_ANSWERED',
  'REJECTED',
  'NO_CHANGE',
  'RESOLVED',
] as const;

export const REVIEW_STATUS_LABELS_FA: Record<string, string> = {
  OBJECTION_PENDING: 'اعتراض — در انتظار پاسخ استاد',
  OBJECTION_ANSWERED: 'اعتراض — پاسخ داده شد',
  PENDING_HEAD: 'در انتظار بررسی مدیرگروه',
  ASSIGNED: 'مصحح دوم تعیین شد — در حال بازبینی',
  REJECTED: 'ردشده توسط مدیرگروه',
  NO_CHANGE: 'بازبینی شد — بدون تغییر نمره',
  COUNCIL: 'ارجاع به شورای آموزشی',
  RESOLVED: 'مختومه (حکم شورا اعمال شد)',
};

export type CoreResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateObjectionReason(reason: unknown): CoreResult<string> {
  const text = normalizeText(reason);
  if (text.length < 10) return { ok: false, error: 'توضیح اعتراض باید حداقل ۱۰ نویسه باشد.' };
  if (text.length > 4000) return { ok: false, error: 'توضیح اعتراض بیش از حد طولانی است.' };
  return { ok: true, value: text };
}

export function validateProfessorReply(reply: unknown): CoreResult<string> {
  const text = normalizeText(reply);
  if (text.length < 5) return { ok: false, error: 'پاسخ استاد باید حداقل ۵ نویسه باشد.' };
  if (text.length > 4000) return { ok: false, error: 'پاسخ استاد بیش از حد طولانی است.' };
  return { ok: true, value: text };
}

/** دلیل/یادداشت تصمیم (رد درخواست، حکم شورا، توضیح بازبینی، یادداشت کارشناس) */
export function validateDecisionNote(note: unknown, label = 'یادداشت بررسی'): CoreResult<string> {
  const text = normalizeText(note);
  if (text.length < 3) return { ok: false, error: `${label} الزامی است (حداقل ۳ نویسه).` };
  if (text.length > 2000) return { ok: false, error: `${label} بیش از حد طولانی است.` };
  return { ok: true, value: text };
}

export function validateProposedGrade(value: unknown, maxAllowed: number): CoreResult<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'نمرهٔ پیشنهادی نامعتبر است.' };
  }
  if (!Number.isFinite(maxAllowed) || maxAllowed <= 0) {
    return { ok: false, error: 'سقف نمرهٔ این پرونده نامعتبر است.' };
  }
  if (value < 0 || value > maxAllowed) {
    return { ok: false, error: `نمرهٔ پیشنهادی نامعتبر است (باید بین ۰ تا ${maxAllowed} باشد).` };
  }
  return { ok: true, value: value };
}

export function validateNewObjectionGrade(value: unknown, min = 0, max = 20): CoreResult<string> {
  if (value == null || value === '' || !Number.isFinite(Number(value))) {
    return { ok: false, error: 'برای پذیرش اعتراض، ثبت «نمرهٔ جدید» (۰ تا ۲۰) الزامی است.' };
  }
  const n = Number(value);
  if (n < min || n > max) return { ok: false, error: 'نمرهٔ جدید باید بین ۰ تا ۲۰ باشد.' };
  return { ok: true, value: String(Number(n.toFixed(2))) };
}

/* ─────────────────────────── مجوزدهی ─────────────────────────── */

/**
 * آیا تصحیحِ این تلاش کامل شده است؟
 * `submitCore` هنگام ارسال، نمرهٔ خودکار سؤال‌های عینی را حتی وقتی سؤال
 * تشریحی در انتظار تصحیح است (`SUBMITTED` / `GRADING`) در ستون score می‌نویسد.
 * بنابراین صرفِ «score ≠ null» به معنای تصحیح‌شده بودن نیست؛ تنها وضعیت‌های
 * `GRADED` و `PUBLISHED` تضمین می‌کنند که تمام سؤال‌ها نمرهٔ نهایی دارند
 * (saveManualGrade فقط وقتی pending=0 وضعیت را GRADED می‌کند).
 */
export const GRADED_ATTEMPT_STATUSES = ['GRADED', 'PUBLISHED'] as const;

export function isGradedAttempt(
  status: string | null | undefined,
  score: number | string | null | undefined,
): boolean {
  if (status !== 'GRADED' && status !== 'PUBLISHED') return false;
  if (score == null || score === '') return false;
  return Number.isFinite(Number(score));
}

export function hasPrivilegedObjectionRole(roles: readonly string[] | null | undefined): boolean {
  if (!roles?.length) return false;
  return roles.some(r => (OBJECTION_PRIVILEGED_ROLES as readonly string[]).includes(r));
}

export function isUniversityCompatible(
  actorUniversityId: number | null | undefined,
  requestUniversityId: number | null | undefined,
): boolean {
  // حساب پلتفرمی/بدون دانشگاه (null) یا رکورد قدیمی بدون دانشگاه را محدود نمی‌کنیم،
  // اما هر دو دانشگاهِ مشخص و متفاوت باید رد شوند.
  if (actorUniversityId == null || requestUniversityId == null) return true;
  return Number(actorUniversityId) === Number(requestUniversityId);
}

export function canAnswerObjectionRule(params: {
  kind: string;
  status: string;
  professorStaffId: number | null;
  actorStaffId: number | null;
}): { ok: boolean; error?: string } {
  if (params.actorStaffId == null) return { ok: false, error: 'پروندهٔ شما استاد نیست.' };
  if (params.kind !== 'OBJECTION') return { ok: false, error: 'اعتراض مربوط به شما پیدا نشد.' };
  if (params.professorStaffId == null || params.professorStaffId !== params.actorStaffId) {
    return { ok: false, error: 'اعتراض مربوط به شما پیدا نشد.' };
  }
  if (params.status !== 'OBJECTION_PENDING') return { ok: false, error: 'این اعتراض قبلاً پاسخ داده شده است.' };
  return { ok: true };
}

export function canManageReviewRule(params: {
  status: string;
  headStaffId: number | null;
  actorStaffId: number | null;
  privileged: boolean;
  actorUniversityId?: number | null;
  requestUniversityId?: number | null;
  allowedStatuses?: readonly string[];
}): { ok: boolean; error?: string; code?: 'FORBIDDEN' | 'UNIVERSITY' | 'STATUS' } {
  if (!isUniversityCompatible(params.actorUniversityId, params.requestUniversityId)) {
    return { ok: false, code: 'UNIVERSITY', error: 'این پرونده متعلق به دانشگاه دیگری است.' };
  }
  if (!params.privileged) {
    if (params.actorStaffId == null || params.headStaffId == null || params.actorStaffId !== params.headStaffId) {
      return { ok: false, code: 'FORBIDDEN', error: 'فقط مدیرگروه یا ادمین می‌تواند این درخواست را مدیریت کند.' };
    }
  }
  const allowed = params.allowedStatuses ?? ['PENDING_HEAD'];
  if (!allowed.includes(params.status)) {
    return { ok: false, code: 'STATUS', error: 'این درخواست در مرحلهٔ فعلی قابل مدیریت نیست.' };
  }
  return { ok: true };
}

export function canSubmitRegradeRule(params: {
  status: string;
  assignedStaffId: number | null;
  actorStaffId: number | null;
}): { ok: boolean; error?: string } {
  if (params.actorStaffId == null) return { ok: false, error: 'پروندهٔ شما استاد نیست.' };
  if (params.assignedStaffId == null || params.assignedStaffId !== params.actorStaffId) {
    return { ok: false, error: 'پروندهٔ بازبینیِ تخصیص‌یافته به شما پیدا نشد.' };
  }
  if (params.status !== 'ASSIGNED') return { ok: false, error: 'این پرونده در مرحلهٔ بازبینی مصحح دوم نیست.' };
  return { ok: true };
}

/* ─────────────────────────── پایش دانشجو ─────────────────────────── */

export function isOpenReviewStatus(status: string | null | undefined): boolean {
  return status != null && (OPEN_REVIEW_STATUSES as readonly string[]).includes(status);
}

export function reviewStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return REVIEW_STATUS_LABELS_FA[status] ?? status;
}

/** دانشجو فقط پرونده‌های خودش را می‌بیند */
export function canStudentViewRequest(requestStudentId: number, studentId: number | null | undefined): boolean {
  return studentId != null && Number(requestStudentId) === Number(studentId);
}

/* ─────────────────────────── audit بدون PII ─────────────────────────── */

export const OBJECTION_AUDIT_ACTIONS = {
  CREATE: 'GRADE_OBJECTION_CREATE',
  ANSWER: 'GRADE_OBJECTION_ANSWER',
  ASSIGN_GRADER: 'GRADE_OBJECTION_ASSIGN_GRADER',
  REJECT: 'GRADE_OBJECTION_REJECT',
  REGRADE: 'GRADE_OBJECTION_REGRADE',
  COUNCIL_DECISION: 'GRADE_OBJECTION_COUNCIL_DECISION',
  LEGACY_DECIDE: 'GRADE_OBJECTION_LEGACY_DECIDE',
  PROFESSOR_APPEAL_RESOLVE: 'GRADE_APPEAL_RESOLVE',
} as const;

export type ObjectionAuditAction = typeof OBJECTION_AUDIT_ACTIONS[keyof typeof OBJECTION_AUDIT_ACTIONS];

/**
 * فقط این کلیدها در details مجازند. نام دانشجو/کد دانشجویی/متن اعتراض/پاسخ/
 * یادداشت/ایمیل/تلفن هرگز وارد audit نمی‌شوند.
 */
const AUDIT_ALLOWED_KEYS = [
  'requestId',
  'universityId',
  'kind',
  'source',
  'status',
  'previousStatus',
  'oldTotal',
  'proposedTotal',
  'decision',
  'graderPayHours',
  'gradeChanged',
  'hasReply',
] as const;

export interface ObjectionAuditInput {
  requestId?: number | null;
  universityId?: number | null;
  kind?: string | null;
  source?: string | null;
  status?: string | null;
  previousStatus?: string | null;
  oldTotal?: number | string | null;
  proposedTotal?: number | string | null;
  decision?: string | null;
  graderPayHours?: number | string | null;
  gradeChanged?: boolean | null;
  hasReply?: boolean | null;
  [extra: string]: unknown;
}

function auditNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function buildObjectionAuditDetails(input: ObjectionAuditInput): string {
  const source: Record<string, unknown> = {
    requestId: auditNumber(input.requestId),
    universityId: auditNumber(input.universityId),
    kind: typeof input.kind === 'string' ? input.kind : null,
    source: typeof input.source === 'string' ? input.source : null,
    status: typeof input.status === 'string' ? input.status : null,
    previousStatus: typeof input.previousStatus === 'string' ? input.previousStatus : null,
    oldTotal: auditNumber(input.oldTotal),
    proposedTotal: auditNumber(input.proposedTotal),
    decision: typeof input.decision === 'string' ? input.decision : null,
    graderPayHours: auditNumber(input.graderPayHours),
    gradeChanged: typeof input.gradeChanged === 'boolean' ? input.gradeChanged : null,
    hasReply: typeof input.hasReply === 'boolean' ? input.hasReply : null,
  };
  const safe: Record<string, unknown> = {};
  for (const key of AUDIT_ALLOWED_KEYS) {
    if (source[key] !== null && source[key] !== undefined) safe[key] = source[key];
  }
  // توضیح: عمداً یک بازسازی allowlist انجام می‌شود تا هر فیلد اضافه (مثل
  // studentName / studentCode / reasonText / reply / note) حذف شود.
  return JSON.stringify(safe);
}

export function buildGradeObjectionAuditDetails(input: {
  objectionId?: number | null;
  universityId?: number | null;
  status?: string | null;
  previousStatus?: string | null;
  decision?: string | null;
  gradeChanged?: boolean | null;
  oldGrade?: number | string | null;
  newGrade?: number | string | null;
  [extra: string]: unknown;
}): string {
  const oldGrade = auditNumber(input.oldGrade);
  const newGrade = auditNumber(input.newGrade);
  const safe: Record<string, unknown> = {
    requestId: auditNumber(input.objectionId),
    universityId: auditNumber(input.universityId),
    kind: 'OBJECTION',
    source: 'LEGACY',
    status: typeof input.status === 'string' ? input.status : null,
    previousStatus: typeof input.previousStatus === 'string' ? input.previousStatus : null,
    decision: typeof input.decision === 'string' ? input.decision : null,
    oldTotal: oldGrade,
    proposedTotal: newGrade,
    gradeChanged: typeof input.gradeChanged === 'boolean' ? input.gradeChanged : null,
  };
  for (const key of Object.keys(safe)) {
    if (safe[key] === null || safe[key] === undefined) delete safe[key];
  }
  return JSON.stringify(safe);
}
