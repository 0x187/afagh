/**
 * گزارش پایش آزمون آنلاین — خالص و قابل تست (بدون DB / بدون server-only).
 *
 * چرا جدا: صفحهٔ «گزارش پایش» ادمین و API همان گزارش باید دقیقاً یک محاسبه
 * داشته باشند؛ این ماژول منبع حقیقتِ محاسبه‌هاست:
 *   • آمار حضور/غیاب و فهرست غایبین (بر اساس رستر ثبت‌نامی‌های متصل به آزمون)
 *   • بدون بارگذاری سؤال / بدون پاسخ
 *   • مغایرت سؤال/نمره (جمع نمرهٔ سؤال‌ها با نمرهٔ تلاش، مجموع بارم با حداکثر نمره، …)
 *   • وضعیت قفل (lockdownLevelAtStart در برابر سیاست آزمون) و پایان (مهلت/وضعیت آزمون)
 *
 * 🔒 مرز دانشگاه: `scopeStudentsForExamUniversity` هر دانشجوی متعلق به دانشگاهِ
 * دیگر را حذف می‌کند (همان سیاست `universityMismatch`: فقط تعارضِ قطعی رد
 * می‌شود و دادهٔ قدیمیِ NULL مبهم باقی می‌ماند). این ماژول هیچ نوشتنی ندارد.
 */
import { universityMismatch } from '@/lib/online-exam-scope';

const TOL = 0.01;
const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// ─────────────────────────── برچسب‌ها و وضعیت‌ها ───────────────────────────

export const MONITOR_STATUS_LABELS: Record<string, string> = {
  NOT_STARTED: 'شروع نکرده',
  IN_PROGRESS: 'در حال اجرا',
  SUBMITTED: 'ارسال‌شده',
  GRADING: 'در حال تصحیح',
  GRADED: 'تصحیح‌شده',
  PUBLISHED: 'منتشرشده',
  VOIDED: 'ابطال‌شده',
  CREATED: 'ایجادشده',
};

export const EXAM_FINISHED_STATUSES: readonly string[] = ['CLOSED', 'ARCHIVED'];
export const ATTEMPT_FINISHED_STATUSES: readonly string[] = ['SUBMITTED', 'GRADING', 'GRADED', 'PUBLISHED'];
export const ATTEMPT_GRADED_STATUSES: readonly string[] = ['GRADED', 'PUBLISHED'];

export function isExamFinishedStatus(status: string): boolean {
  return EXAM_FINISHED_STATUSES.includes(status);
}

export function isAttemptFinishedStatus(status: string): boolean {
  return ATTEMPT_FINISHED_STATUSES.includes(status);
}

export function isAttemptGradedStatus(status: string): boolean {
  return ATTEMPT_GRADED_STATUSES.includes(status);
}

/** رتبهٔ قفل نظارتی — NONE < BASIC < STRICT؛ مقدار ناشناخته پایین‌ترین رتبه. */
const LOCKDOWN_RANK: Record<string, number> = { NONE: 0, BASIC: 1, STRICT: 2 };
export function lockdownRank(level: string | null | undefined): number {
  const key = String(level ?? 'NONE').toUpperCase();
  return LOCKDOWN_RANK[key] ?? 0;
}

// ─────────────────────────── کدهای مغایرت ───────────────────────────

export type MonitorIssueSeverity = 'HIGH' | 'MEDIUM' | 'LOW';

export type MonitorIssueCode =
  | 'NO_QUESTIONS_LOADED'
  | 'NO_ANSWERS'
  | 'SCORE_WITHOUT_QUESTIONS'
  | 'SCORE_SUM_MISMATCH'
  | 'MAX_SCORE_MISMATCH'
  | 'SCORE_OUT_OF_RANGE'
  | 'ANSWER_COUNT_MISMATCH'
  | 'GRADED_WITHOUT_SCORE'
  | 'OVERDUE_IN_PROGRESS'
  | 'OPEN_ATTEMPT_ON_CLOSED_EXAM'
  | 'MISSING_SUBMITTED_AT'
  | 'LOCK_MISMATCH';

