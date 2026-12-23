// ═══ Wave E API client: thesis quotas/requests/research areas + remaining
// education/admin/student pages (Go /api/v2, edu module) ═══
import { apiGet, apiPost } from '@/lib/api';

// ── Thesis supervision (0148) ──

export type QuotaRow = {
  id: number;
  universityId: number;
  academicYear: number;
  majorId: number;
  majorName: string | null;
  supervisorStaffId: number;
  supervisorName: string | null;
  supervisorUserId: number | null;
  proposedCapacity: number;
  approvedCapacity: number | null;
  reservedCount: number;
  confirmedCount: number;
  legacyConfirmedCount: number;
  remaining: number;
  used: number;
  status: string;
  isLegacy: boolean;
  proposedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  supervisedCount: number;
};

export const QUOTA_STATUS_FA: Record<string, string> = {
  DRAFT: 'پیش‌نویس',
  PROPOSED: 'در انتظار تأیید معاون آموزش',
  APPROVED: 'تأییدشده',
  REJECTED: 'ردشده',
  SUSPENDED: 'تعلیق‌شده',
};

export const REQUEST_STATUS_FA: Record<string, string> = {
  SUBMITTED: 'در انتظار پاسخ استاد',
  SUPERVISOR_APPROVED: 'تأیید استاد — در انتظار نهایی‌سازی',
  SUPERVISOR_REJECTED: 'ردشده توسط استاد',
  CONFIRMED: 'قطعی‌شده',
  RETURNED: 'ارجاع‌شده به دانشجو جهت اصلاح',
  CANCELLED: 'لغوشده توسط دانشجو',
  EXPIRED: 'منقضی‌شده',
  SUPERSEDED: 'جایگزین‌شده با درخواست جدید',
};

export type AdminThesisRequest = {
  id: number;
  status: string;
  studentId: number;
  studentName: string;
  studentCode: string;
  majorName: string | null;
  supervisorName: string | null;
  titleFa: string | null;
  academicYear: number;
  createdAt: string | null;
  waitingDays: number;
  decisionSlaDays: number;
  escalationDays: number;
  slaStatus: 'WITHIN_SLA' | 'SLA_BREACHED' | 'ESCALATED' | 'NOT_WAITING';
};

export type CohortSummary = {
  majorId: number;
  entryYear: number;
  activeCount: number;
  requestedCount: number;
  assignedCount: number;
  pendingCount: number;
  noActionCount: number;
};

export type ThesisBoard = {
  academicYear: number;
  currentAcademicYear: number;
  quotaYearBasis: 'ACADEMIC_YEAR' | 'STUDENT_ENTRY_YEAR';
  role: string;
  defaultCapacity: number;
  requireApproval: boolean;
  departments: { id: number; name: string }[];
  majors: {
    id: number; name: string; majorCode: string; departmentId: number | null;
    departmentName: string; degreeLevelCode: string; isPostgraduate: boolean;
  }[];
  professors: { id: number; name: string; departmentId: number | null; staffCode: string; academicRank: string }[];
  quotas: QuotaRow[];
  requests: AdminThesisRequest[];
  cohorts: CohortSummary[];
};

export async function getThesisBoard(academicYear?: number): Promise<ThesisBoard> {
  const q = academicYear ? `?academicYear=${academicYear}` : '';
  const res = await apiGet<{ ok: boolean; data: ThesisBoard }>(`/admin/thesis-quotas${q}`);
  return res.data;
}

export async function proposeQuota(input: {
  majorId: number; supervisorStaffId: number; proposedCapacity: number; note?: string; academicYear?: number;
}): Promise<void> {
  await apiPost('/admin/thesis-quotas/propose', input);
}

export async function reviewQuota(input: {
  quotaId: number; decision: 'APPROVE' | 'REJECT'; approvedCapacity?: number | null; note?: string;
}): Promise<void> {
  await apiPost('/admin/thesis-quotas/review', input);
}

export async function adjustQuotaCapacity(input: { quotaId: number; approvedCapacity: number; note: string }): Promise<void> {
  await apiPost('/admin/thesis-quotas/adjust', input);
}

export async function confirmThesisRequest(requestId: number, note?: string): Promise<void> {
  await apiPost('/admin/thesis-quotas/confirm', { requestId, note });
}

export type CohortStudent = {
  studentId: number;
  studentCode: string;
  studentName: string;
  majorId: number;
  entryYear: number;
  requestStatus: string | null;
  supervisorName: string | null;
  state: 'ASSIGNED' | 'PENDING' | 'NONE';
};

export async function getCohortStudents(majorId: number, entryYear: number): Promise<CohortStudent[]> {
  const res = await apiGet<{ ok: boolean; students: CohortStudent[] }>(
    `/admin/thesis-quotas/cohort-students?majorId=${majorId}&entryYear=${entryYear}`,
  );
  return res.students;
}

export type TeamItem = { staffId: number; role: string; contributionPercent: number; name?: string | null };

