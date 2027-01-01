// ═══ Online exams API client (wave B port) ═══
import { apiDelete, apiGet, apiPatch, apiPost } from './api';

export type Exam = {
  id: number; universityId: number | null; termId: number; offeringId: number;
  title: string; description?: string | null; examType: string; deliveryMode: string;
  structureMode: string; gradingMode: string; questionBehaviour: string; gradingMethod: string;
  startAt: string | null; endAt: string | null; startAtText: string; endAtText: string;
  durationMinutes: number; graceSeconds: number; attemptsAllowed: number;
  passScore: number | null; decimalPlaces: number; shuffleQuestions: boolean;
  shuffleOptions: boolean; questionsPerPage: number; allowBackwardNav: boolean;
  allowReviewBeforeSubmit: boolean; requireProctor: boolean; lockdownLevel: string;
  webcamRequired: boolean; webcamIntervalSeconds: number; resultPolicy: string;
  reviewPolicy: string; reviewMatrix?: unknown; gradeComponent: string; gradeSyncMode: string;
  requireEduApproval: boolean; levelCuts?: unknown; status: string;
  publishedAt?: string | null; createdAt: string; updatedAt: string;
  courseTitle?: string; courseCode?: string; groupNumber?: number; termTitle?: string;
  questionCount?: number; attemptCount?: number; totalScore?: number;
};

export type OfferingOption = {
  id: number; title: string; code?: string; term?: string;
  groupNumber: number; mergeKey: string | null;
};

// کلید مشترک «ادغام واقعی»؟ (SOLO یعنی عمداً جدا شده → نشان نمی‌خواهد)
export function isMergedOfferingKey(mergeKey: string | null | undefined): boolean {
  const k = String(mergeKey ?? '').trim();
  return k !== '' && !k.startsWith('SOLO-');
}

export type ExamSection = {
  id: number; examId: number; title: string; order: number;
  timeLimitMinutes: number | null; instructions?: string | null;
};

export type ExamQuestionRow = {
  id: number; examId: number; sectionId: number | null; questionId: number | null;
  order: number; score: number; isMandatory: boolean; poolGroupId: string | null;
  stem: string; type: string; hasSnapshot: boolean;
};

export type PoolRule = {
  id: number; examId: number; sectionId: number | null; tagFilter: string | null;
  typeFilter: string | null; difficultyMin: number | null; difficultyMax: number | null;
  drawCount: number; scoreEach: number; drawMode: string; eligibleCount: number;
};

export type ExamDetail = {
  exam: Exam; sections: ExamSection[]; questions: ExamQuestionRow[];
  poolRules: PoolRule[]; linkedOfferings: OfferingOption[]; linkTargets: OfferingOption[];
  contentLocked: boolean; totalScore: number;
};

export type BankOptionView = { label: string; body: string; isCorrect: boolean; matchKey: string | null };

export type QuestionBank = {
  id: number; name: string; courseId: number | null;
  courseTitle: string | null; courseCode: string | null;
  description: string | null; isActive: number; questionCount: number;
};

export type BankQuestion = {
  id: number; universityId: number | null; courseId: number | null; courseTitle?: string;
  bankId: number | null; bankName?: string;
  type: string; stem: string; difficulty: number | null; topicTags: string | null;
  defaultScore: number; negativeScore: number; answerKey?: unknown;
  mediaJson?: { key: string; name?: string }[];
  explanation?: string | null; status: string; version: number; usageCount: number;
  options: BankOptionView[];
};

export type CourseOption = { id: number; code: string; title: string };

export type BankQuestionInput = {
  id?: number | null; courseId?: number | null; bankId?: number | null;
  type: string; stem: string;
  score: number; negativeScore: number; difficulty?: number | null;
  topicTags?: string | null; explanation?: string | null; status?: string;
  options: { body: string; isCorrect: boolean; matchKey?: string | null }[];
  answerKey?: {
    kind: string; correctLabels?: string[]; accepted?: (string | number)[];
    tolerance?: number; caseSensitive?: boolean;
    pairs?: Record<string, string>; order?: string[];
  } | null;
  mediaJson?: { key: string; name?: string }[];
};

