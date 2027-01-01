// Exam planning, room grants, schedule models and scheduling tabs client.
import { apiGet, apiPost } from './api';

export type ExamZoning = {
  termId: number;
  globalStart: string;
  globalEnd: string;
  generalStart: string;
  generalEnd: string;
  specializedStart: string;
  specializedEnd: string;
};

export type ExamSlot = { date: string; startTime: string; endTime: string };
export type ExamSlotTime = { startTime: string; endTime: string };

export type ExamPlanningHall = {
  id: number;
  name: string;
  capacity: number;
  buildingName: string | null;
};

export type ExamPlanningOffering = {
  offeringId: number;
  courseId: number;
  code: string;
  title: string;
  groupNumber: number;
  enrolledCount: number;
  courseType: string | null;
  degreeTitle: string | null;
  level: 'UNDERGRADUATE' | 'POSTGRADUATE' | string;
  nature: 'GENERAL_SHARED' | 'SPECIALIZED' | string;
  workingClass: boolean;
  clusterId: number | null;
  clusterTitle: string | null;
  allowedStart?: string;
  allowedEnd?: string;
  slot: ExamSlot | null;
};

export type ExamCapacityRadarRow = {
  date: string;
  startTime: string;
  endTime: string;
  demand: number;
  capacity: number;
  remaining: number;
  overflow: boolean;
  offeringCount: number;
};

export type ExamPlanningCluster = {
  clusterId: number;
  title: string;
  isGeneralService: boolean;
  offeringCount: number;
  courseCount: number;
  demand: number;
  offeringIds: number[];
  slots: ExamSlot[];
  scheduledSlot: ExamSlot | null;
  homogeneous: boolean;
};

export type ExamPlanningData = {
  termId: number;
  termTitle: string;
  zoning: ExamZoning | null;
  halls: ExamPlanningHall[];
  totalCapacity: number;
  offerings: ExamPlanningOffering[];
  radar: ExamCapacityRadarRow[];
  clusters: ExamPlanningCluster[];
  standardShifts: ExamSlotTime[];
};

export type ExamSlotSuggestion = ExamSlot & {
  score: number;
  reasons: string[];
  booked: number;
  demand: number;
  capacity: number;
  remaining: number;
};

export type ExamScheduleInput = {
  termId: number;
  offeringId?: number;
  clusterId?: number;
  date: string;
  startTime: string;
  endTime: string;
};

export type ExamSplitOption = {
  shifts: number;
  demandPerShift: number;
  capacityPerShift: number;
};

export type ExamScheduleResult = {
  ok: boolean;
  status: string;
  message: string;
  slot: ExamSlot;
  offeringIds: number[];
  demand: number;
  bookedOthers: number;
  capacity: number;
  remaining: number;
  splitOptions: ExamSplitOption[];
};

export type SchedulingRoomGrant = {
  id: number;
  termId: number;
  classroomId: number;
  classroomName: string;
  shift: 'MORNING' | 'AFTERNOON' | string;
  ownerDepartmentId: number;
  ownerName: string;
  status: 'ALLOCATED' | 'RELEASED' | string;
  releasedAt: string | null;
};

export type SchedulingRoomGrantsData = {
  termId: number;
  grants: SchedulingRoomGrant[];
  allocatedRoomIds: number[];
  isDept: boolean;
  canEdit: boolean;
};

export type SchedulingRoomGrantInput = {
  termId: number;
  classroomId: number;
  departmentId: number;
  shift?: string;
  shifts?: string[];
};