export const MEMBER_ROLE_FA: Record<string, string> = {
  SUPERVISOR: 'استاد راهنمای اول',
  CO_SUPERVISOR: 'استاد راهنمای دوم',
  ADVISOR_1: 'استاد مشاور اول',
  ADVISOR_2: 'استاد مشاور دوم',
};

export async function getSupervisionTeam(studentId: number): Promise<{
  team: TeamItem[]; remunerationRials: number; roles: string[];
}> {
  const res = await apiGet<{ ok: boolean; data: { team: TeamItem[]; remunerationRials: number; roles: string[] } }>(
    `/admin/thesis-quotas/team?studentId=${studentId}`,
  );
  return res.data;
}

export async function setSupervisionTeam(studentId: number, items: TeamItem[]): Promise<TeamItem[]> {
  const res = await apiPost<{ ok: boolean; team: TeamItem[] }>('/admin/thesis-quotas/team', { studentId, items });
  return res.team;
}

// ── Student thesis-supervisor ──

export type RequestAttachment = { documentId: number; label: string | null; fileName: string };

export type ThesisSLA = {
  waitingDays: number;
  decisionSlaDays: number;
  escalationDays: number;
  slaStatus: 'WITHIN_SLA' | 'SLA_BREACHED' | 'ESCALATED' | 'NOT_WAITING';
};

export type StudentThesisRequest = {
  id: number;
  status: string;
  academicYear: number;
  titleFa: string | null;
  supervisorName: string | null;
  researchAreaTitle: string | null;
  createdAt: string | null;
  supervisorDecisionNote: string | null;
  attachments: RequestAttachment[];
} & ThesisSLA;

export type StudentSupervisorData = {
  studentUserId: number;
  quotaEnabled: boolean;
  eligibility: {
    ok: boolean; mode: string; hasThesisEnrollment: boolean;
    warning?: string; reason?: string; termId: number | null; majorId: number | null;
  };
  supervisors: {
    id: number; supervisorName: string | null; majorName: string | null;
    remaining: number; areas: { id: number; title: string }[];
  }[];
  requests: StudentThesisRequest[];
  basisYear: number;
  basis: 'ACADEMIC_YEAR' | 'STUDENT_ENTRY_YEAR';
  allowOtherEntryYears: boolean;
  defaultBasisYear: number;
  requiredDocuments: { code: string; label: string }[];
};

export async function getStudentThesisSupervisor(year?: number): Promise<StudentSupervisorData> {
  const q = year ? `?year=${year}` : '';
  const res = await apiGet<{ ok: boolean; data: StudentSupervisorData }>(`/student/thesis-supervisor${q}`);
  return res.data;
}

export type SupervisionRequestInput = {
  quotaId: number;
  requestedResearchAreaId?: number | null;
  titleFa: string;
  titleEn?: string;
  abstractText?: string;
  keywords?: string;
  attachments?: { documentId: number; label?: string | null }[];
};

export async function submitSupervisorRequest(
  input: SupervisionRequestInput,
): Promise<{ requestId: number; warning?: string }> {
  return apiPost('/student/thesis-supervisor/submit', input);
}

export async function reviseSupervisorRequest(input: {
  requestId: number; titleFa?: string; titleEn?: string; abstractText?: string;
  keywords?: string; attachments?: { documentId: number; label?: string | null }[];
}): Promise<void> {
  await apiPost('/student/thesis-supervisor/revise', input);
}

export async function cancelSupervisorRequest(requestId: number): Promise<void> {
  await apiPost('/student/thesis-supervisor/cancel', { requestId });
}

export async function thesisAttachmentCategory(): Promise<number> {
  const res = await apiPost<{ ok: boolean; categoryId: number }>('/student/thesis-supervisor/attachment-category');
  return res.categoryId;
}

export async function uploadThesisAttachment(file: File, categoryId: number): Promise<number> {
  if (file.size > 10 * 1024 * 1024) throw new Error(`حجم «${file.name}» بیش از 10 مگابایت است.`);
  const fd = new FormData();
  fd.append('file', file);
  fd.append('categoryId', String(categoryId));
  const res = await fetch('/api/v2/student/thesis-supervisor/attachment-upload', {
    method: 'POST', credentials: 'same-origin', body: fd,
  });
  const payload = (await res.json().catch(() => null)) as { ok?: boolean; docId?: number; error?: string } | null;
  if (!res.ok || !payload?.ok || !payload.docId) {
    throw new Error(payload?.error || `بارگذاری «${file.name}» ناموفق بود.`);
  }
  return payload.docId;
}

// ── Professor thesis / thesis-requests / research areas ──

export type ProfessorThesisRow = {
  auditId: number;
  studentName: string;
  studentCode: string;
  title: string;
  similarity?: number | null;
  requestedAt?: string | null;
  canDecide?: boolean;
  sessionId?: number;
  scheduledAt?: string | null;
  roomName?: string;
  roleLabel?: string;
  status?: string | null;
  defenseResult?: string | null;
  sessionResult?: string | null;
  at?: string | null;
};