export type ImportPreviewRow = {
  line: number; ok: boolean; errors?: string[];
  preview?: { type?: string | null; stem: string; options?: string[] };
  question?: { type: string; stem: string } | null;
};

export type ImportPreview = {
  sheet?: string; total?: number; rows: ImportPreviewRow[]; headerErrors?: string[];
};

export type GradingRow = {
  attemptId: number; attemptNo: number; status: string; submittedAt: string | null;
  score: number | null; maxScore: number | null; percentage: number | null;
  passed: boolean | null; level: { label: string; minPercent: number; percentage: number } | null;
  pendingManual: number; integrity: number; studentCode: string; studentName: string;
  objectionId: number | null; objectionStatus: string | null;
  objectionReason: string | null; objectionCreatedAt: string | null;
};

export type GradingObjectionView = {
  id: number; status: string; reasonText: string; createdAt: string;
  professorReply: string | null; professorReplyAt: string | null;
};

export type GradingQuestionView = {
  id: number; order: number; type: string; stem: string; score: number;
  autoScore: number | null; finalScore: number | null; gradingStatus: string;
  graderNote: string | null; studentText: string;
  files: { id: string; name?: string; url?: string }[];
  selected: string[]; correctLabels: string[]; explanation: string | null;
};

export type GradingAttemptView = {
  attemptId: number; attemptNo: number; status: string;
  studentCode: string; studentName: string; questions: GradingQuestionView[];
  objection: GradingObjectionView | null;
};

export type MonitorRow = {
  studentId: number; studentCode: string; studentName: string;
  attemptId: number | null; status: string; attemptNo: number;
  answered: number; total: number; integrity: number; hardEvents: number;
  sebMismatches: number; webcamShots: number; webcamConsent: boolean;
  extendedMinutes: number; extraTimePercent?: number; score: number | null; percentage: number | null;
  startedAt: string | null; expiresAt: string | null; lastHeartbeatAt: string | null;
  online: boolean; lastEventType: string | null; lastEventAt: string | null;
};

export type Incident = {
  id: number; attemptId: number; studentCode: string; studentName: string;
  type: string; description: string | null; status: string;
  resolution: string | null; createdAt: string; resolvedAt: string | null;
};

export type MonitorPayload = {
  exam: { id: number; title: string; status: string; lockdownLevel: string; webcamRequired: boolean; durationMinutes: number };
  rows: MonitorRow[]; incidents: Incident[];
  summary: { enrolled: number; notStarted: number; inProgress: number; submitted: number; voided: number; online: number };
  serverNow: string;
};

export type WebcamShot = {
  id: number; at: string; url?: string; mime: string; bytes: number;
  trigger: string; deletedAt: string | null;
};

export type ExamAnalysis = {
  summary: {
    attempts: number; graded: number; mean: number | null; median: number | null;
    min: number | null; max: number | null; stdDev: number | null;
    passed: number; failed: number; passRate: number | null;
  };
  distribution: { bucket: string; count: number }[];
  levelDistribution: { label: string; count: number }[];
  items: {
    questionId: number; stem: string; type: string; attempts: number;
    mean: number | null; fullCredit: number; zero: number;
    discrimination: number | null; topDistractor: string | null;
    optionCounts?: Record<string, number>;
  }[];
};

export type MonitorReportExam = {
  id: number; examId: number; title: string; course: string; status: string;
  examType: string; termId: number; termTitle: string;
  courseId: number; courseTitle: string; courseCode: string | null;
  groupNumber: number; universityId: number | null;
  professorId: number | null; professorIds: number[];
  professorNames: string[]; professorName: string | null;
  startAt: string | null; endAt: string | null;
  questionCount: number; enrolled: number; attempts: number;
  attempted: number; inProgress: number; absent: number; incidents: number;
};

export type MonitorReportFilters = {
  termId: number | null; courseId: number | null; professorId: number | null;
};

export type MonitorReportFilterOptions = {
  terms: { id: number; title: string }[];
  courses: { id: number; title: string; code: string | null }[];
  professors: { id: number; name: string }[];
};