export const MONITOR_ISSUE_CODES: readonly MonitorIssueCode[] = [
  'NO_QUESTIONS_LOADED',
  'NO_ANSWERS',
  'SCORE_WITHOUT_QUESTIONS',
  'SCORE_SUM_MISMATCH',
  'MAX_SCORE_MISMATCH',
  'SCORE_OUT_OF_RANGE',
  'ANSWER_COUNT_MISMATCH',
  'GRADED_WITHOUT_SCORE',
  'LOCK_MISMATCH',
  'OVERDUE_IN_PROGRESS',
  'OPEN_ATTEMPT_ON_CLOSED_EXAM',
  'MISSING_SUBMITTED_AT',
];

export const MONITOR_ISSUE_LABELS: Record<MonitorIssueCode, string> = {
  NO_QUESTIONS_LOADED: 'بدون بارگذاری سؤال',
  NO_ANSWERS: 'بدون پاسخ (تلاش پایان‌یافته)',
  SCORE_WITHOUT_QUESTIONS: 'نمره بدون سؤال',
  SCORE_SUM_MISMATCH: 'مغایرت جمع نمرهٔ سؤال‌ها با نمرهٔ تلاش',
  MAX_SCORE_MISMATCH: 'مغایرت مجموع بارم سؤال‌ها با حداکثر نمره',
  SCORE_OUT_OF_RANGE: 'نمره خارج از بازهٔ مجاز',
  ANSWER_COUNT_MISMATCH: 'تعداد پاسخ بیشتر از تعداد سؤال',
  GRADED_WITHOUT_SCORE: 'تلاش تصحیح‌شده بدون نمره',
  OVERDUE_IN_PROGRESS: 'تلاش در جریان با مهلت گذشته',
  OPEN_ATTEMPT_ON_CLOSED_EXAM: 'تلاش باز روی آزمون بسته‌شده',
  MISSING_SUBMITTED_AT: 'تلاش پایان‌یافته بدون زمان ارسال',
  LOCK_MISMATCH: 'قفل نظارتی کمتر از سیاست آزمون',
};

export const MONITOR_ISSUE_SEVERITY: Record<MonitorIssueCode, MonitorIssueSeverity> = {
  NO_QUESTIONS_LOADED: 'HIGH',
  NO_ANSWERS: 'MEDIUM',
  SCORE_WITHOUT_QUESTIONS: 'HIGH',
  SCORE_SUM_MISMATCH: 'HIGH',
  MAX_SCORE_MISMATCH: 'MEDIUM',
  SCORE_OUT_OF_RANGE: 'HIGH',
  ANSWER_COUNT_MISMATCH: 'HIGH',
  GRADED_WITHOUT_SCORE: 'MEDIUM',
  OVERDUE_IN_PROGRESS: 'MEDIUM',
  OPEN_ATTEMPT_ON_CLOSED_EXAM: 'HIGH',
  MISSING_SUBMITTED_AT: 'LOW',
  LOCK_MISMATCH: 'MEDIUM',
};

const SEVERITY_RANK: Record<MonitorIssueSeverity, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export type MonitorExamIssueCode = 'EXAM_WITHOUT_QUESTIONS' | 'EXAM_ENDED_NOT_CLOSED';

export const MONITOR_EXAM_ISSUE_LABELS: Record<MonitorExamIssueCode, string> = {
  EXAM_WITHOUT_QUESTIONS: 'آزمون هیچ سؤالی ندارد',
  EXAM_ENDED_NOT_CLOSED: 'زمان آزمون تمام شده ولی وضعیت هنوز بسته نشده است',
};

export type MonitorAbsentReason = 'NO_ATTEMPT' | 'VOIDED';

export const MONITOR_ABSENT_REASON_LABELS: Record<MonitorAbsentReason, string> = {
  NO_ATTEMPT: 'هیچ تلاشی شروع نکرده',
  VOIDED: 'تنها تلاش او ابطال شده است',
};

// ─────────────────────────── ورودی‌های خالص ───────────────────────────

export interface MonitorReportAttemptInput {
  id: number;
  attemptNo: number;
  status: string;
  lockdownLevel: string;
  startedAt: string | null;
  expiresAt: string | null;
  submittedAt: string | null;
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  passed: boolean | null;
  voidReason?: string | null;
  questionCount: number;
  answeredCount: number;
  /** مجموع بارم سؤال‌های همین تلاش */
  questionMaxSum: number;
  /** مجموع نمرهٔ نهاییِ سؤال‌ها (finalScore؛ nullها صفر حساب شده‌اند) */
  questionFinalSum: number;
}

