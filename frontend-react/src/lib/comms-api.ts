// ═══ Wave D communications API client (announcements, message center, polls,
// org posts, term windows, supervisor reviews, welfare, applicant portal,
// document requests, request policies, notification prefs) ═══
import { ApiError, apiGet, apiPost } from '@/lib/api';

type Envelope<T> = { ok: boolean; data: T };

async function get<T>(path: string): Promise<T> {
  const r = await apiGet<Envelope<T>>(path);
  return r.data;
}
async function post<T>(path: string, body?: unknown): Promise<T> {
  const r = await apiPost<Envelope<T>>(path, body ?? {});
  return r.data;
}

// ── Announcements (0170) ──
export type Announcement = {
  id: number; universityId: number; title: string; body: string;
  audience: 'ALL' | 'STUDENT' | 'PROFESSOR';
  startsAt: string; endsAt: string; isActive: boolean;
  createdAt: string; updatedAt: string;
};
export const getAdminAnnouncements = () =>
  get<{ items: Announcement[] }>('/admin/announcements').then((d) => d.items);
export const saveAnnouncement = (body: {
  id?: number; title: string; body: string; audience: string;
  startsAt: string; endsAt: string; isActive: boolean;
}) => post<{ id: number }>('/admin/announcements', body);
export const deleteAnnouncement = (id: number) => post('/admin/announcements/delete', { id });
export const getActiveAnnouncements = (audience: 'STUDENT' | 'PROFESSOR') =>
  get<{ items: Announcement[] }>(`/announcements/active?audience=${audience}`).then((d) => d.items);

// ── Message center (0171) ──
export type AdminMessage = {
  id: number; title: string; body: string; audience: string;
  targetUserId: number | null; createdAt: string;
  delivery: { status: string; label: string; total: number; read: number };
};
export type Paged<T> = {
  items: T[]; page: number; pageSize: number; total: number;
  totalPages: number; hasPrev: boolean; hasNext: boolean;
};
export const getAdminMessages = (page: number) =>
  get<Paged<AdminMessage>>(`/admin/messages?page=${page}`);
export const sendAdminMessage = (body: {
  title: string; body: string; audience: string; targetUserId?: number;
}) => post<{ messageId: number; recipientCount: number }>('/admin/messages', body);
export type InboxMessage = {
  messageId: number; recipientId: number; title: string; body: string;
  audience: string; isRead: boolean; readAt: string | null; createdAt: string;
};
export const getMessageInbox = (page: number) =>
  get<Paged<InboxMessage> & { unreadCount: number }>(`/messages/inbox?page=${page}`);
export const markMessageRead = (messageId: number) =>
  post<{ alreadyRead: boolean }>('/messages/read', { messageId });

// ── Polls (0176) ──
export type PollOption = { id: number; title: string; votes: number; percent: number };
export type Poll = {
  id: number; kind: 'POLL' | 'ELECTION'; title: string; description: string;
  audience: 'STUDENT' | 'PROFESSOR' | 'ALL'; status: 'DRAFT' | 'OPEN' | 'CLOSED';
  phase: string; maxChoices: number; showResults: 'LIVE' | 'AFTER_CLOSE' | 'NEVER';
  startsAt: string; endsAt: string; options: PollOption[]; totalVotes: number;
  resultsVisible: boolean; myVoteOptionIds: number[]; canVote: boolean;
  voteDenial: string | null; editableOptions: boolean; editableWindow: boolean; deletable: boolean;
};
export const getAdminPolls = () => get<{ items: Poll[] }>('/admin/polls').then((d) => d.items);
export const savePoll = (body: {
  id?: number; kind: string; title: string; description: string; audience: string;
  status: string; maxChoices: number; showResults: string;
  startsAt: string; endsAt: string; options: string[];
}) => post<{ id: number }>('/admin/polls', body);
export const setPollStatus = (id: number, status: 'OPEN' | 'CLOSED') =>
  post('/admin/polls/status', { id, status });