export type MonitorReportList = {
  rows: MonitorReportExam[];
  filterOptions: MonitorReportFilterOptions;
  university: { id: number; title: string };
  filters: MonitorReportFilters;
};

export type MonitorIssue = { code: string; label: string; severity: string; detail?: string };

export type ExamReport = {
  exam: {
    id: number; title: string; course: string; status: string;
    startAt: string | null; endAt: string | null;
    examType?: string; lockdownLevel?: string; graceSeconds?: number;
    termId?: number; termTitle?: string; courseCode?: string | null;
    groupNumber?: number | null; professorName?: string | null;
    questionCount?: number; poolRuleCount?: number;
    finished?: boolean; windowEnded?: boolean; universityId?: number | null;
  };
  generatedAt?: string;
  summary: {
    enrolled: number; attempted: number; absent: number; submitted: number;
    voided: number; incidents: number; openIncidents: number; withIssues: number;
  };
  // Reference monitor-report aggregations (online-exam-monitor-report.ts).
  monitorSummary?: {
    enrolled: number; present: number; absent: number; notStarted: number;
    voided: number; inProgress: number; submitted: number; graded: number;
    published: number; finished: number; attendanceRate: number | null;
    noQuestionsLoaded: number; noAnswers: number; scoreMismatch: number;
    lockMismatch: number; overdueInProgress: number; studentsWithIssues: number;
  };
  issueCounts?: { code: string; label: string; severity: string; count: number }[];
  totalIssueCount?: number;
  examIssues?: MonitorIssue[];
  absentees?: {
    studentId: number; studentCode: string; studentName: string;
    reason: string; reasonLabel: string; voidReason: string | null;
  }[];
  rows: {
    studentId?: number;
    studentCode: string; studentName: string; attemptId: number | null; status: string;
    attemptNo?: number | null; present?: boolean; absentReason?: string | null;
    integrity: number; score: number | null; maxScore?: number | null;
    percentage: number | null; passed?: boolean | null;
    lockdownLevel?: string; lockMismatch?: boolean; overdue?: boolean;
    startedAt?: string | null; expiresAt?: string | null;
    submittedAt: string | null; submitReason: string | null; voidReason?: string | null;
    questionCount?: number; answeredCount?: number;
    issues: MonitorIssue[];
    monitorIssues?: MonitorIssue[];
  }[];
};

export type ReviewRow = {
  id: number; kind: string; status: string; statusLabel: string;
  attemptId: number | null; enrollmentId: number | null;
  studentCode: string; studentName: string; course: string;
  professorName: string; reason: string; createdAt: string;
};

export type ReviewCase = {
  row: ReviewRow; originalScore: number | null; proposedScore: number | null;
  finalScore: number | null; professorReply: string | null; professorReplyAt: string | null;
  assignedName?: string; headName?: string; regradeNote: string | null;
  councilNote: string | null; councilDecision: string | null; rejectNote: string | null;
  canAnswer: boolean; canAssign: boolean; canRegrade: boolean; canCouncil: boolean; canReject: boolean;
  questions: GradingQuestionView[];
};

export type WindowGrant = {
  id: number; studentId: number; studentCode: string; studentName: string;
  validUntil: string; note: string | null; createdAt: string;
};

export type StudentExamRow = {
  examId: number; title: string; examType: string; status: string; course: string;
  startAt: string | null; endAt: string | null; durationMinutes: number;
  attemptsAllowed: number; attemptsUsed: number; lockdownLevel: string;
  webcamRequired: boolean; activeAttemptId: number | null; lastAttemptId: number | null;
  lastScore: number | null; lastPercentage: number | null; gradesFinalized: boolean;
  appealStatus: string | null; appealKind: string | null; gradedAttemptId: number | null;
  resultVisible: boolean;
};

export type RunPolicy = {
  lockdownLevel: string; requireSeb: boolean; blockInput: boolean;
  fullscreenStrict: boolean; webcamRequired: boolean; webcamIntervalSeconds: number;
};

