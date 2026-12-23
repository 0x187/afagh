// ═══ Term-plan templates (0146) client — port of
// admin/curriculum/actions/term-plan.ts ═══
import { apiGet, apiPost } from './api';

export type TranscriptPlanCandidate = {
  studentId: number; studentCode: string; fullName: string; entryYear: number;
  entryTerm: number | null; status: string; passedChartCourses: number;
  totalChartCourses: number; coveragePercent: number; gpa: number | null;
};

export type TranscriptPlanItem = {
  courseId: number; courseCode: string; courseTitle: string; units: number;
  roleType: string; proposedSemester: number | null; sourceTermCode: string | null;
  sourceCourseCode: string | null; viaEquivalence: boolean; warnings: string[];
};

export type TranscriptPlanProposal = {
  candidate: TranscriptPlanCandidate;
  items: TranscriptPlanItem[];
  unmapped: TranscriptPlanItem[];
  coveragePercent: number;
};

export type TermPlanTemplateItem = {
  courseId: number; semester: number | null;
  sourceTermCode?: string | null; note?: string | null;
};

export type TermPlanTemplate = {
  id: number; curriculumVersionId: number; majorId: number; degreeLevelId: number;
  entryYearFrom: number | null; entryYearTo: number | null;
  entryTermFrom: number | null; entryTermTo: number | null;
  title: string; sourceType: string; sourceStudentId: number | null;
  coveragePercent: number | null; items: TermPlanTemplateItem[];
  createdByUserId: number | null; createdAt: string | null; universityId: number | null;
};

export type EquivalenceGap = {
  type: 'MISSING_EQ_CODE' | 'POSSIBLE_EQUIVALENT';
  courseCode: string; title: string; detail: string;
};

export type TermPlanBoardOffering = {
  id: number; courseId: number; groupNumber: number; capacity: number;
  enrolledCount: number; targetDegreeLevelId: number | null; targetMajorId: number | null;
  entryYearStart: number | null; entryYearEnd: number | null;
  entryTermStart: number | null; entryTermEnd: number | null;
};

export type TermPlanBoardRow = {
  courseId: number; code: string; title: string; units: number; roleType: string;
  recommendedSemester: number | null; offerings: TermPlanBoardOffering[];
};

export type TermPlanBoardVersion = {
  id: number; planningMode: string; versionCode: string; title: string;
  majorId: number; degreeLevelId: number; entryYearFrom: number; entryYearTo: number | null;
};

const base = '/admin/curriculum/term-plan';

export async function listTranscriptPlanCandidates(versionId: number): Promise<TranscriptPlanCandidate[]> {
  const res = await apiGet<{ ok: boolean; candidates: TranscriptPlanCandidate[] }>(`${base}/candidates?versionId=${versionId}`);
  return res.candidates;
}

export async function buildTranscriptPlanProposal(versionId: number, studentId: number): Promise<TranscriptPlanProposal> {
  const res = await apiGet<{ ok: boolean; proposal: TranscriptPlanProposal }>(`${base}/proposal?versionId=${versionId}&studentId=${studentId}`);
  return res.proposal;
}

export async function saveTermPlanTemplate(input: {
  versionId: number; title: string; sourceType: 'MANUAL' | 'GRADUATE_TRANSCRIPT';
  sourceStudentId?: number | null; coveragePercent?: number | null; items: TermPlanTemplateItem[];
}): Promise<number> {
  const res = await apiPost<{ ok: boolean; id: number }>(`${base}/templates`, input);
  return res.id;
}

export async function listTermPlanTemplates(versionId: number): Promise<TermPlanTemplate[]> {
  const res = await apiGet<{ ok: boolean; templates: TermPlanTemplate[] }>(`${base}/templates?versionId=${versionId}`);
  return res.templates;
}

export async function getEquivalenceGaps(versionId: number): Promise<EquivalenceGap[]> {
  const res = await apiGet<{ ok: boolean; gaps: EquivalenceGap[] }>(`${base}/equivalence-gaps?versionId=${versionId}`);
  return res.gaps;
}

export type TargetedOfferingInput = {
  groupNumber?: number; capacity?: number;
  targetMajorId?: number | null; targetDegreeLevelId?: number | null;
  entryYearStart?: number | null; entryYearEnd?: number | null;
  entryTermStart?: number | null; entryTermEnd?: number | null;
};

export async function createTargetedOffering(input: TargetedOfferingInput & {
  versionId: number; termId: number; courseId: number;
}): Promise<number> {
  const res = await apiPost<{ ok: boolean; id: number }>(`${base}/offerings`, input);
  return res.id;
}

export async function updateTargetedOffering(input: TargetedOfferingInput & { offeringId: number }): Promise<void> {
  await apiPost<{ ok: boolean }>(`${base}/offerings/update`, input);
}

export async function getTermPlanBoard(versionId: number, termId: number): Promise<{
  version: TermPlanBoardVersion; rows: TermPlanBoardRow[];
}> {
  const res = await apiGet<{ ok: boolean; version: TermPlanBoardVersion; rows: TermPlanBoardRow[] }>(
    `${base}/board?versionId=${versionId}&termId=${termId}`,
  );
  return { version: res.version, rows: res.rows };
}
