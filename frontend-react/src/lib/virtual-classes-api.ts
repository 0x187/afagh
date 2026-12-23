// ═══ Professor online classes + recordings client ═══
// Port of professor/virtual-classes (+ recordings for professor/student).
// Backend: VirtualClassesAPI (backend-go/internal/httpapi/virtual_classes.go).
// Joining a live class reuses the student join endpoint (role server-side).

import { apiGet, apiPost } from './api';

export type ProfVirtualClassroom = {
  id: number;
  meetingId: string;
  name: string;
  isRunning: boolean;
  participantCount: number;
  lastSyncedAt: string | null;
  lastRunningAt: string | null;
  recordingsCount: number;
};

export type ProfOfferingRow = {
  offeringId: number;
  memberOfferingIds: number[];
  termId: number | null;
  termTitle: string;
  courseCode: string;
  courseTitle: string;
  groupNumber: number;
  mergedGroupNumbers: number[] | null;
  enrolledCount: number;
  isOwner: boolean;
  classroom: ProfVirtualClassroom | null;
};

export type VirtualRecording = {
  id: number;
  classroomId: number;
  offeringId: number;
  sessionTitle: string;
  recordingUrl: string;
  durationMinutes: number;
  recordedAt: string | null;
  viewsCount: number;
};

export async function getProfVirtualOfferings(): Promise<ProfOfferingRow[]> {
  const res = await apiGet<{ ok: boolean; data: { rows: ProfOfferingRow[] } }>(
    '/professor/virtual-classes',
  );
  return res.data.rows ?? [];
}

export async function upsertVirtualClassroom(
  offeringId: number,
  meetingName: string,
): Promise<{ classroomId: number }> {
  const res = await apiPost<{ ok: boolean; classroomId: number }>(
    '/professor/virtual-classes/upsert',
    { offeringId, meetingName },
  );
  return { classroomId: res.classroomId };
}

export async function deleteVirtualClassroom(classroomId: number): Promise<void> {
  await apiPost('/professor/virtual-classes/delete', { classroomId });
}

export async function syncVirtualClassroomStatus(
  classroomId: number,
): Promise<{ updated: number }> {
  const res = await apiPost<{ ok: boolean; updated: number }>(
    '/professor/virtual-classes/sync-status',
    { classroomId },
  );
  return { updated: res.updated ?? 0 };
}

/** Join/start a live session — same endpoint the student page uses. */
export async function joinVirtualClass(meetingId: string): Promise<string> {
  const res = await apiPost<{ ok: boolean; url: string }>(
    '/student/virtual-classes/join',
    { meetingId },
  );
  return res.url;
}

export async function getMyVirtualRecordings(
  panel: 'professor' | 'student',
): Promise<VirtualRecording[]> {
  const res = await apiGet<{ ok: boolean; data: { rows: VirtualRecording[] } }>(
    `/${panel}/virtual-classes/recordings`,
  );
  return res.data.rows ?? [];
}

export async function openVirtualRecording(recordingId: number): Promise<string> {
  const res = await apiPost<{ ok: boolean; url: string }>(
    '/virtual-classes/recordings/open',
    { recordingId },
  );
  return res.url;
}