export type ExamCheckInfo = {
  exam: {
    id: number; title: string; examType: string; course: string;
    startAt: string | null; endAt: string | null; durationMinutes: number;
    attemptsAllowed: number; attemptsUsed: number; questionCount: number;
    totalScore: number; status: string;
  };
  policy: RunPolicy; activeAttemptId: number | null;
  canStart: boolean; blockReason?: string; serverNow: string;
};

export type StudentQuestion = {
  id: number; order: number; score: number; type: string; stem: string;
  stemFormat: string;
  options: { label: string; body: string; matchKey?: string | null }[];
  matchTargets?: { id: string; body: string }[];
  media?: { key: string; name?: string }[];
};

export type StudentAnswer = {
  kind: string; selected?: string[]; text?: string; value?: string;
  pairs?: Record<string, string>; order?: string[];
  fileId?: string; files?: { id: string; name?: string }[];
};

export type AttemptState = {
  attempt: {
    id: number; status: string; attemptNo: number; startedAt: string; expiresAt: string;
    submittedAt: string | null; score: number | null; maxScore: number | null;
    percentage: number | null; passed: boolean | null;
    level: { label: string; minPercent: number; percentage: number } | null;
  };
  exam: {
    id: number; title: string; examType: string; durationMinutes: number;
    graceSeconds: number; allowBackwardNav: boolean; allowReviewBeforeSubmit: boolean;
    resultPolicy: string; reviewPolicy: string; questionsPerPage: number;
  };
  lockdown: {
    policy: RunPolicy; webcamConsent: boolean; sebRequest: boolean;
    extendedMinutes: number; extraTimePercent?: number; integrity: number;
  };
  serverNow: string; remainingMs: number; graceEndsMs: number;
  questions: StudentQuestion[];
  answers: Record<string, StudentAnswer>;
  resultVisible: boolean;
};

export type SubmitResult = {
  status: string; resultVisible: boolean; score: number | null;
  maxScore: number | null; percentage: number | null; passed: boolean | null;
  level: { label: string; minPercent: number; percentage: number } | null; needsManual: boolean;
};

type Envelope<T> = { ok: boolean; data: T };
const unwrap = <T,>(p: Promise<Envelope<T>>): Promise<T> => p.then((r) => r.data);

// ── Admin ──
export const listExams = () =>
  unwrap(apiGet<Envelope<{ exams: Exam[]; offerings: OfferingOption[]; dashboardShow: boolean; privileged: boolean }>>('/admin/online-exams'));
export const createExam = (offeringId: number, title: string, examType: string) =>
  unwrap(apiPost<Envelope<{ id: number }>>('/admin/online-exams', { offeringId, title, examType }));
export const examDetail = (id: number) =>
  unwrap(apiGet<Envelope<ExamDetail>>(`/admin/online-exams/${id}`));
