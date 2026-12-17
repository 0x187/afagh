import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  process_definitions,
  request_policies,
  student_requests,
  students,
} from '@/db/schema';
import {
  DEFAULT_REQUEST_POLICY,
  rowToRequestPolicy,
  validateRequestPolicyInput,
  extractRequestedUnits,
  extractMessageLength,
  type RequestPolicy,
} from '@/lib/request-policy-core';

export {
  DEFAULT_REQUEST_POLICY,
  rowToRequestPolicy,
  validateRequestPolicyInput,
  extractRequestedUnits,
  extractMessageLength,
};
export type { RequestPolicy };

export async function getRequestPolicyForProcess(params: {
  universityId: number;
  processId: number;
}): Promise<(RequestPolicy & { id: number; processId: number; universityId: number }) | null> {
  const [row] = await db
    .select()
    .from(request_policies)
    .where(and(eq(request_policies.universityId, params.universityId), eq(request_policies.processId, params.processId)))
    .limit(1);
  if (!row) return null;
  return { id: row.id, processId: row.processId, universityId: row.universityId, ...rowToRequestPolicy(row) };
}

export async function listRequestPoliciesForUniversity(universityId: number) {
  const rows = await db
    .select()
    .from(request_policies)
    .where(eq(request_policies.universityId, universityId));
  return rows.map((r) => ({ id: r.id, processId: r.processId, universityId: r.universityId, ...rowToRequestPolicy(r) }));
}

export async function resolveRequestPolicy(params: {
  universityId: number | null;
  processId: number;
}): Promise<RequestPolicy | null> {
  if (!params.universityId) return null;
  const found = await getRequestPolicyForProcess({ universityId: params.universityId, processId: params.processId });
  if (!found) return null;
  if (!found.isActive) return null;
  return found;
}

export type PolicyCheckContext = {
  universityId: number | null;
  processId: number;
  processCode: string;
  studentId: number;
  /** units requested by this submission (if applicable) */
  requestedUnits?: number | null;
  /** SMS/message length relevant to this submission (if applicable) */
  messageLength?: number | null;
  now?: Date;
};

export type PolicyCheckResult = { ok: true } | { ok: false; error: string; code: string };

/**
 * Enforces configured policy for a request submission.
 * Default (no policy row / inactive policy) => allow.
 */