export const deletePoll = (id: number) => post('/admin/polls/delete', { id });
export const getViewerPolls = () => get<{ items: Poll[] }>('/polls').then((d) => d.items);
export const votePoll = (pollId: number, optionIds: number[]) =>
  post('/polls/vote', { pollId, optionIds });

// ── Org posts (0178) ──
export type OrgPost = { id: number; code: string; title: string; description: string; isActive: boolean };
export type OrgAssignment = {
  id: number; userId: number; userName: string; postId: number; postTitle: string;
  postCode: string; startsAt: string; endsAt: string | null; isActive: boolean;
};
export const getOrgPosts = () =>
  get<{ posts: OrgPost[]; assignments: OrgAssignment[] }>('/admin/org-posts');
export const saveOrgPost = (body: { id?: number; code: string; title: string; description: string; isActive: boolean }) =>
  post<{ id: number }>('/admin/org-posts', body);
export const deleteOrgPost = (id: number) => post('/admin/org-posts/delete', { id });
export const createOrgAssignment = (body: { userId: number; postId: number; startsAt: string; endsAt?: string; isActive: boolean }) =>
  post<{ id: number; deactivated: number; message: string }>('/admin/org-posts/assignments', body);
export const deactivateOrgAssignment = (id: number) =>
  post<{ message: string }>('/admin/org-posts/assignments/deactivate', { id });
export const searchOrgUsers = (q: string) =>
  get<{ items: { id: number; name: string }[] }>(`/admin/org-posts/users?q=${encodeURIComponent(q)}`).then((d) => d.items);

// ── Term windows (0179) ──
export type TermWindow = {
  id: number; termId: number; kind: string; title: string; audience: string;
  startsAt: string; endsAt: string; allowAdminOverride: boolean; isActive: boolean;
};
export type TermOption = { id: number; termCode: string; title: string; isCurrent: boolean };
export const getTermWindows = (termId?: number, kind?: string) => {
  const qs = new URLSearchParams();
  if (termId) qs.set('termId', String(termId));
  if (kind) qs.set('kind', kind);
  return get<{ terms: TermOption[]; windows: TermWindow[]; selectedTermId: number | null }>(
    `/admin/term-windows?${qs.toString()}`,
  );
};
export const saveTermWindow = (body: {
  id?: number; termId: number; kind: string; title: string; audience: string;
  startsAt: string; endsAt: string; allowAdminOverride: boolean; isActive: boolean;
}) => post<{ id: number }>('/admin/term-windows', body);
export const toggleTermWindow = (id: number, isActive: boolean) =>
  post('/admin/term-windows/toggle', { id, isActive });

// ── Supervisor reviews (0180) ──
export type SupervisorReview = {
  id: number; enrollmentId: number; reviewerName: string; status: string;
  comment: string | null; studentCode: string; studentName: string;
  courseTitle: string; courseCode: string; groupNumber: number | null;
  professorName: string; termId: number; updatedAt: string;
};
export const getSupervisorReviews = (f: { status?: string; professor?: string; student?: string }) => {
  const qs = new URLSearchParams();
  if (f.status) qs.set('status', f.status);
  if (f.professor) qs.set('professor', f.professor);
  if (f.student) qs.set('student', f.student);
  return get<{ items: SupervisorReview[] }>(`/admin/supervisor-reviews?${qs.toString()}`).then((d) => d.items);
};
export const submitSupervisorReview = (body: { enrollmentId: number; status: string; comment: string }) =>
  post<{ id: number; message: string }>('/admin/supervisor-reviews', body);
export const updateSupervisorReviewStatus = (body: { enrollmentId: number; status: string; comment: string }) =>
  post<{ id: number; message: string }>('/admin/supervisor-reviews/status', body);