export const saveExamSettings = (id: number, body: Record<string, unknown>) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/online-exams/${id}/settings`, body));
export const saveSection = (examId: number, body: { id?: number | null; title: string; timeLimitMinutes?: number | null }) =>
  unwrap(apiPost<Envelope<{ id: number }>>(`/admin/online-exams/${examId}/sections`, body));
export const deleteSection = (id: number) =>
  unwrap(apiDelete<Envelope<{ deleted: boolean }>>(`/admin/online-exam-sections/${id}`));
export const addExamQuestions = (examId: number, questionIds: number[]) =>
  unwrap(apiPost<Envelope<{ added: number }>>(`/admin/online-exams/${examId}/questions`, { questionIds }));
export const createExamQuestion = (examId: number, body: BankQuestionInput) =>
  unwrap(apiPost<Envelope<{ id: number }>>(`/admin/online-exams/${examId}/questions/create`, body));
export const updateExamQuestion = (id: number, body: { score?: number; sectionId?: number | null; hasSection?: boolean; order?: number }) =>
  unwrap(apiPatch<Envelope<{ saved: boolean }>>(`/admin/online-exam-questions/${id}`, body));
export const removeExamQuestion = (id: number) =>
  unwrap(apiDelete<Envelope<{ deleted: boolean }>>(`/admin/online-exam-questions/${id}`));
export const savePoolRule = (examId: number, body: Record<string, unknown>) =>
  unwrap(apiPost<Envelope<{ id: number }>>(`/admin/online-exams/${examId}/pools`, body));
export const deletePoolRule = (id: number) =>
  unwrap(apiDelete<Envelope<{ deleted: boolean }>>(`/admin/online-exam-pools/${id}`));
export const publishExam = (id: number) =>
  unwrap(apiPost<Envelope<{ questions: number; totalScore: number; status: string }>>(`/admin/online-exams/${id}/publish`, {}));
export const unpublishExam = (id: number) =>
  unwrap(apiPost<Envelope<{ status: string }>>(`/admin/online-exams/${id}/unpublish`, {}));
export const approveExam = (id: number) =>
  unwrap(apiPost<Envelope<{ status: string }>>(`/admin/online-exams/${id}/approve`, {}));
export const closeExam = (id: number) =>
  unwrap(apiPost<Envelope<{ status: string }>>(`/admin/online-exams/${id}/close`, {}));
export const copyExam = (id: number, targetOfferingId: number, title: string) =>
  unwrap(apiPost<Envelope<{ id: number }>>(`/admin/online-exams/${id}/copy`, { targetOfferingId, title }));
export const linkOffering = (id: number, offeringId: number) =>
  unwrap(apiPost<Envelope<{ linked: boolean }>>(`/admin/online-exams/${id}/link`, { offeringId }));
export const unlinkOffering = (id: number, offeringId: number) =>
  unwrap(apiPost<Envelope<{ unlinked: boolean }>>(`/admin/online-exams/${id}/unlink`, { offeringId }));
export const gradingQueue = (id: number) =>
  unwrap(apiGet<Envelope<{ exam: Exam; rows: GradingRow[] }>>(`/admin/online-exams/${id}/grading`));
export const gradingAttempt = (examId: number, attemptId: number) =>
  unwrap(apiGet<Envelope<GradingAttemptView>>(`/admin/online-exams/${examId}/grading/${attemptId}`));
export const manualGrade = (examId: number, attemptId: number, attemptQuestionId: number, score: number, note?: string) =>
  unwrap(apiPost<Envelope<SubmitResult>>(`/admin/online-exams/${examId}/grading/${attemptId}`, { attemptQuestionId, score, note }));
export const publishResults = (id: number) =>
  unwrap(apiPost<Envelope<{ published: number; synced: number; skipped: number; notifications: number }>>(`/admin/online-exams/${id}/publish-results`, {}));
export const examAnalysis = (id: number) =>
  unwrap(apiGet<Envelope<ExamAnalysis>>(`/admin/online-exams/${id}/analysis`));
export const examReport = (id: number) =>
  unwrap(apiGet<Envelope<ExamReport>>(`/admin/online-exams/${id}/report`));
export const monitorReports = (filters?: MonitorReportFilters) => {
  const params = new URLSearchParams();
  if (filters?.termId != null) params.set('termId', String(filters.termId));
  if (filters?.courseId != null) params.set('courseId', String(filters.courseId));
  if (filters?.professorId != null) params.set('professorId', String(filters.professorId));
  const qs = params.toString();
  return unwrap(apiGet<Envelope<MonitorReportList>>(`/admin/online-exam-reports${qs ? `?${qs}` : ''}`));
};
export const monitorData = (id: number) =>
  unwrap(apiGet<Envelope<MonitorPayload>>(`/admin/online-exams/${id}/monitor`));
export const proctorAction = (id: number, body: Record<string, unknown>) =>
  unwrap(apiPost<Envelope<{ ok: boolean; quitPassword?: string; extended?: number; attemptStatus?: string }>>(`/admin/online-exams/${id}/monitor`, body));
export const webcamShots = (examId: number, attemptId: number) =>
  unwrap(apiGet<Envelope<{ shots: WebcamShot[] }>>(`/admin/online-exams/${examId}/monitor/webcam?attemptId=${attemptId}`));

// ── Question bank ──
export const listBank = (q: string, type: string, status: string, courseId: number | null, bank: string = '') => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (type) params.set('type', type);
  if (status) params.set('status', status);
  if (courseId) params.set('courseId', String(courseId));
  if (bank) params.set('bank', bank);
  return unwrap(apiGet<Envelope<{ questions: BankQuestion[]; courses: CourseOption[]; banks: QuestionBank[] }>>(`/admin/question-bank?${params}`));
};
export type QuestionBankInput = { name: string; courseId?: number | null; description?: string | null };
export const createQuestionBank = (body: QuestionBankInput) =>
  unwrap(apiPost<Envelope<{ id: number }>>('/admin/question-banks', body));
export const updateQuestionBank = (id: number, body: QuestionBankInput) =>
  unwrap(apiPatch<Envelope<{ saved: boolean }>>(`/admin/question-banks/${id}`, body));
export const deleteQuestionBank = (id: number) =>
  unwrap(apiDelete<Envelope<{ deleted: boolean }>>(`/admin/question-banks/${id}`));
export const saveBankQuestion = (body: BankQuestionInput) =>
  unwrap(apiPost<Envelope<{ id: number }>>('/admin/question-bank', body));
export const setBankStatus = (id: number, status: string) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/question-bank/${id}/status`, { status }));
export const deleteBankQuestion = (id: number) =>
  unwrap(apiDelete<Envelope<{ deleted: boolean }>>(`/admin/question-bank/${id}`));