export interface MonitorReportStudentInput {
  studentId: number;
  studentCode: string;
  studentName: string;
  universityId: number | null;
  /** آخرین تلاش دانشجو (بیشترین attemptNo) — بدون تلاش ⇒ null */
  attempt: MonitorReportAttemptInput | null;
}

export interface MonitorReportExamInput {
  id: number;
  title: string;
  status: string;
  examType?: string | null;
  lockdownLevel: string;
  graceSeconds?: number | null;
  termId?: number | null;
  termTitle?: string | null;
  courseId?: number | null;
  courseTitle?: string | null;
  courseCode?: string | null;
  groupNumber?: number | null;
  professorName?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  /** تعداد سؤال‌های تعریف‌شدهٔ آزمون (online_exam_questions) */
  questionCount?: number | null;
  /** تعداد قواعد استخر تصادفی (آزمون استخری می‌تواند سؤال ثابت نداشته باشد) */
  poolRuleCount?: number | null;
  universityId?: number | null;
}

export interface MonitorReportInput {
  exam: MonitorReportExamInput;
  students: readonly MonitorReportStudentInput[];
  /** دانشگاه مؤثر آزمون (exam.universityId یا ارائه) — پیش‌فرض: exam.universityId */
  scopeUniversityId?: number | null;
  /** ساعت مرجع — در تست تزریق می‌شود تا نتیجه قطعی باشد */
  now?: string | number | Date;
}

// ─────────────────────────── خروجی‌ها ───────────────────────────

export interface MonitorIssue {
  code: MonitorIssueCode;
  severity: MonitorIssueSeverity;
  detail?: string;
}

export interface MonitorExamIssue {
  code: MonitorExamIssueCode;
  severity: MonitorIssueSeverity;
  detail?: string;
}

export interface MonitorReportRow {
  studentId: number;
  studentCode: string;
  studentName: string;
  attemptId: number | null;
  attemptNo: number | null;
  status: string;
  statusLabel: string;
  /** تلاش غیرابطال دارد ⇒ در آمار «حاضر» شمرده می‌شود */
  present: boolean;
  absentReason: MonitorAbsentReason | null;
  lockdownLevel: string;
  examLockdownLevel: string;
  lockMismatch: boolean;
  overdue: boolean;
  startedAt: string | null;
  expiresAt: string | null;
  submittedAt: string | null;
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  passed: boolean | null;
  questionCount: number;
  answeredCount: number;
  voidReason: string | null;
  issues: MonitorIssue[];
}

export interface MonitorAbsentee {
  studentId: number;
  studentCode: string;
  studentName: string;
  reason: MonitorAbsentReason;
  voidReason: string | null;
}

export interface MonitorReportSummary {
  /** تعداد دانشجویان ثبت‌نامی در دامنهٔ آزمون/دانشگاه */
  enrolled: number;
  /** دارای تلاش غیرابطال */
  present: number;
  absent: number;
  notStarted: number;
  voided: number;
  inProgress: number;
  /** SUBMITTED + GRADING (در انتظار تصحیح دستی) */
  submitted: number;
  /** GRADED + PUBLISHED */
  graded: number;
  published: number;
  finished: number;
  /** نسبت حاضر به ثبت‌نامی — ۰..۱ یا null وقتی ثبت‌نامی صفر است */
  attendanceRate: number | null;
  noQuestionsLoaded: number;
  noAnswers: number;
  scoreMismatch: number;
  lockMismatch: number;
  overdueInProgress: number;
  studentsWithIssues: number;
}

export interface MonitorReportIssueCount {
  code: MonitorIssueCode;
  label: string;
  severity: MonitorIssueSeverity;
  count: number;
}

export interface MonitorReportExam extends MonitorReportExamInput {
  status: string;
  lockdownLevel: string;
  graceSeconds: number;
  questionCount: number;
  poolRuleCount: number;
  finished: boolean;
  windowEnded: boolean;
  termTitle: string;
  courseTitle: string;
  courseCode: string | null;
  termId: number | null;
  courseId: number | null;
  universityId: number | null;
}

export interface MonitorReport {
  generatedAt: string;
  exam: MonitorReportExam;
  scopeUniversityId: number | null;
  examIssues: MonitorExamIssue[];
  rows: MonitorReportRow[];
  absentees: MonitorAbsentee[];
  summary: MonitorReportSummary;
  issueCounts: MonitorReportIssueCount[];
  totalIssueCount: number;
}

// ─────────────────────────── توابع کمکی ───────────────────────────