export type ProfessorThesisData = {
  pending: ProfessorThesisRow[];
  upcoming: ProfessorThesisRow[];
  pendingGrades: ProfessorThesisRow[];
  archive: ProfessorThesisRow[];
  pendingSupervisorRequests: number;
};

export async function getProfessorThesis(): Promise<ProfessorThesisData> {
  const res = await apiGet<{ ok: boolean; data: ProfessorThesisData }>('/professor/thesis');
  return res.data;
}

export async function professorDefenseDecision(input: {
  auditId: number; approved: boolean; reason?: string;
}): Promise<string> {
  const res = await apiPost<{ ok: boolean; message: string }>('/professor/thesis/defense-decision', input);
  return res.message;
}

export type SupervisorInboxRow = {
  id: number;
  status: string;
  studentName: string;
  studentCode: string;
  majorName: string | null;
  titleFa: string | null;
  academicYear: number;
  createdAt: string | null;
  supervisorDecisionNote: string | null;
  attachments: RequestAttachment[];
} & ThesisSLA;

export async function getProfessorThesisRequests(): Promise<{
  rows: SupervisorInboxRow[]; quotas: QuotaRow[]; academicYear: number | null;
}> {
  const res = await apiGet<{
    ok: boolean;
    data: { rows: SupervisorInboxRow[]; quotas: QuotaRow[]; academicYear: number | null };
  }>('/professor/thesis-requests');
  return res.data;
}

export async function decideSupervisorRequest(input: {
  requestId: number; decision: 'APPROVE' | 'REJECT'; note?: string;
}): Promise<void> {
  await apiPost('/professor/thesis-requests/decide', input);
}

export async function returnSupervisorRequest(requestId: number, note: string): Promise<void> {
  await apiPost('/professor/thesis-requests/return', { requestId, note });
}

export async function editSupervisorRequestTitle(requestId: number, titleFa: string): Promise<void> {
  await apiPost('/professor/thesis-requests/edit-title', { requestId, titleFa });
}

export type ResearchArea = {
  id: number;
  quotaId: number | null;
  supervisorStaffId: number;
  academicYear: number;
  majorId: number;
  title: string;
  description: string | null;
  keywords: string | null;
  isActive: boolean;
  sortOrder: number;
};

export async function getProfessorResearchAreas(): Promise<{
  quotas: { id: number; majorName: string | null; academicYear: number; status: string }[];
  areas: ResearchArea[];
}> {
  const res = await apiGet<{
    ok: boolean;
    data: {
      quotas: { id: number; majorName: string | null; academicYear: number; status: string }[];
      areas: ResearchArea[];
    };
  }>('/professor/thesis-research-areas');
  return res.data;
}

export async function createResearchArea(input: {
  quotaId: number; title: string; description?: string; keywords?: string; sortOrder?: number;
}): Promise<void> {
  await apiPost('/professor/thesis-research-areas', input);
}

export async function updateResearchArea(input: {
  id: number; title?: string; description?: string | null; keywords?: string | null;
  isActive?: boolean; sortOrder?: number | null;
}): Promise<void> {
  await apiPost('/professor/thesis-research-areas/update', input);
}

export async function deactivateResearchArea(id: number): Promise<void> {
  await apiPost('/professor/thesis-research-areas/deactivate', { id });
}

// ── Curriculum coverage / planning mode / course modes ──

export type CoverageRow = {
  majorId: number;
  degreeLevelId: number;
  majorCode: string | null;
  majorName: string;
  degreeTitle: string;
  students: number;
  covered: number;
  uncovered: number;
  uncoveredFrom: number | null;
  uncoveredTo: number | null;
  published: number;
  draft: number;
  archived: number;
  inProgress: number;
  publishedFrom: number | null;
  publishedTo: number | null;
  newestDraftId: number | null;
  planningModes: string[];
};

export async function getCurriculumCoverage(): Promise<{
  universityTitle: string; rows: CoverageRow[]; studentsWithoutMajor: number;
}> {
  const res = await apiGet<{
    ok: boolean;
    data: { universityTitle: string; rows: CoverageRow[]; studentsWithoutMajor: number };
  }>('/admin/curriculum/coverage');
  return res.data;
}

export async function getPlanningMode(versionId: number): Promise<{
  versionId: number; planningMode: string; status: string;
}> {
  const res = await apiGet<{
    ok: boolean; data: { versionId: number; planningMode: string; status: string };
  }>(`/admin/curriculum/planning-mode?versionId=${versionId}`);
  return res.data;
}

export async function setPlanningMode(versionId: number, planningMode: string): Promise<string> {
  const res = await apiPost<{ ok: boolean; message: string }>('/admin/curriculum/planning-mode', {
    versionId, planningMode,
  });
  return res.message;
}

export type CourseMode = {
  id: number;
  code: string;
  title: string;
  appliesTuition: number;
  note: string | null;
  universityId: number | null;
};

export async function getCourseModes(): Promise<CourseMode[]> {
  const res = await apiGet<{ ok: boolean; data: { rows: CourseMode[] } }>('/admin/course-modes');
  return res.data.rows;
}