async function uploadForm<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`/api/v2${path}`, { method: 'POST', credentials: 'same-origin', body: form });
  const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: T } | null;
  if (!res.ok || !payload?.ok) throw new Error(payload?.error ?? `خطای سرور (${res.status})`);
  return payload.data as T;
}

export const importBankPreview = (file: File) => {
  const form = new FormData();
  form.set('file', file);
  form.set('mode', 'preview');
  return uploadForm<{ preview: ImportPreview }>('/admin/question-bank/import', form);
};
export const importBankCommit = (file: File, examId: number | null, courseId: number | null, status: string, bankId: number | null = null) => {
  const form = new FormData();
  form.set('file', file);
  form.set('mode', 'commit');
  if (examId) form.set('examId', String(examId));
  if (courseId) form.set('courseId', String(courseId));
  if (bankId) form.set('bankId', String(bankId));
  if (status) form.set('status', status);
  return uploadForm<{ inserted: number; duplicateInFile: number; duplicateInDb: number; addedToExam: number; unresolved: { line: number; message: string }[] }>(
    '/admin/question-bank/import', form);
};

// ── Reviews ──
export const reviewQueue = () =>
  unwrap(apiGet<Envelope<{ rows: ReviewRow[]; privileged: boolean }>>('/admin/exam-reviews'));
export const reviewCase = (id: number) =>
  unwrap(apiGet<Envelope<ReviewCase>>(`/admin/exam-reviews/${id}`));
export const reviewProfessors = () =>
  unwrap(apiGet<Envelope<{ professors: { staffId: number; name: string }[] }>>('/admin/exam-review-professors'));
export const answerObjection = (id: number, reply: string) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/exam-reviews/${id}/answer`, { reply }));
export const assignReview = (id: number, staffId: number) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/exam-reviews/${id}/assign`, { staffId }));
export const rejectReview = (id: number, note: string) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/exam-reviews/${id}/reject`, { note }));
export const regradeReview = (id: number, proposedScore: number, note: string) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/exam-reviews/${id}/regrade`, { proposedScore, note }));
export const councilDecision = (id: number, decision: string, note: string) =>
  unwrap(apiPost<Envelope<{ saved: boolean }>>(`/admin/exam-reviews/${id}/council`, { decision, note }));
export const windowGrants = () =>
  unwrap(apiGet<Envelope<{ grants: WindowGrant[] }>>('/admin/exam-review-window-grants'));
export const openWindowGrant = (studentCode: string, days: number, note: string) =>
  unwrap(apiPost<Envelope<{ id: number }>>('/admin/exam-review-window-grants', { studentCode, days, note }));
export const revokeWindowGrant = (id: number) =>
  unwrap(apiDelete<Envelope<{ revoked: boolean }>>(`/admin/exam-review-window-grants/${id}`));