function toMs(value: string | number | Date | null | undefined): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function numOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** شناسهٔ فیلتر مثبت از query string/عدد؛ هر چیز دیگر ⇒ null (یعنی «بدون فیلتر»). */
export function parsePositiveFilterId(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.trunc(n);
}

/**
 * 🔒 فیلتر دامنهٔ دانشگاه + یکتاسازی دانشجو.
 * فقط تعارضِ قطعی دانشگاه دانشجو با دانشگاه مؤثر آزمون حذف می‌شود؛ سیاست
 * NULL-tolerant همان `online-exam-scope.ts` است.
 */
export function scopeStudentsForExamUniversity<T extends { studentId: number; universityId: number | null }>(
  students: readonly T[],
  scopeUniversityId: number | null | undefined,
): T[] {
  const seen = new Set<number>();
  const out: T[] = [];
  for (const s of students) {
    if (universityMismatch(s.universityId, scopeUniversityId)) continue;
    if (seen.has(s.studentId)) continue;
    seen.add(s.studentId);
    out.push(s);
  }
  return out;
}

// ─────────────────────────── تحلیل مغایرت‌های یک تلاش ───────────────────────────

/**
 * مغایرت‌های یک تلاش را برمی‌گرداند (برای تلاش ابطال‌شده یا بدون تلاش خالی است).
 * خروجی پایدار و مرتب است: ابتدا مسائل سؤال/پاسخ، سپس نمره، قفل و پایان.
 */
export function analyzeAttemptIssues(
  attempt: MonitorReportAttemptInput,
  exam: Pick<MonitorReportExamInput, 'lockdownLevel' | 'graceSeconds' | 'status'>,
  nowMs: number,
): MonitorIssue[] {
  const status = String(attempt.status ?? '').toUpperCase();
  if (status === 'VOIDED') return [];

  const issues: MonitorIssue[] = [];
  const total = Math.max(0, Number(attempt.questionCount) || 0);
  const answered = Math.max(0, Number(attempt.answeredCount) || 0);
  const finished = isAttemptFinishedStatus(status);
  const graded = isAttemptGradedStatus(status);
  const score = numOrNull(attempt.score);
  const maxScore = numOrNull(attempt.maxScore);
  const pct = numOrNull(attempt.percentage);

  // ── بدون بارگذاری سؤال / بدون پاسخ / شمارش پاسخ ──
  if (total === 0) {
    issues.push({ code: 'NO_QUESTIONS_LOADED', severity: MONITOR_ISSUE_SEVERITY.NO_QUESTIONS_LOADED });
  } else {
    if (answered > total) {
      issues.push({
        code: 'ANSWER_COUNT_MISMATCH',
        severity: MONITOR_ISSUE_SEVERITY.ANSWER_COUNT_MISMATCH,
        detail: `${answered} پاسخ برای ${total} سؤال`,
      });
    }
    if (finished && answered === 0) {
      issues.push({ code: 'NO_ANSWERS', severity: MONITOR_ISSUE_SEVERITY.NO_ANSWERS });
    }
  }

  // ── مغایرت سؤال/نمره ──
  if (graded && score == null) {
    issues.push({ code: 'GRADED_WITHOUT_SCORE', severity: MONITOR_ISSUE_SEVERITY.GRADED_WITHOUT_SCORE });
  }
  if (score != null && total === 0) {
    issues.push({
      code: 'SCORE_WITHOUT_QUESTIONS',
      severity: MONITOR_ISSUE_SEVERITY.SCORE_WITHOUT_QUESTIONS,
      detail: `نمرهٔ ${round2(score)} بدون هیچ سؤالی`,
    });
  }
  const outOfRange = score != null && (score < -TOL || (maxScore != null && score > maxScore + TOL));
  const pctOutOfRange = pct != null && (pct < -TOL || pct > 100 + TOL);
  if (outOfRange || pctOutOfRange) {
    issues.push({
      code: 'SCORE_OUT_OF_RANGE',
      severity: MONITOR_ISSUE_SEVERITY.SCORE_OUT_OF_RANGE,
      detail: outOfRange
        ? `نمرهٔ ${round2(score as number)}${maxScore != null ? ` در برابر حداکثر ${round2(maxScore)}` : ''}`
        : `درصد ${round2(pct as number)}`,
    });
  }
  if (score != null && total > 0) {
    const finalSum = Number(attempt.questionFinalSum) || 0;
    if (Math.abs(finalSum - score) > TOL) {
      issues.push({
        code: 'SCORE_SUM_MISMATCH',
        severity: MONITOR_ISSUE_SEVERITY.SCORE_SUM_MISMATCH,
        detail: `جمع نمرهٔ سؤال‌ها ${round2(finalSum)} در برابر نمرهٔ تلاش ${round2(score)}`,
      });
    }
  }
  if (maxScore != null && total > 0) {
    const maxSum = Number(attempt.questionMaxSum) || 0;
    if (Math.abs(maxSum - maxScore) > TOL) {
      issues.push({
        code: 'MAX_SCORE_MISMATCH',
        severity: MONITOR_ISSUE_SEVERITY.MAX_SCORE_MISMATCH,
        detail: `جمع بارم سؤال‌ها ${round2(maxSum)} در برابر حداکثر نمرهٔ تلاش ${round2(maxScore)}`,
      });
    }
  }

  // ── قفل نظارتی: قفلِ لحظهٔ شروع نباید از سیاست فعلی آزمون کمتر باشد ──
  if (lockdownRank(attempt.lockdownLevel) < lockdownRank(exam.lockdownLevel)) {
    issues.push({
      code: 'LOCK_MISMATCH',
      severity: MONITOR_ISSUE_SEVERITY.LOCK_MISMATCH,
      detail: `قفل تلاش ${String(attempt.lockdownLevel || 'NONE')} کمتر از سیاست آزمون ${String(exam.lockdownLevel || 'NONE')}`,
    });
  }

  // ── وضعیت پایان ──
  if (status === 'IN_PROGRESS') {
    const expiry = toMs(attempt.expiresAt);
    if (expiry != null) {
      const graceMs = Math.max(0, Number(exam.graceSeconds) || 0) * 1000;
      if (nowMs > expiry + graceMs) {
        issues.push({ code: 'OVERDUE_IN_PROGRESS', severity: MONITOR_ISSUE_SEVERITY.OVERDUE_IN_PROGRESS });
      }
    }
    if (isExamFinishedStatus(String(exam.status ?? '').toUpperCase())) {
      issues.push({ code: 'OPEN_ATTEMPT_ON_CLOSED_EXAM', severity: MONITOR_ISSUE_SEVERITY.OPEN_ATTEMPT_ON_CLOSED_EXAM });
    }
  }
  if (finished && attempt.submittedAt == null) {
    issues.push({ code: 'MISSING_SUBMITTED_AT', severity: MONITOR_ISSUE_SEVERITY.MISSING_SUBMITTED_AT });
  }

  return issues;
}

