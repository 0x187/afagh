'use server';

import {
  listVisibleVirtualRecordings,
  openVisibleVirtualRecording,
  type VirtualRecordingSafeRow,
} from '@/lib/virtual-class-recordings';

export async function listMyVirtualRecordingsAction(): Promise<
  { ok: true; rows: VirtualRecordingSafeRow[] } | { ok: false; error: string }
> {
  return listVisibleVirtualRecordings();
}

export async function listClassroomVirtualRecordingsAction(
  classroomId: number,
): Promise<{ ok: true; rows: VirtualRecordingSafeRow[] } | { ok: false; error: string }> {
  return listVisibleVirtualRecordings({ classroomId });
}

export async function openVirtualRecordingAction(
  recordingId: number,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  return openVisibleVirtualRecording(recordingId);
}