// ── Student ──
export const studentExams = () =>
  unwrap(apiGet<Envelope<{ exams: StudentExamRow[]; dashboardShow: boolean }>>('/student/online-exams'));
export const examCheck = (id: number) =>
  unwrap(apiGet<Envelope<ExamCheckInfo>>(`/student/online-exams/${id}/check`));
export const createReviewRequest = (body: { kind: string; attemptId?: number; enrollmentId?: number; reason: string }) =>
  unwrap(apiPost<Envelope<{ id: number }>>('/student/online-exams/review-requests', body));
export const startAttempt = (examId: number) =>
  unwrap(apiPost<Envelope<{ attemptId: number }>>('/exam/start', { examId }));
export const attemptState = (id: number) =>
  unwrap(apiGet<Envelope<AttemptState>>(`/exam/attempt/${id}`));
export const saveAnswer = (attemptId: number, attemptQuestionId: number, answer: StudentAnswer, seq: number) =>
  unwrap(apiPatch<Envelope<{ savedAt: string; remainingMs: number; acceptedSeq: number | null }>>(
    `/exam/attempt/${attemptId}/answer`,
    { attemptQuestionId, answer, seq, actionAt: new Date().toISOString() }));
export const heartbeat = (attemptId: number) =>
  unwrap(apiPost<Envelope<{ at: string }>>(`/exam/attempt/${attemptId}/heartbeat`, {}));
export const logEvents = (attemptId: number, events: { type: string; payload?: unknown }[]) =>
  unwrap(apiPost<Envelope<{ logged: number }>>(`/exam/attempt/${attemptId}/events`, { events }));
export const submitAttempt = (attemptId: number, reason: string) =>
  unwrap(apiPost<Envelope<SubmitResult>>(`/exam/attempt/${attemptId}/submit`, { reason }));
export const webcamConsent = (attemptId: number, deviceHash: string) =>
  unwrap(apiPost<Envelope<{ consented: boolean }>>(`/exam/attempt/${attemptId}/consent`, { deviceHash }));
export const uploadWebcamShot = (attemptId: number, blob: Blob, trigger: string) => {
  const form = new FormData();
  form.set('file', blob, 'shot.jpg');
  form.set('trigger', trigger);
  return uploadForm<{ id: number | null; skipped: string }>(`/exam/attempt/${attemptId}/webcam`, form);
};
export const uploadAnswerFile = (attemptId: number, attemptQuestionId: number, file: File) => {
  const form = new FormData();
  form.set('file', file);
  form.set('attemptQuestionId', String(attemptQuestionId));
  return uploadForm<{ fileId: string; url: string; name: string }>(`/exam/attempt/${attemptId}/upload`, form);
};