export type SchedulingTabsData = {
  termId: number;
  termCalendar: {
    id: number;
    title: string;
    code: string;
    startDate: string | null;
    endDate: string | null;
    classStartDate: string | null;
    classEndDate: string | null;
    examStartDate: string | null;
    examEndDate: string | null;
    startJalali: string | null;
    endJalali: string | null;
    classStartJalali: string | null;
    classEndJalali: string | null;
    examStartJalali: string | null;
    examEndJalali: string | null;
    weeksCount: number | null;
  };
  faculties: { id: number; name: string; code: string | null; activeStudents: number }[];
  departments: {
    id: number; name: string; code: string | null; facultyId: number | null;
    facultyName: string | null; isActive: boolean;
  }[];
  classrooms: {
    id: number; name: string; code: string | null; capacity: number;
    buildingName: string | null; floor: string | null; roomType: string | null;
    facultyId: number | null; facultyName: string | null;
    departmentId: number | null; departmentName: string | null;
    isActive: boolean; facultyStudents: number;
  }[];
  professors: {
    id: number; name: string; staffCode: string | null; academicRank: string | null;
    departmentId: number | null; departmentName: string | null; facultyId: number | null;
    employmentType: string | null; cooperationType: string | null; defaultMaxUnits: number;
  }[];
  approvedOfferings: {
    offeringId: number; courseId: number; code: string; title: string; units: number;
    groupNumber: number; professorId: number | null; professorName: string;
    capacity: number; enrolledCount: number; dayOfWeek: number | null;
    startTime: string; endTime: string; roomId: number | null; roomName: string;
    buildingName: string; programId: number | null; programTitle: string;
    programIds: number[]; cohortTitle: string; cohortMerged: boolean; weekType: string;
    ownerDepartmentId: number | null; courseDeptId: number | null;
  }[];
  availabilities: {
    staffId: number; termId: number | null; dayOfWeek: number;
    startTime: string; endTime: string; status: string;
  }[];
  programs: {
    id: number; name: string; code: string | null; departmentId: number | null;
    facultyId: number | null; degreeTitle: string | null;
  }[];
  roomGrants: SchedulingRoomGrant[];
  allocatedRoomIds: number[];
  timeSlots: { id: number; label: string; startTime: string; endTime: string; isBreak: boolean }[];
  capabilities: {
    isDept: boolean;
    canEditRoomGrants: boolean;
    canPreviewModels: boolean;
    canApplyModels: boolean;
    canApplyCompact: boolean;
    canGenerateSessions: boolean;
    canEditTermCalendar: boolean;
  };
};

export type ScheduleModelAssignment = {
  offeringId: number;
  courseId: number;
  code: string;
  title: string;
  professorId: number;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  classroomId: number;
  classroomName: string;
  roomCapacity: number;
  capacity: number;
  score: number;
  reasons: string[];
  preferred: boolean;
};

export type ScheduleModelPreview = {
  model: string;
  title: string;
  description: string;
  days: number;
  sessions: number;
  unassigned: number;
  conflicts: number;
  profFit: number;
  roomFit: number;
  sample: ScheduleModelAssignment[];
  canApply: boolean;
};

export type ScheduleModelsPreviewData = {
  termId: number;
  programId: number | null;
  demandCount: number;
  models: ScheduleModelPreview[];
};

export type ScheduleModelApplyResult = {
  model: string;
  applied: number;
  skipped: number;
  errors: string[];
  assignments: ScheduleModelAssignment[];
  message: string;
};

export const getExamPlanning = (termId?: number) =>
  apiGet<{ ok: boolean; data: ExamPlanningData }>(
    `/admin/exams/planning${termId ? `?termId=${termId}` : ''}`,
  ).then((r) => r.data);

export const saveExamZoning = (input: ExamZoning) =>
  apiPost<{ ok: boolean; data: ExamZoning }>('/admin/exams/planning/zoning', input).then((r) => r.data);

export const getExamSlotSuggestions = (termId: number, offeringId: number) =>
  apiGet<{ ok: boolean; data: ExamSlotSuggestion[] }>(
    `/admin/exams/planning/suggestions?termId=${termId}&offeringId=${offeringId}`,
  ).then((r) => r.data);

export const scheduleExamOffering = (input: ExamScheduleInput) =>
  apiPost<{ ok: boolean; data: ExamScheduleResult }>('/admin/exams/planning/schedule', input).then((r) => r.data);

export const scheduleExamCluster = (input: ExamScheduleInput) =>
  apiPost<{ ok: boolean; data: ExamScheduleResult }>('/admin/exams/planning/cluster', input).then((r) => r.data);