export async function assertRequestPolicyForSubmit(ctx: PolicyCheckContext): Promise<PolicyCheckResult> {
  if (!ctx.universityId) return { ok: true };
  const policy = await resolveRequestPolicy({ universityId: ctx.universityId, processId: ctx.processId });
  if (!policy) return { ok: true };

  const now = ctx.now ?? new Date();

  if (policy.windowStartAt) {
    const start = new Date(policy.windowStartAt);
    if (!Number.isNaN(start.getTime()) && now < start) {
      return { ok: false, code: 'WINDOW_NOT_STARTED', error: 'بازۀ زمانی ثبت این درخواست هنوز شروع نشده است.' };
    }
  }
  if (policy.windowEndAt) {
    const end = new Date(policy.windowEndAt);
    if (!Number.isNaN(end.getTime()) && now > end) {
      return { ok: false, code: 'WINDOW_ENDED', error: 'بازۀ زمانی ثبت این درخواست پایان یافته است.' };
    }
  }

  // Student context for term/semester/count checks
  const [stu] = await db
    .select({ id: students.id, currentTermNo: students.currentTermNo, universityId: students.universityId })
    .from(students)
    .where(eq(students.id, ctx.studentId))
    .limit(1);

  if (policy.maxSemesters != null) {
    const termNo = Number(stu?.currentTermNo ?? 0);
    if (termNo > 0 && termNo > policy.maxSemesters) {
      return { ok: false, code: 'MAX_SEMESTERS', error: `ثبت این درخواست برای نیمسال ${termNo} مجاز نیست (حداکثر نیمسال مجاز: ${policy.maxSemesters}).` };
    }
  }

  if (policy.maxUnits != null && ctx.requestedUnits != null && ctx.requestedUnits > policy.maxUnits) {
    return { ok: false, code: 'MAX_UNITS', error: `تعداد واحد درخواستی (${ctx.requestedUnits}) بیش از سقف مجاز (${policy.maxUnits}) است.` };
  }

  if (policy.smsMaxLength != null && ctx.messageLength != null && ctx.messageLength > policy.smsMaxLength) {
    return { ok: false, code: 'SMS_LENGTH', error: `طول پیام (${ctx.messageLength}) بیش از سقف مجاز (${policy.smsMaxLength} کاراکتر) است.` };
  }

  if (policy.preventDuplicateOpen) {
    const [dup] = await db
      .select({ id: student_requests.id })
      .from(student_requests)
      .where(and(
        eq(student_requests.studentId, ctx.studentId),
        eq(student_requests.processId, ctx.processId),
        inArray(student_requests.status, ['SUBMITTED', 'IN_REVIEW', 'RETURNED']),
      ))
      .limit(1);
    if (dup) {
      return { ok: false, code: 'DUPLICATE_OPEN', error: 'شما یک درخواست باز (در جریان) برای این فرآیند دارید. پس از تعیین تکلیف آن می‌توانید درخواست جدید ثبت کنید.' };
    }
  }

  if (policy.maxCountPerTerm != null) {
    const [currentTerm] = await db
      .select({ id: academic_terms.id, startDate: academic_terms.startDate, endDate: academic_terms.endDate })
      .from(academic_terms)
      .where(and(eq(academic_terms.isCurrent, 1), ctx.universityId ? eq(academic_terms.universityId, ctx.universityId) : sql`1=1`))
      .limit(1);
    if (currentTerm) {
      const termConds = [
        eq(student_requests.studentId, ctx.studentId),
        eq(student_requests.processId, ctx.processId),
        // شمارش درخواست‌های غیرلغوشده در بازهٔ ترم جاری
        inArray(student_requests.status, ['SUBMITTED', 'IN_REVIEW', 'RETURNED', 'APPROVED', 'READY_TO_PRINT']),
      ];
      if (currentTerm.startDate) termConds.push(sql`${student_requests.createdAt} >= ${currentTerm.startDate}`);
      if (currentTerm.endDate) termConds.push(sql`${student_requests.createdAt} <= ${currentTerm.endDate}`);
      const [cnt] = await db
        .select({ n: sql<string>`count(*)` })
        .from(student_requests)
        .where(and(...termConds));
      const n = Number(cnt?.n ?? 0);
      if (n >= policy.maxCountPerTerm) {
        return { ok: false, code: 'MAX_COUNT_PER_TERM', error: `سقف تعداد درخواست این فرآیند در ترم جاری (${policy.maxCountPerTerm}) تکمیل شده است.` };
      }
    }
  }

  if (policy.prereqProcessCode) {
    const [prereqProc] = await db
      .select({ id: process_definitions.id, title: process_definitions.title })
      .from(process_definitions)
      .where(eq(process_definitions.code, policy.prereqProcessCode))
      .limit(1);
    if (!prereqProc) {
      return { ok: false, code: 'PREREQ_NOT_FOUND', error: `فرآیند پیش‌نیاز (${policy.prereqProcessCode}) در سامانه تعریف نشده است.` };
    }
    const [okRow] = await db
      .select({ id: student_requests.id })
      .from(student_requests)
      .where(and(
        eq(student_requests.studentId, ctx.studentId),
        eq(student_requests.processId, prereqProc.id),
        eq(student_requests.status, 'APPROVED'),
      ))
      .limit(1);
    if (!okRow) {
      return { ok: false, code: 'PREREQ_MISSING', error: `برای ثبت این درخواست باید ابتدا فرآیند «${prereqProc.title}» با وضعیت تأیید نهایی داشته باشید.` };
    }
  }

  return { ok: true };
}