// ── Labels (verbatim from online-exam-labels.ts) ──
export const EXAM_TYPE_FA: Record<string, string> = {
  QUIZ: 'کوییز', MIDTERM: 'میان‌ترم', FINAL: 'پایان‌ترم', MAKEUP: 'جبرانی',
  PLACEMENT: 'تعیین سطح', PRACTICE: 'تمرینی', COMPREHENSIVE: 'جامع', SKILLS: 'مهارتی',
};
export const EXAM_STATUS_FA: Record<string, string> = {
  DRAFT: 'پیش‌نویس', PENDING_APPROVAL: 'در انتظار تأیید آموزش', PUBLISHED: 'منتشرشده',
  RUNNING: 'در حال اجرا', CLOSED: 'بسته‌شده', ARCHIVED: 'بایگانی‌شده',
};
export const DELIVERY_FA: Record<string, string> = {
  SCHEDULED: 'زمان‌بندی‌شده', WINDOWED: 'پنجره‌ای', SELF_PACED: 'خودگام', TAKE_HOME: 'خانه‌بر',
};
export const STRUCTURE_FA: Record<string, string> = {
  LINEAR: 'خطی', SECTIONED: 'بخش‌بندی‌شده', ADAPTIVE: 'تطبیقی',
};
export const BEHAVIOUR_FA: Record<string, string> = {
  DEFERRED: 'بازخورد پایان آزمون', IMMEDIATE: 'بازخورد فوری', ADAPTIVE: 'تطبیقی',
};
export const GRADING_METHOD_FA: Record<string, string> = {
  HIGHEST: 'بالاترین نمره', AVERAGE: 'میانگین', FIRST: 'اولین تلاش', LAST: 'آخرین تلاش',
};
export const LOCKDOWN_FA: Record<string, string> = {
  NONE: 'بدون قفل', BASIC: 'قفل پایه', STRICT: 'مرورگر امن (SEB)',
};
export const RESULT_POLICY_FA: Record<string, string> = {
  IMMEDIATE: 'بلافاصله', AFTER_SUBMIT: 'پس از ثبت', AFTER_CLOSE: 'پس از بستن آزمون',
  AFTER_PUBLISH: 'پس از انتشار نتایج', NEVER: 'هرگز',
};
export const REVIEW_POLICY_FA: Record<string, string> = {
  NONE: 'بدون بازبینی', AFTER_CLOSE: 'پس از بستن آزمون', AFTER_PUBLISH: 'پس از انتشار',
  ALWAYS: 'همیشه',
};
export const GRADE_COMPONENT_FA: Record<string, string> = {
  NONE: 'بدون مؤلفه', MIDTERM: 'میان‌ترم', FINAL: 'پایان‌ترم', HOMEWORK: 'تکلیف',
  PRACTICAL: 'عملی', PARTICIPATION: 'مشارکت',
};
export const QUESTION_TYPE_FA: Record<string, string> = {
  MCQ_SINGLE: 'چندگزینه‌ای (یک پاسخ)', MCQ_MULTI: 'چندگزینه‌ای (چند پاسخ)',
  TRUE_FALSE: 'درست/غلط', SHORT_ANSWER: 'پاسخ کوتاه', NUMERICAL: 'عددی',
  MATCHING: 'جورکردن', ORDERING: 'مرتب‌سازی', ESSAY: 'تشریحی', DESCRIPTION: 'توضیحی',
  CALCULATED: 'محاسباتی', CALC_MULTI: 'محاسباتی چندگزینه‌ای', CALC_SIMPLE: 'محاسباتی ساده',
  DD_TEXT: 'کشیدن متن', DD_MARKERS: 'نشانگر تصویری', DD_IMAGE: 'کشیدن تصویر',
  CLOZE: 'جای خالی', RANDOM_MATCHING: 'جورکردن تصادفی', SELECT_MISSING: 'انتخاب واژهٔ گمشده',
  CODE: 'کد', FORMULA: 'فرمول',
};
export const ATTEMPT_STATUS_FA: Record<string, string> = {
  IN_PROGRESS: 'در حال اجرا', SUBMITTED: 'ثبت‌شده', GRADING: 'در حال تصحیح',
  GRADED: 'تصحیح‌شده', PUBLISHED: 'منتشرشده', VOIDED: 'ابطال‌شده', NOT_STARTED: 'شروع‌نشده',
};

export const OBJECTION_STATUS_FA: Record<string, string> = {
  OBJECTION_PENDING: 'اعتراض باز — در انتظار پاسخ استاد',
  OBJECTION_ANSWERED: 'اعتراض — پاسخ داده شد',
  PENDING_HEAD: 'ارجاع به مدیرگروه',
  ASSIGNED: 'مصحح دوم تعیین شد',
  REJECTED: 'ردشده',
  NO_CHANGE: 'بازبینی — بدون تغییر',
  COUNCIL: 'ارجاع به شورای آموزشی',
  RESOLVED: 'مختومه',
};
export const BANK_STATUS_FA: Record<string, string> = {
  DRAFT: 'پیش‌نویس', APPROVED: 'تأییدشده', RETIRED: 'بازنشسته',
};

export function faDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
}

export const applyGradeSyncs = (examId: number) =>
  apiPost<{ total: number; applied: number; failed: number }>(`/admin/online-exams/${examId}/apply-grade-syncs`, {});
export const reviewSheet = (attemptId: number) =>
  apiGet<{ attemptId: number; phase: string; questions: unknown[] }>(`/exam/attempt/${attemptId}/review-sheet`);