// ── Welfare (0181) ──
export type WelfareRequest = {
  id: number; kind: string; title: string; details: string | null; status: string;
  decisionComment: string | null; createdAt: string; closedAt: string | null;
  studentCode: string; studentName: string;
};
export const getAdminWelfare = (status: string, kind: string) => {
  const qs = new URLSearchParams();
  if (status) qs.set('status', status);
  if (kind) qs.set('kind', kind);
  return get<{ items: WelfareRequest[] }>(`/admin/welfare-requests?${qs.toString()}`).then((d) => d.items);
};
export const decideWelfare = (id: number, nextStatus: string, decisionComment: string) =>
  post('/admin/welfare-requests/decide', { id, nextStatus, decisionComment });
export const getStudentWelfare = () =>
  get<{ items: WelfareRequest[] }>('/student/welfare').then((d) => d.items);
export const submitWelfare = (body: { kind: string; title: string; details: string }) =>
  post<{ id: number }>('/student/welfare', body);

// ── Applicant portal (0172/0173) ──
export type PublicStage = {
  label: string; description: string; step?: number; totalSteps?: number;
  canAssignStudentNumber: boolean;
};
export type ApplicantSessionView = {
  maskedNationalCode: string; maskedMobile: string; fullName: string;
  stage: PublicStage; reviewStatus: string; reviewStage: PublicStage;
  next: string; completed: string[]; isLocked: boolean; trackingCode: string | null;
  form: {
    address: string; postalCode: string; fatherName: string; motherName: string;
    emergencyContactName: string; emergencyContactPhone: string;
    emergencyContactRelation: string; isForeignNational: boolean;
    nationality: string; passportNo: string; permitNo: string; residenceCountry: string;
  };
};
export const applicantAccess = (nationalCode: string) =>
  post<{ message: string }>('/applicant/access', { nationalCode });
export const applicantVerify = (nationalCode: string, portalCode: string, otp: string) =>
  post('/applicant/verify', { nationalCode, portalCode, otp });