// ─────────────────────────── ساخت ردیف/گزارش ───────────────────────────

const SCORE_ISSUE_CODES: ReadonlySet<MonitorIssueCode> = new Set<MonitorIssueCode>([
  'SCORE_WITHOUT_QUESTIONS',
  'SCORE_SUM_MISMATCH',
  'MAX_SCORE_MISMATCH',
  'SCORE_OUT_OF_RANGE',
  'GRADED_WITHOUT_SCORE',
  'ANSWER_COUNT_MISMATCH',
]);

function buildRow(student: MonitorReportStudentInput, exam: MonitorReportExam, nowMs: number): MonitorReportRow {
  const a = student.attempt;
  const base = {
    studentId: student.studentId,
    studentCode: String(student.studentCode ?? ''),
    studentName: String(student.studentName ?? ''),
    examLockdownLevel: exam.lockdownLevel,
  };

  if (!a) {
    return {
      ...base,
      attemptId: null,
      attemptNo: null,
      status: 'NOT_STARTED',
      statusLabel: MONITOR_STATUS_LABELS.NOT_STARTED ?? 'NOT_STARTED',
      present: false,
      absentReason: 'NO_ATTEMPT',
      lockdownLevel: 'NONE',
      lockMismatch: false,
      overdue: false,
      startedAt: null,
      expiresAt: null,
      submittedAt: null,
      score: null,
      maxScore: null,
      percentage: null,
      passed: null,
      questionCount: 0,
      answeredCount: 0,
      voidReason: null,
      issues: [],
    };
  }

  const status = String(a.status ?? 'IN_PROGRESS').toUpperCase();
  const present = status !== 'VOIDED';
  const issues = analyzeAttemptIssues({ ...a, status }, exam, nowMs);
  return {
    ...base,
    attemptId: a.id,
    attemptNo: a.attemptNo,
    status,
    statusLabel: MONITOR_STATUS_LABELS[status] ?? status,
    present,
    absentReason: present ? null : 'VOIDED',
    lockdownLevel: String(a.lockdownLevel ?? 'NONE').toUpperCase(),
    lockMismatch: issues.some(i => i.code === 'LOCK_MISMATCH'),
    overdue: issues.some(i => i.code === 'OVERDUE_IN_PROGRESS'),
    startedAt: a.startedAt ?? null,
    expiresAt: a.expiresAt ?? null,
    submittedAt: a.submittedAt ?? null,
    score: numOrNull(a.score),
    maxScore: numOrNull(a.maxScore),
    percentage: numOrNull(a.percentage),
    passed: a.passed ?? null,
    questionCount: Math.max(0, Number(a.questionCount) || 0),
    answeredCount: Math.max(0, Number(a.answeredCount) || 0),
    voidReason: a.voidReason ?? null,
    issues,
  };
}

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * گزارش کامل پایش یک آزمون را از دادهٔ خام (رستر + آخرین تلاش هر دانشجو)
 * می‌سازد. کاملاً خالص و قطعی (با تزریق `now`).
 */