export async function saveCourseMode(input: Partial<CourseMode>): Promise<void> {
  await apiPost('/admin/course-modes', input);
}

export async function deleteCourseMode(id: number): Promise<void> {
  await apiPost('/admin/course-modes/delete', { id });
}

// ── Document templates + docx print (0151) ──

export type DocTemplateRow = {
  id: number; code: string; title: string; templateKind: 'HTML' | 'DOCX';
  hasDocx: boolean; docxFileName: string | null; docxSize: number | null;
  docxUpdatedAt: string | null; templateHtml: string;
  orientation: 'portrait' | 'landscape'; paperSize: string;
  requiresMinistryCode: boolean; qrSource: 'AUTO' | 'CUSTOM' | 'NONE';
  qrUrlTemplate: string | null; isActive: boolean; sortOrder: number;
  universityId: number | null; updatedAt: string | null;
};

export type DocTemplateView = {
  kind: string; label: string; hint: string; dataSource: 'STUDENT' | 'DEGREE';
  def: DocTemplateRow | null; effectiveTemplate: string;
  effectiveKind: 'HTML' | 'DOCX'; hasDocx: boolean;
  effectiveOrientation: 'portrait' | 'landscape';
  requiresMinistryCode: boolean; qrSource: 'AUTO' | 'CUSTOM' | 'NONE';
  qrUrlTemplate: string; isDefault: boolean;
};

export type DocTemplatesData = {
  views: DocTemplateView[]; universityId: number | null; universityName: string;
};

export async function getDocTemplates(): Promise<DocTemplatesData> {
  const res = await apiGet<{ ok: boolean; data: DocTemplatesData }>('/admin/documents/templates');
  return res.data;
}

export type SaveDocTemplateInput = {
  kind: string; title: string; templateHtml: string; templateKind: string;
  qrSource: string; qrUrlTemplate: string; orientation: string;
  requiresMinistryCode: boolean; isActive: boolean;
};

export async function saveDocTemplate(input: SaveDocTemplateInput): Promise<DocTemplatesData> {
  const res = await apiPost<{ ok: boolean; data: DocTemplatesData }>(
    '/admin/documents/templates/save', input);
  return res.data;
}

export async function resetDocTemplate(kind: string): Promise<DocTemplatesData> {
  const res = await apiPost<{ ok: boolean; data: DocTemplatesData }>(
    '/admin/documents/templates/reset', { kind });
  return res.data;
}

export async function toggleDocTemplate(kind: string, isActive: boolean): Promise<DocTemplatesData> {
  const res = await apiPost<{ ok: boolean; data: DocTemplatesData }>(
    '/admin/documents/templates/toggle', { kind, isActive });
  return res.data;
}

export const docTemplateDocxUrl = (kind: string, mode: 'sample' | 'current') =>
  `/api/v2/admin/documents/doc-template?kind=${encodeURIComponent(kind)}&mode=${mode}`;