export const applicantLogout = () => post('/applicant/logout');
export async function getApplicantSession(): Promise<ApplicantSessionView | null> {
  try {
    return await get<ApplicantSessionView>('/applicant/session');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}
export const saveApplicantStep = (step: string, payload: Record<string, unknown>) =>
  post<{ next: string }>('/applicant/step', { step, payload });
export const submitApplicant = () => post<{ trackingCode: string }>('/applicant/submit');
export type ApplicantReceipt = {
  meta: {
    title: string; trackingCode: string; universityTitle: string;
    generatedAt: string; jalali: string; studentCode: null; version: string;
  };
  maskedNationalCode: string; maskedMobile: string; fullName: string;
  stage: PublicStage; reviewStatus: string; reviewStage: PublicStage;
  steps: { key: string; done: boolean; applicable: boolean }[];
};
export const getApplicantReceipt = () => get<ApplicantReceipt>('/applicant/receipt');
export type PrintFormResult = {
  meta: {
    kind: string; title: string; copy: string; copyLabel: string; version: string;
    generatedAtIso: string; generatedAtJalali: string; generatedDateJalali: string;
    watermarkText: string; universityTitle: string; signatureLabels: string[];
    filename: string; intro: string; hint: string; clauses: string[];
  };
  rows: { key: string; label: string; value: string; sensitive: boolean }[];
};
export const generateApplicantPrintForm = (kind: string, copy: string) =>
  post<PrintFormResult>('/applicant/print-form', { kind, copy });

export type AdminApplicant = {
  id: number; stagingId: number | null; portalCode: string; trackingCode: string | null;
  maskedName: string; maskedNationalCode: string; maskedMobile: string;
  status: string; stage: PublicStage; reviewStatus: string; reviewStage: PublicStage;
  submittedAt: string | null; reviewedAt: string | null; reviewNote: string | null;
  fields: { key: string; label: string; value: string }[];
};
export const getAdminApplicants = () =>
  get<{ items: AdminApplicant[]; pendingCount: number }>('/admin/admissions/applicants');
export const reviewApplicant = (id: number, decision: 'APPROVED' | 'REJECTED', note: string) =>
  post<{ message: string }>('/admin/admissions/applicants/review', { id, decision, note });

// ── Document requests (0167) ──
export type DocumentRequest = {
  id: number; title: string; note: string | null; dueDate: string | null;
  status: string; documentId: number | null; qualityStatus: string | null;
  qualityScore: number | null; qualityNotes: string | null; expertNote: string | null;
  createdAt: string; studentCode: string | null; studentName: string;
  fileName: string | null; documentStatus: string | null;
  categoryId: number | null; typeId: number | null;
};
export const getAdminDocRequests = () =>
  get<{
    items: DocumentRequest[];
    categories: { id: number; title: string; scope: string }[];
    types: { id: number; categoryId: number; code: string; title: string }[];
  }>('/admin/document-requests');
export const createDocRequest = (body: {
  studentCode: string; title: string; note: string;
  categoryId?: number; typeId?: number; dueDate?: string;
}) => post<{ id: number }>('/admin/document-requests', body);
export const cancelDocRequest = (id: number) => post('/admin/document-requests/cancel', { id });
export const verifyDocRequest = (documentId: number, decision: 'APPROVED' | 'REJECTED', reason: string) =>
  post('/admin/document-requests/verify', { documentId, decision, reason });
export const getStudentDocRequests = () =>
  get<{ items: DocumentRequest[] }>('/student/document-requests').then((d) => d.items);

export type QualityResult = {
  status: string; score: number; issues: string[];
  metrics: { sizeKB: number; mime: string; width: number | null; height: number | null };
};

export async function uploadDocRequest(
  requestId: number,
  file: File,
  clientQuality?: { width: number; height: number; sharpness: number; brightness: number; contrast: number },
): Promise<{ documentId: number; quality: QualityResult }> {
  const fd = new FormData();
  fd.set('requestId', String(requestId));
  fd.set('file', file);
  if (clientQuality) fd.set('clientQuality', JSON.stringify(clientQuality));
  let res: Response;
  try {
    res = await fetch('/api/v2/student/document-requests/upload', {
      method: 'POST', credentials: 'same-origin', body: fd,
    });
  } catch {
    throw new ApiError('ارتباط با سرور برقرار نشد.', 0);
  }
  const payload = (await res.json().catch(() => null)) as
    | { ok: boolean; error?: string; data?: { documentId: number; quality: QualityResult }; quality?: QualityResult }
    | null;
  if (!res.ok || !payload?.ok) {
    const err = new ApiError(payload?.error ?? `خطای سرور (${res.status})`, res.status);
    (err as ApiError & { quality?: QualityResult }).quality = payload?.quality;
    throw err;
  }
  return payload.data as { documentId: number; quality: QualityResult };
}

// ── Request policies (0169/0174) ──
export type RequestPolicy = {
  id: number; processId: number; processCode: string; processTitle: string;
  windowStartAt: string | null; windowEndAt: string | null;
  maxCountPerTerm: number | null; maxUnits: number | null; firstTermFee: number | null;
  maxSemesters: number | null; smsMaxLength: number | null;
  preventDuplicateOpen: boolean; prereqProcessCode: string | null; isActive: boolean;
};
export const getRequestPolicies = () =>
  get<{
    policies: RequestPolicy[];
    processes: { id: number; code: string; title: string; universityId: number | null }[];
  }>('/admin/request-policies');
export const saveRequestPolicy = (body: Record<string, unknown>) =>
  post<{ id: number }>('/admin/request-policies', body);
export const assignRequestTarget = (body: {
  requestId: number; targetMajorId?: number | null; targetDegreeLevel?: string | null;
  targetField?: string | null; targetGroup?: string | null; targetAcademicStatus?: string | null;
}) => post<{ message: string }>('/admin/request-target', body);

// ── Notifications + prefs (0184) ──
export type NotificationItem = {
  id: number; eventCode: string; text: string; isRead: boolean; createdAt: string;
};
export const getNotifications = () =>
  get<{ items: NotificationItem[]; unreadCount: number; examEvents: boolean }>('/notifications');
export const notificationAction = (body: { action: string; id?: number; examEvents?: boolean }) =>
  post<{ examEvents?: boolean }>('/notifications', body);
