// Complete curriculum-version editing client.
import { apiDelete, apiGet, apiPost } from './api';
import type { CurriculumLogicNode } from './curriculum-edit-core';
import type { GradeStatusCodeItem } from './grade-codes-api';

export type CurriculumEditMeta = {
  id: number;
  majorId: number;
  majorName: string;
  degreeLevelId: number;
  trackId: number | null;
  versionCode: string;
  title: string;
  status: string;
  catalogKind: string;
  entryYearFrom: number;
  entryYearTo: number | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  totalRequiredUnits: number;
  maxUnitsPerTerm: number | null;
  minRoleUnits: Record<string, number>;
  courseCount: number;
  ruleCount: number;
  approvalCount: number;
  studentGrantCount: number;
  canDelete: boolean;
  deleteBlockReason?: string;
};

export type CurriculumEditCourse = {
  courseId: number;
  code: string;
  title: string;
  courseType: string | null;
  units: number;
  roleType: string;
  isRequired: number;
  isElective: number;
  isGraduationRequired: number;
  recommendedSemester: number | null;
  minGrade: number | null;
  autoCorequisiteAllowed: number;
  passGradeStatusCode: string | null;
  failGradeStatusCode: string | null;
};

export type CurriculumEditRule = {
  courseId: number;
  ruleType: string;
  logicTree: CurriculumLogicNode | null;
  error?: string;
};

export type CurriculumEditData = {
  version: CurriculumEditMeta;
  courses: CurriculumEditCourse[];
  rules: CurriculumEditRule[];
  tracks: { id: number; title: string; code: string | null }[];
  gradeCodes: GradeStatusCodeItem[];
};

export type CurriculumEditAddInput = {
  courseId: number;
  roleType?: string;
  recommendedSemester?: number | null;
  isRequired?: number;
  isElective?: number;
  isGraduationRequired?: number;
  minGrade?: number | null;
  autoCorequisiteAllowed?: number;
  passGradeStatusCode?: string | null;
  failGradeStatusCode?: string | null;
};

export type CurriculumEditAddResult = {
  added: number;
  skipped: number[];
  message: string;
};

export type CurriculumEditRulesInput = {
  courseId: number;
  prereq?: CurriculumLogicNode | null;
  coreq?: CurriculumLogicNode | null;
  minGrade?: number | null;
  passGradeStatusCode?: string | null;
  failGradeStatusCode?: string | null;
};

export const getCurriculumEditData = (versionId: number) =>
  apiGet<{ ok: boolean; data: CurriculumEditData }>(`/admin/curriculum/versions/${versionId}/edit`).then((r) => r.data);

export const updateCurriculumEditMeta = (versionId: number, patch: Record<string, unknown>) =>
  apiPost<{ ok: boolean; data: CurriculumEditMeta }>(`/admin/curriculum/versions/${versionId}/edit/meta`, patch).then((r) => r.data);

export type UndoableTransfer = {
  id: number;
  versionCode: string;
  title: string;
  majorName: string;
  sourceNote: string | null;
  createdAt: string | null;
  courseCount: number;
};

export const listUndoableTransfers = () =>
  apiGet<{ ok: boolean; data: UndoableTransfer[] }>('/admin/curriculum/undoable-transfers').then((r) => r.data);

export const deleteCurriculumEditVersion = (versionId: number) =>
  apiDelete<{ ok: boolean; data: { message: string; versionCode: string; title: string; courses: number; rules: number } }>(
    `/admin/curriculum/versions/${versionId}/edit`,
  ).then((r) => r.data);

export const addCurriculumEditCourse = (versionId: number, input: CurriculumEditAddInput) =>
  apiPost<{ ok: boolean; data: CurriculumEditAddResult }>(
    `/admin/curriculum/versions/${versionId}/edit/courses/add`,
    input,
  ).then((r) => r.data);

export const bulkAddCurriculumEditCourses = (versionId: number, items: CurriculumEditAddInput[]) =>
  apiPost<{ ok: boolean; data: CurriculumEditAddResult }>(
    `/admin/curriculum/versions/${versionId}/edit/courses/bulk`,
    { items },
  ).then((r) => r.data);

export const saveCurriculumEditRules = (versionId: number, input: CurriculumEditRulesInput) =>
  apiPost<{ ok: boolean; data: { courseId: number; prereq: CurriculumLogicNode | null; coreq: CurriculumLogicNode | null; message: string } }>(
    `/admin/curriculum/versions/${versionId}/edit/rules`,
    input,
  ).then((r) => r.data);

export const syncCurriculumEditRequisites = (versionId: number, overwrite: boolean) =>
  apiPost<{
    ok: boolean;
    data: {
      coursesScanned: number;
      prereqWritten: number;
      coreqWritten: number;
      skippedExisting: number;
      unknownCodes: string[];
      message: string;
    };
  }>(`/admin/curriculum/versions/${versionId}/edit/rules/sync`, { overwrite }).then((r) => r.data);