export async function uploadDocxTemplate(
  kind: string, file: File,
): Promise<{ placeholders: string[]; fileName: string; size: number }> {
  const fd = new FormData();
  fd.append('kind', kind);
  fd.append('file', file);
  const res = await fetch('/api/v2/admin/documents/doc-template', {
    method: 'POST', body: fd, credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({ ok: false, error: 'پاسخ سرور قابل خواندن نبود.' }));
  if (!res.ok || !data.ok) throw new Error(data.error || 'بارگذاری فایل ورد ناموفق بود.');
  return data;
}

export type StudentDocPrint = {
  kind: string; title: string; hint: string; dataSource: string;
  studentId: number; notFound: boolean; html: string; isDocx: boolean;
  orientation: string; source: string; qrUrl: string;
  vars: Record<string, string> | null;
  issuer: PrintIssuer | null;
};

export async function getStudentDocPrint(
  kind: string, studentId?: string | null, studentCode?: string | null,
): Promise<StudentDocPrint> {
  const q = new URLSearchParams();
  if (studentId) q.set('studentId', studentId);
  if (studentCode) q.set('studentCode', studentCode);
  const res = await apiGet<{ ok: boolean; data: StudentDocPrint }>(
    `/admin/documents/print/${encodeURIComponent(kind)}?${q.toString()}`);
  return res.data;
}

export const studentDocDocxUrl = (kind: string, studentId: number, sample = false) =>
  `/api/v2/admin/documents/print/${encodeURIComponent(kind)}/docx?studentId=${studentId}${sample ? '&sample=1' : ''}`;

// ── Evaluation sources/staff (0177) ──

export type StaffEvalPeriod = {
  id: number; title: string; termTitle: string | null; termId: number | null;
  isActive: number | null; startDate: string | null; endDate: string | null; label: string;
};
export type StaffEvalOffering = {
  id: number; courseTitle: string; professorName: string | null;
  termTitle: string | null; termId: number | null; label: string;
};
export type StaffEvalReport = {
  periodId: number; offeringId: number; offeringLabel: string;
  breakdown: Array<{
    source: string; sourceLabel: string; respondentCount: number; responseCount: number;
    averageScore: number | null; weight: number; isDefaultWeight: boolean;
  }>;
  triangulation: {
    available: boolean; finalScore: number | null; top20Applied: boolean;
    totalResponses: number; note: string;
  };
};
export type StaffEvalPageData = {
  periods: StaffEvalPeriod[]; offerings: StaffEvalOffering[];
  selectedPeriodId: number; selectedOfferingId: number; defaultSource: string;
  window: { open: boolean; message: string; reason: string };
  report: StaffEvalReport | null; userRoles: string[];
  selectedPeriod: StaffEvalPeriod | null;
};

export async function getStaffEvaluation(
  periodId?: number, offeringId?: number, source?: string,
): Promise<StaffEvalPageData> {
  const q = new URLSearchParams();
  if (periodId) q.set('periodId', String(periodId));
  if (offeringId) q.set('offeringId', String(offeringId));
  if (source) q.set('source', source);
  const res = await apiGet<{ ok: boolean; data: StaffEvalPageData }>(
    `/admin/evaluation-staff?${q.toString()}`);
  return res.data;
}

export async function submitStaffEvaluation(input: {
  periodId: number; offeringId: number; source: string;
  payload: Record<string, unknown>;
}): Promise<string> {
  const res = await apiPost<{ ok: boolean; message: string }>(
    '/admin/evaluation-staff/submit', input);
  return res.message;
}

// ── Professor term rates/profiles (0154/0155) ──

export type TermRate = {
  id: number; termId: number; staffId: number | null;
  academicRank: string | null; academicBase: string | null;
  hourlyRate: number; universityId: number | null; updatedAt: string | null;
};
export type TermProfile = {
  id: number; termId: number; staffId: number;
  academicRank: string | null; academicBase: string | null;
  universityId: number | null; updatedAt: string | null;
};
export type TermStaffOption = {
  staffId: number; staffCode: string | null;
  academicRank: string | null; academicBase: string | null; name: string;
};

export async function getTermRates(): Promise<{
  termId: number | null; termRates: TermRate[]; staffOptions: TermStaffOption[];
}> {
  const res = await apiGet<{ ok: boolean; data: {
    termId: number | null; termRates: TermRate[]; staffOptions: TermStaffOption[];
  } }>('/admin/payroll/term-rates');
  return res.data;
}

export async function saveTermRate(input: {
  id?: number; academicRank: string; academicBase: string; hourlyRate: number;
}): Promise<void> {
  await apiPost('/admin/payroll/term-rates', input);
}

export async function deleteTermRate(id: number): Promise<void> {
  await apiPost('/admin/payroll/term-rates/delete', { id });
}

export async function getTermProfiles(): Promise<{
  termId: number | null; profiles: TermProfile[]; staffOptions: TermStaffOption[];
}> {
  const res = await apiGet<{ ok: boolean; data: {
    termId: number | null; profiles: TermProfile[]; staffOptions: TermStaffOption[];
  } }>('/admin/payroll/term-profiles');
  return res.data;
}

export async function saveTermProfile(input: {
  staffId: number; academicRank: string | null; academicBase: string | null;
}): Promise<void> {
  await apiPost('/admin/payroll/term-profiles', input);
}

export async function deleteTermProfile(id: number): Promise<void> {
  await apiPost('/admin/payroll/term-profiles/delete', { id });
}

// ── Remaining admin pages: ministry status, audit, degree print ──

export type PrintIssuer = { name: string; role: string };

export type MinistryStatus = {
  enabled: boolean; reason: string; label: string; reasonLabel: string;
  basePresent: boolean; keyPresent: boolean;
};

export async function getMinistryStatus(): Promise<MinistryStatus> {
  const res = await apiGet<{ ok: boolean; data: MinistryStatus }>('/admin/ministry-status');
  return res.data;
}

export type AuditRow = {
  id: number; actorUserId: number | null; actorName: string;
  action: string; actionLabel: string;
  entityType: string | null; entityId: number | null; createdAt: string | null;
};
export type AuditPageData = {
  rows: AuditRow[]; total: number; page: number; totalPages: number; limit: number;
};
export type AuditQuery = {
  action?: string; actor?: string; entityType?: string; entityId?: string;
  from?: string; to?: string; page?: string; limit?: string;
};

export async function getAuditHistory(q: AuditQuery): Promise<AuditPageData> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
  const res = await apiGet<{ ok: boolean; data: AuditPageData }>(
    `/admin/audit?${params.toString()}`);
  return res.data;
}

export type DegreePrintData = {
  id: number; kind: string; degreeType: string; degreeLabel: string;
  serialNo: string; html: string; isDocx: boolean; orientation: string;
  source: string; qrUrl: string; vars: Record<string, string>;
  revokedAt: string | null; revokeReason: string | null;
  issuer: PrintIssuer | null;
};