export function buildMonitorReport(input: MonitorReportInput): MonitorReport {
  const nowMs = toMs(input.now) ?? Date.now();
  const examIn = input.exam;
  const scopeUniversityId = input.scopeUniversityId !== undefined
    ? input.scopeUniversityId
    : (examIn.universityId ?? null);
  const examStatus = String(examIn.status ?? '').toUpperCase();
  const lockdownLevel = String(examIn.lockdownLevel ?? 'NONE').toUpperCase();
  const graceSeconds = Math.max(0, Number(examIn.graceSeconds) || 0);
  const questionCount = Math.max(0, Number(examIn.questionCount) || 0);
  const poolRuleCount = Math.max(0, Number(examIn.poolRuleCount) || 0);
  const endMs = toMs(examIn.endAt);
  const windowEnded = endMs != null && nowMs > endMs;

  const exam: MonitorReportExam = {
    ...examIn,
    status: examStatus,
    lockdownLevel,
    graceSeconds,
    questionCount,
    poolRuleCount,
    finished: isExamFinishedStatus(examStatus),
    windowEnded,
    termTitle: examIn.termTitle ?? '—',
    courseTitle: examIn.courseTitle ?? '—',
    courseCode: examIn.courseCode ?? null,
    termId: examIn.termId ?? null,
    courseId: examIn.courseId ?? null,
    universityId: examIn.universityId ?? null,
  };

  // ── مغایرت‌های سطح آزمون ──
  const examIssues: MonitorExamIssue[] = [];
  if (questionCount === 0 && poolRuleCount === 0) {
    examIssues.push({ code: 'EXAM_WITHOUT_QUESTIONS', severity: 'HIGH' });
  }
  if (windowEnded && (examStatus === 'PUBLISHED' || examStatus === 'RUNNING')) {
    examIssues.push({ code: 'EXAM_ENDED_NOT_CLOSED', severity: 'MEDIUM' });
  }

  // ── ردیف‌ها در دامنهٔ دانشگاه آزمون ──
  const scoped = scopeStudentsForExamUniversity(input.students, scopeUniversityId);
  const rows = scoped.map(s => buildRow(s, exam, nowMs));
  rows.sort((a, b) =>
    cmpStr(a.studentCode, b.studentCode) || cmpStr(a.studentName, b.studentName) || a.studentId - b.studentId);

  // ── آمار حضور/غیاب ──
  const isPresent = (r: MonitorReportRow) => r.present;
  const enrolled = rows.length;
  const present = rows.filter(isPresent).length;
  const absent = enrolled - present;
  const inProgress = rows.filter(r => r.present && (r.status === 'IN_PROGRESS' || r.status === 'CREATED')).length;
  const submitted = rows.filter(r => r.present && (r.status === 'SUBMITTED' || r.status === 'GRADING')).length;
  const graded = rows.filter(r => r.present && isAttemptGradedStatus(r.status)).length;
  const published = rows.filter(r => r.present && r.status === 'PUBLISHED').length;
  const finished = rows.filter(r => r.present && isAttemptFinishedStatus(r.status)).length;
  const voided = rows.filter(r => r.status === 'VOIDED').length;
  const notStarted = rows.filter(r => r.status === 'NOT_STARTED').length;

  const hasIssue = (r: MonitorReportRow, pred: (code: MonitorIssueCode) => boolean) =>
    r.issues.some(i => pred(i.code));

  const noQuestionsLoaded = rows.filter(r => hasIssue(r, c => c === 'NO_QUESTIONS_LOADED')).length;
  const noAnswers = rows.filter(r => hasIssue(r, c => c === 'NO_ANSWERS')).length;
  const scoreMismatch = rows.filter(r => hasIssue(r, c => SCORE_ISSUE_CODES.has(c))).length;
  const lockMismatch = rows.filter(r => r.lockMismatch).length;
  const overdueInProgress = rows.filter(r => r.overdue).length;
  const studentsWithIssues = rows.filter(r => r.issues.length > 0).length;

  const summary: MonitorReportSummary = {
    enrolled,
    present,
    absent,
    notStarted,
    voided,
    inProgress,
    submitted,
    graded,
    published,
    finished,
    attendanceRate: enrolled > 0 ? round3(present / enrolled) : null,
    noQuestionsLoaded,
    noAnswers,
    scoreMismatch,
    lockMismatch,
    overdueInProgress,
    studentsWithIssues,
  };

  // ── غایبین ──
  const absentees: MonitorAbsentee[] = rows
    .filter(r => !r.present)
    .map(r => ({
      studentId: r.studentId,
      studentCode: r.studentCode,
      studentName: r.studentName,
      reason: r.absentReason ?? 'NO_ATTEMPT',
      voidReason: r.voidReason,
    }));

  // ── شمارش مغایرت‌ها ──
  const counts = new Map<MonitorIssueCode, number>();
  let totalIssueCount = 0;
  for (const r of rows) {
    for (const i of r.issues) {
      counts.set(i.code, (counts.get(i.code) ?? 0) + 1);
      totalIssueCount++;
    }
  }
  const issueCounts: MonitorReportIssueCount[] = MONITOR_ISSUE_CODES
    .filter(code => (counts.get(code) ?? 0) > 0)
    .map(code => ({
      code,
      label: MONITOR_ISSUE_LABELS[code],
      severity: MONITOR_ISSUE_SEVERITY[code],
      count: counts.get(code) ?? 0,
    }))
    .sort((a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
      || b.count - a.count
      || MONITOR_ISSUE_CODES.indexOf(a.code) - MONITOR_ISSUE_CODES.indexOf(b.code));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    exam,
    scopeUniversityId,
    examIssues,
    rows,
    absentees,
    summary,
    issueCounts,
    totalIssueCount,
  };
}

