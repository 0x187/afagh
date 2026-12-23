/**
 * Pure core for virtual-class access policy (no DB / no Next imports).
 * - Time-bound scoped join token (HMAC SHA-256) binding role+user+university+classroom.
 * - Recording visibility policy by role and ownership.
 * - Non-PII audit detail builders.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export type VirtualClassRole = 'ADMIN' | 'PROFESSOR' | 'STUDENT' | 'OTHER';

export type JoinTokenPayload = {
  classroomId: number;
  userId: number;
  role: 'PROFESSOR' | 'STUDENT';
  universityId: number | null;
  exp: number; // unix ms
};

export type JoinTokenVerifyResult =
  | { ok: true; payload: JoinTokenPayload }
  | { ok: false; reason: 'MALFORMED' | 'BAD_SIGNATURE' | 'EXPIRED' | 'SCOPE_MISMATCH' };

export type RecordingVisibilityInput = {
  role: VirtualClassRole;
  userUniversityId: number | null;
  classroomUniversityId: number | null;
  isClassProfessor?: boolean;
  isEnrolledStudent?: boolean;
};

const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url').toString('utf8');

function sigFor(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function canRoleJoinVirtualClass(role: string | null | undefined): role is 'PROFESSOR' | 'STUDENT' {
  return role === 'PROFESSOR' || role === 'STUDENT';
}

export function buildJoinToken(payload: JoinTokenPayload, secret: string): string {
  const data = b64u(JSON.stringify(payload));
  return `${data}.${sigFor(data, secret)}`;
}

export function verifyJoinToken(
  token: string | null | undefined,
  secret: string,
  nowMs: number,
  expected: { classroomId: number; userId: number; role: 'PROFESSOR' | 'STUDENT'; universityId?: number | null },
): JoinTokenVerifyResult {
  if (!token || typeof token !== 'string') return { ok: false, reason: 'MALFORMED' };
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return { ok: false, reason: 'MALFORMED' };
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const want = sigFor(data, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'BAD_SIGNATURE' };
  let payload: JoinTokenPayload;
  try {
    payload = JSON.parse(unb64u(data)) as JoinTokenPayload;
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }
  if (!Number.isInteger(payload.classroomId) || !Number.isInteger(payload.userId) || !Number.isFinite(payload.exp)) {
    return { ok: false, reason: 'MALFORMED' };
  }
  if (payload.exp <= nowMs) return { ok: false, reason: 'EXPIRED' };
  if (payload.classroomId !== expected.classroomId || payload.userId !== expected.userId || payload.role !== expected.role) {
    return { ok: false, reason: 'SCOPE_MISMATCH' };
  }
  if (expected.universityId !== undefined && (payload.universityId ?? null) !== (expected.universityId ?? null)) {
    return { ok: false, reason: 'SCOPE_MISMATCH' };
  }
  return { ok: true, payload };
}

export function computeJoinExpiry(nowMs: number, ttlMinutes: number): number {
  const minutes = Number.isFinite(ttlMinutes) ? Math.max(1, Math.min(180, Math.floor(ttlMinutes))) : 30;
  return nowMs + minutes * 60_000;
}

export function canViewVirtualRecording(input: RecordingVisibilityInput): boolean {
  const { role, userUniversityId, classroomUniversityId } = input;
  if (classroomUniversityId == null || userUniversityId == null) return false;
  if (classroomUniversityId !== userUniversityId) return false;
  if (role === 'ADMIN') return true;
  if (role === 'PROFESSOR') return !!input.isClassProfessor;
  if (role === 'STUDENT') return !!input.isEnrolledStudent;
  return false;
}

export function canViewVirtualClassroom(input: RecordingVisibilityInput): boolean {
  return canViewVirtualRecording(input);
}

export function normalizeVirtualEventType(v: unknown): 'JOIN' | 'VIEW_RECORDING' | null {
  return v === 'JOIN' || v === 'VIEW_RECORDING' ? v : null;
}

export function buildVirtualClassAuditDetails(input: {
  event: 'JOIN' | 'VIEW_RECORDING' | 'CREATE' | 'DELETE' | 'SYNC_STATUS' | 'SYNC_RECORDINGS';
  classroomId: number;
  offeringId?: number | null;
  universityId?: number | null;
  recordingId?: number | null;
  byRole?: string | null;
  success?: boolean;
  reason?: string | null;
}): Record<string, unknown> {
  return {
    event: input.event,
    classroomId: input.classroomId,
    ...(input.offeringId != null ? { offeringId: input.offeringId } : {}),
    ...(input.universityId != null ? { universityId: input.universityId } : {}),
    ...(input.recordingId != null ? { recordingId: input.recordingId } : {}),
    ...(input.byRole ? { byRole: input.byRole } : {}),
    ...(typeof input.success === 'boolean' ? { success: input.success } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  };
}

export function maskMeetingId(meetingId: string | null | undefined): string | null {
  if (!meetingId) return null;
  const s = String(meetingId);
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}***${s.slice(-2)}`;
}