export async function getDegreePrint(id: string): Promise<DegreePrintData> {
  const res = await apiGet<{ ok: boolean; data: DegreePrintData }>(
    `/admin/graduation/degree-print/${encodeURIComponent(id)}`);
  return res.data;
}

export const degreeDocxUrl = (id: number, sample = false) =>
  `/api/v2/admin/graduation/degree-print/${id}/docx${sample ? '?sample=1' : ''}`;

// ── Student access rules + rank ──

export type AccessRule = { key: string; label: string; status: string; reason: string };
export type StudentAccessData = {
  notFound: boolean;
  allowedCount: number;
  cards: Array<{
    id: number; code: string; title: string; category: string;
    evaluation: { allowed: boolean; summary: string; rules: AccessRule[] };
  }>;
};

export async function getStudentAccess(): Promise<StudentAccessData> {
  const res = await apiGet<{ ok: boolean; data: StudentAccessData }>('/student/access');
  return res.data;
}

export type RankResult = {
  gpa: number | null; rank: number | null; total: number;
  percentile: number | null; band: string; bandLabel: string;
  averageGpa: number | null; deltaFromAverage: number | null;
  scope: string; label: string;
};
export type StudentRankData = {
  student: { majorId: number | null; degreeLevelId: number | null; universityId: number | null };
  my: { gpa: number | null; gradedUnits: number; countedCourses: number };
  major: RankResult;
  university: RankResult;
};

export async function getStudentRank(): Promise<StudentRankData> {
  const res = await apiGet<{ ok: boolean; data: StudentRankData }>('/student/rank');
  return res.data;
}

// ── Student print forms ──

export type PrintFormKindMeta = {
  code: string; title: string; hint: string; intro: string;
  clauses: string[]; signatureLabels: string[];
};
export type PrintFormData = {
  meta: {
    kind: string; title: string; copy: string; copyLabel: string;
    version: string; generatedAtIso: string; generatedAtJalali: string;
    generatedDateJalali: string; watermarkText: string; universityTitle: string;
    signatureLabels: string[]; filename: string; intro: string; hint: string;
    clauses: string[];
  };
  rows: Array<{ key: string; label: string; value: string; sensitive: boolean }>;
  history: {
    total: number;
    recent: Array<{
      id: number; kind: string; copy: string; version: string;
      generatedAtIso: string; generatedAtJalali: string;
    }>;
  } | null;
  kinds: PrintFormKindMeta[];
};

export async function getStudentPrintForm(
  studentId: string, kind: string, copy: string,
): Promise<PrintFormData> {
  const q = new URLSearchParams({ studentId, kind });
  if (copy) q.set('copy', copy);
  const res = await apiGet<{ ok: boolean; data: PrintFormData }>(
    `/admin/students/print-forms?${q.toString()}`);
  return res.data;
}

// ── Enrollment KPI report ──

export type EnrollmentKPIOption = {
  id: number; termCode?: string; title?: string; name?: string;
  isCurrent?: number; facultyId?: number | null; degreeLevelId?: number | null;
};
export type EnrollmentKPIData = {
  noUniversity: boolean;
  universityTitle: string;
  terms: EnrollmentKPIOption[];
  faculties: EnrollmentKPIOption[];
  majors: EnrollmentKPIOption[];
  degrees: EnrollmentKPIOption[];
  filters: {
    termId: number | null; facultyId: number | null; majorId: number | null;
    degreeLevelId: number | null; status: string | null;
  };
  termLabel: string;
  activeFilterCount: number;
  loadError: boolean;
  truncated: boolean;
  maxRows: number;
  summary: {
    total: number; registered: number; finalized: number; pendingCouncil: number;
    waitlisted: number; dropped: number; other: number; activeSeats: number;
    uniqueStudents: number; uniqueOfferings: number; totalUnits: number;
  };
  table: Array<{
    key: string; facultyId: number | null; facultyName: string;
    majorId: number | null; majorName: string;
    degreeLevelId: number | null; degreeTitle: string;
    total: number; registered: number; finalized: number; pendingCouncil: number;
    waitlisted: number; dropped: number; other: number; activeSeats: number;
    students: number; offerings: number; units: number;
  }>;
  statusBreakdown: Array<{ status: string; label: string; count: number }>;
};

export async function getEnrollmentKPI(params: URLSearchParams): Promise<EnrollmentKPIData> {
  const q = params.toString();
  const res = await apiGet<{ ok: boolean; data: EnrollmentKPIData }>(
    `/admin/reports/enrollment-kpi${q ? `?${q}` : ''}`);
  return res.data;
}

// ── Exam day board ──

export type ExamDayData = {
  dateText: string;
  validDate: boolean;
  isAdmin: boolean;
  filters: { q: string; slot: string; only: string; load: string };
  hasFilter: boolean;
  anyData: boolean;
  hallSlots: string[];
  onlineSlots: string[];
  hallRows: Array<{
    id: number; startTime: string; endTime: string; course: string;
    code: string | null; groupNumber: number; professors: string;
    room: string | null; enrolled: number;
  }>;
  onlineRows: Array<{
    id: number; title: string; status: string; statusLabel: string;
    startTime: string; endTime: string; ended: boolean; course: string;
    code: string | null; groupNumber: number; professors: string;
    questions: number; enrolled: number; present: number; absent: number;
  }>;
  hallTotal: number;
  onlineTotal: number;
};