// ─────────────────────────── فهرست آزمون‌ها و فیلترها ───────────────────────────

export interface MonitorExamFilter {
  termId?: number | null;
  courseId?: number | null;
  professorId?: number | null;
}

export interface MonitorExamListRow {
  id: number;
  title: string;
  status: string;
  examType: string;
  termId: number;
  termTitle: string;
  courseId: number;
  courseCode: string | null;
  courseTitle: string;
  groupNumber: number;
  universityId: number | null;
  professorId: number | null;
  professorIds: number[];
  professorNames: string[];
  professorName: string | null;
  startAt: string | null;
  endAt: string | null;
  questionCount: number;
  enrolled: number;
  attempts: number;
  inProgress: number;
}

/**
 * فیلتر ترم/درس/استاد روی فهرست آزمون‌های هم‌دامنه.
 * شناسهٔ نامعتبر/خالی ⇒ آن فیلتر اعمال نمی‌شود. استاد شامل استاد اصلی و
 * اساتید مشترکِ همهٔ ارائه‌های متصل به آزمون است.
 */
export function filterMonitorExamRows(
  rows: readonly MonitorExamListRow[],
  filter: MonitorExamFilter | null | undefined,
): MonitorExamListRow[] {
  const termId = parsePositiveFilterId(filter?.termId);
  const courseId = parsePositiveFilterId(filter?.courseId);
  const professorId = parsePositiveFilterId(filter?.professorId);
  return rows.filter(r => {
    if (termId != null && r.termId !== termId) return false;
    if (courseId != null && r.courseId !== courseId) return false;
    if (professorId != null) {
      const match = r.professorId === professorId
        || (Array.isArray(r.professorIds) && r.professorIds.includes(professorId));
      if (!match) return false;
    }
    return true;
  });
}