export const getSchedulingRoomGrants = (termId: number) =>
  apiGet<{ ok: boolean; data: SchedulingRoomGrantsData }>(`/admin/scheduling/room-grants?termId=${termId}`).then((r) => r.data);

export const upsertSchedulingRoomGrant = (input: SchedulingRoomGrantInput) =>
  apiPost<{ ok: boolean; data: SchedulingRoomGrantsData }>('/admin/scheduling/room-grants/upsert', input).then((r) => r.data);

export const releaseSchedulingRoomShift = (input: SchedulingRoomGrantInput) =>
  apiPost<{ ok: boolean; data: SchedulingRoomGrantsData }>('/admin/scheduling/room-grants/release', input).then((r) => r.data);

export const borrowSchedulingRoomShift = (input: SchedulingRoomGrantInput) =>
  apiPost<{ ok: boolean; data: SchedulingRoomGrantsData }>('/admin/scheduling/room-grants/borrow', input).then((r) => r.data);

export const copySchedulingRoomGrantsFromPreviousTerm = (termId: number) =>
  apiPost<{ ok: boolean; data: { termId: number; previousTermId: number | null; copied: number; message: string } }>(
    '/admin/scheduling/room-grants/copy-previous',
    { termId },
  ).then((r) => r.data);

export const getSchedulingTabsData = (termId: number) =>
  apiGet<{ ok: boolean; data: SchedulingTabsData }>(`/admin/scheduling/tabs-data?termId=${termId}`).then((r) => r.data);

export const previewScheduleModels = (input: { termId: number; programId: number | null }) =>
  apiPost<{ ok: boolean; data: ScheduleModelsPreviewData }>('/admin/scheduling/models/preview', input).then((r) => r.data);

export const applyScheduleModel = (input: { termId: number; programId: number | null; model: string }) =>
  apiPost<{ ok: boolean; data: ScheduleModelApplyResult }>('/admin/scheduling/models/apply', input).then((r) => r.data);

export type ExamSeatSessionSummary = {
  sessionId: number;
  examDate: string;
  startTime: string;
  allocated: number;
  hallsUsed: number;
};

export type ExamSeatGenerationResult = {
  ok: boolean;
  termId: number;
  sessionCount: number;
  allocated: number;
  perSession: ExamSeatSessionSummary[];
  message: string;
};

export const generateExamSeatAllocations = (termId: number) =>
  apiPost<{ ok: boolean; data: ExamSeatGenerationResult }>('/admin/exams/planning/seats', { termId }).then((r) => r.data);

export type OfferingCohortMergeResult = {
  offeringId: number;
  merged: boolean;
  entryYearStart: number | null;
  entryYearEnd: number | null;
  cohortTitle: string;
  message: string;
};

export const setOfferingCohortMerge = (offeringId: number, merge: boolean) =>
  apiPost<{ ok: boolean; data: OfferingCohortMergeResult }>(
    '/admin/scheduling/offering-cohort-merge',
    { offeringId, merge },
  ).then((r) => r.data);

export type ExpertOverrideGrantResult = {
  termId: number;
  classroomId: number;
  shift: string;
  previousOwnerDepartmentId: number | null;
  toDepartmentId: number;
  grants: SchedulingRoomGrantsData;
  message: string;
};

export const expertOverrideGrant = (input: {
  termId: number;
  classroomId: number;
  shift: string;
  toDepartmentId: number;
}) =>
  apiPost<{ ok: boolean; data: ExpertOverrideGrantResult }>(
    '/admin/scheduling/room-grants/expert-override',
    input,
  ).then((r) => r.data);

export type SchedulingTermCalendar = SchedulingTabsData['termCalendar'];

export type SchedulingTermCalendarInput = {
  termId: number;
  classStartDate: string;
  classEndDate: string;
  examStartDate: string;
  examEndDate: string;
  weeksCount: number | null;
};

export const saveSchedulingTermCalendar = (input: SchedulingTermCalendarInput) =>
  apiPost<{ ok: boolean; data: SchedulingTermCalendar }>('/admin/scheduling/term-calendar', input).then((r) => r.data);