export async function getExamDay(params: URLSearchParams): Promise<ExamDayData> {
  const q = params.toString();
  const res = await apiGet<{ ok: boolean; data: ExamDayData }>(
    `/admin/exam-day${q ? `?${q}` : ''}`);
  return res.data;
}

export async function removeExamAbsentees(
  examId: number, resolution: string,
): Promise<{ message: string }> {
  const res = await apiPost<{ ok: boolean; data: { message: string } }>(
    '/admin/exam-day/remove-absentees', { examId, resolution });
  return res.data;
}

// ── Enrollment integrity ──

export type IntegrityDuplicateGroup = {
  key: string; studentId: number; studentCode: string | null; studentName: string;
  termId: number; termCode: string; courseId: number; courseCode: string;
  courseTitle: string; keepReason: string;
  rows: Array<{
    enrollmentId: number; offeringId: number; groupNumber: number | null;
    status: string; gradeValue: number | null; registeredAt: string | null; keep: boolean;
  }>;
};
export type EnrollmentIntegrityData = {
  noUniversity: boolean;
  universityName: string;
  scopeTermCode: string | null;
  kpi: { driftOfferings: number; totalDrift: number; duplicateGroups: number; extraRows: number };
  drift: Array<{
    offeringId: number; stored: number; computed: number;
    courseCode: string | null; courseTitle: string | null;
    groupNumber: number | null; termId: number; termCode: string | null;
    capacity: number | null;
  }>;
  duplicates: IntegrityDuplicateGroup[];
  terms: Array<{ id: number; termCode: string }>;
};

export async function getEnrollmentIntegrity(): Promise<EnrollmentIntegrityData> {
  const res = await apiGet<{ ok: boolean; data: EnrollmentIntegrityData }>('/admin/enrollment-integrity');
  return res.data;
}

export async function previewDuplicateCleanup(): Promise<{
  groups: number; rowsToDrop: number; sample: IntegrityDuplicateGroup[];
}> {
  const res = await apiPost<{ ok: boolean; data: {
    groups: number; rowsToDrop: number; sample: IntegrityDuplicateGroup[];
  } }>('/admin/enrollment-integrity/preview-duplicates', {});
  return res.data;
}

export async function applyDuplicateCleanup(): Promise<{
  groups: number; rowsDropped: number; offeringsRecounted: number;
}> {
  const res = await apiPost<{ ok: boolean; data: {
    groups: number; rowsDropped: number; offeringsRecounted: number;
  } }>('/admin/enrollment-integrity/apply-duplicates', { confirm: true });
  return res.data;
}

export async function fixOfferingDrift(): Promise<{ offerings: number; driftBefore: number }> {
  const res = await apiPost<{ ok: boolean; data: { offerings: number; driftBefore: number } }>(
    '/admin/enrollment-integrity/fix-drift', {});
  return res.data;
}

export async function fixTermDrift(termId: number): Promise<{ termId: number; updated: number }> {
  const res = await apiPost<{ ok: boolean; data: { termId: number; updated: number } }>(
    '/admin/enrollment-integrity/fix-term', { termId });
  return res.data;
}

// ── Attendance list ──

export type AttendanceListData = {
  terms: Array<{ id: number; title: string; isCurrent: number | null }>;
  offerings: Array<{
    id: number; displayTitle: string; codes: string; groupNumber: number | null;
    faculty: string; department: string; profs: string; profCodes: string; mergedCount: number;
  }>;
  selectedTerm: number | null;
  selectedCid: number | null;
  photos: boolean;
  sortKey: string;
  termTitle: string;
  chosen: {
    primaryId: number; merged: boolean; memberIds: number[]; title: string;
    displayTitle: string; codes: string; groupNumber: number | null;
    faculty: string; department: string; profs: string; profCodes: string;
  } | null;
  columns: Array<{ key: string; sessionNo: number | null; sessionDate: string; isMakeUp: boolean }>;
  roster: Array<{
    studentId: number; studentCode: string | null; userId: number;
    firstName: string | null; lastName: string | null; hasPhoto: boolean;
  }>;
  universityTitle: string;
  universityLogoUrl: string;
  issuer: PrintIssuer | null;
  todayJalali: string;
};

export async function getAttendanceList(params: URLSearchParams): Promise<AttendanceListData> {
  const q = params.toString();
  const res = await apiGet<{ ok: boolean; data: AttendanceListData }>(
    `/admin/attendance-list${q ? `?${q}` : ''}`);
  return res.data;
}

// ── Advanced search ──

export type AdvancedSearchOption = {
  id: number; name?: string; title?: string; termCode?: string;
  facultyId?: number | null; degreeLevelId?: number | null;
};
export type AdvancedSearchData = {
  noUniversity: boolean;
  universityTitle: string;
  entity: string;
  q: string;
  name: string;
  code: string;
  facultyId: number | null;
  majorId: number | null;
  degreeId: number | null;
  termId: number | null;
  status: string;
  page: number;
  maxPage: number;
  hasMore: boolean;
  invalidScopeFilter: boolean;
  queryError: boolean;
  activeNidMasked: string;
  faculties: AdvancedSearchOption[];
  majors: AdvancedSearchOption[];
  degrees: AdvancedSearchOption[];
  terms: AdvancedSearchOption[];
  students: Array<{
    id: number; studentCode: string; fullName: string; nationalCodeMasked: string;
    majorName: string | null; facultyName: string | null; degreeTitle: string | null;
    entryYear: number; status: string; statusLabel: string;
  }>;
  courses: Array<{
    id: number; code: string; title: string; degreeTitle: string | null;
    facultyName: string | null; departmentName: string | null;
    units: string | null; isActive: number | null;
  }>;
  professors: Array<{
    id: number; staffCode: string; personnelNo: string | null; fullName: string;
    nationalCodeMasked: string; academicRank: string | null; degree: string | null;
    fieldMain: string | null; facultyName: string | null;
    departmentName: string | null; isActive: number | null;
  }>;
};

export async function getAdvancedSearch(params: URLSearchParams): Promise<AdvancedSearchData> {
  const q = params.toString();
  const res = await apiGet<{ ok: boolean; data: AdvancedSearchData }>(
    `/admin/search${q ? `?${q}` : ''}`);
  return res.data;
}

export async function setSearchNationalIdFilter(
  nationalId: string, clear = false,
): Promise<{ activeNidMasked: string }> {
  const res = await apiPost<{ ok: boolean; data: { activeNidMasked: string } }>(
    '/admin/search/national-id', { nationalId, clear });
  return res.data;
}


// ── Student-card designs ──

export type CardSignature = { show: boolean; title: string; imageUrl: string; mm: number };
export type CardFrontDesign = {
  template: 'CLASSIC' | 'MODERN' | 'MINIMAL';
  accent: string; header: string; footer: string; fields: string[];
  showPhoto: boolean; showQr: boolean; showLogo: boolean;
  logoPos: 'start' | 'center' | 'end'; logoMm: number;
  widthMm: number; heightMm: number; bgUrl: string; bgOverlay: number;
  signature: CardSignature;
};
export type CardBackDesign = {
  enabled: boolean; header: string; body: string; accent: string;
  bgUrl: string; bgOverlay: number; showQr: boolean; signature: CardSignature;
};
export type SavedCardDesign = {
  id: string; title: string; front: CardFrontDesign; back: CardBackDesign; updatedAt: string;
};
export type CardSampleData = {
  firstName: string | null; lastName: string | null; studentCode: string | null;
  nationalCode: string | null; majorName: string | null; degreeTitle: string | null;
  entryYear: number | null; status: string | null; validUntil: string | null;
  uniTitle: string | null; logoUrl: string | null; photoUserId: number | null;
  hasPhoto: boolean; qrSvg: string | null;
};
export type CardDesignPageData = {
  notPlatformAdmin: boolean;
  designs: SavedCardDesign[];
  defaultId: string;
  sample: CardSampleData | null;
};
export type CardDesignActionResult = {
  ok: boolean; message: string; id?: string; design?: SavedCardDesign;
};

export async function getCardDesignPage(): Promise<CardDesignPageData> {
  const res = await apiGet<{ ok: boolean; data: CardDesignPageData }>('/admin/student-cards/design');
  return res.data;
}

export async function saveCardDesign(input: {
  id?: string; title: string; front: CardFrontDesign; back: CardBackDesign; makeDefault?: boolean;
}): Promise<CardDesignActionResult> {
  const res = await apiPost<{ ok: boolean; data: CardDesignActionResult }>(
    '/admin/student-cards/design/save', input);
  return res.data;
}

export async function deleteCardDesign(id: string): Promise<CardDesignActionResult> {
  const res = await apiPost<{ ok: boolean; data: CardDesignActionResult }>(
    '/admin/student-cards/design/delete', { id });
  return res.data;
}

export async function setDefaultCardDesign(id: string): Promise<CardDesignActionResult> {
  const res = await apiPost<{ ok: boolean; data: CardDesignActionResult }>(
    '/admin/student-cards/design/default', { id });
  return res.data;
}

export async function uploadCardAsset(
  file: File, kind: string,
): Promise<{ ok: boolean; message: string; url?: string }> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('kind', kind);
  const res = await fetch('/api/v2/admin/student-cards/design/upload', {
    method: 'POST', body: fd, credentials: 'same-origin',
  });
  const data = await res.json().catch(() => null) as
    { ok?: boolean; data?: { ok: boolean; message: string; url?: string }; error?: string } | null;
  if (data?.data) return data.data;
  return { ok: false, message: data?.error || 'بارگذاری تصویر ناموفق بود.' };
}
