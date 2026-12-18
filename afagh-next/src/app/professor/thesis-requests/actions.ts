'use server';

import { actionFail } from '@/lib/error-engine';
import { revalidatePath } from 'next/cache';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import {
  decideSupervisionRequest,
  editRequestTitleBySupervisor,
  listSupervisorInbox,
  returnSupervisionRequest,
} from '@/lib/thesis/request-engine';
import { listQuotas } from '@/lib/thesis/quota-engine';
import { getSelectedTerm } from '@/lib/term-scope';

const PATH = '/professor/thesis-requests';
const fail = (e: unknown) => actionFail(e, { message: 'خطای غیرمنتظره' });

async function ctx() {
  const user = await requireRole(['PROFESSOR', 'DEP_HEAD', 'ADMIN']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !isRealUniversityId(uni.id)) throw new Error('دانشگاه فعال نامعتبر است.');
  const staff = await getStaffByUser(user.id);
  if (!staff) throw new Error('رکورد استاد/کارمند برای این کاربر پیدا نشد.');
  return { user, uni, staff };
}

export async function loadInboxAction() {
  try {
    const { uni, staff } = await ctx();
    const term = await getSelectedTerm(uni.id).catch(() => null);
    const academicYear = term?.academicYear ?? null;
    const [rows, quotas] = await Promise.all([
      listSupervisorInbox({
        supervisorStaffId: staff.id,
        statuses: ['SUBMITTED', 'SUPERVISOR_APPROVED', 'SUPERVISOR_REJECTED', 'CONFIRMED', 'RETURNED'],
      }),
      academicYear
        ? listQuotas({ universityId: uni.id, academicYear, supervisorStaffId: staff.id }).catch(() => [])
        : Promise.resolve([]),
    ]);
    return { ok: true as const, rows, quotas, academicYear };
  } catch (e) { return fail(e); }
}

export async function decideSupervisorRequestAction(input: {
  requestId: number;
  decision: 'APPROVE' | 'REJECT';
  note?: string;
}) {
  try {
    const { user, uni, staff } = await ctx();
    const res = await decideSupervisionRequest({
      requestId: Number(input.requestId),
      universityId: uni.id,
      supervisorStaffId: staff.id,
      decision: input.decision,
      actorUserId: user.id,
      note: input.note,
    });
    if (res.ok) {
      revalidatePath(PATH);
      revalidatePath('/student/thesis-supervisor');
      revalidatePath('/admin/thesis-quotas');
    }
    return res;
  } catch (e) { return fail(e); }
}

/** ارجاعِ درخواست به دانشجو جهت اصلاح — به‌جای قبول/رد. */
export async function returnSupervisorRequestAction(input: { requestId: number; note: string }) {
  try {
    const { user, uni, staff } = await ctx();
    const res = await returnSupervisionRequest({
      requestId: Number(input.requestId),
      universityId: uni.id,
      supervisorStaffId: staff.id,
      actorUserId: user.id,
      note: String(input.note ?? ''),
    });
    if (res.ok) {
      revalidatePath(PATH);
      revalidatePath('/student/thesis-supervisor');
    }
    return res;
  } catch (e) { return fail(e); }
}

/** ویرایش عنوانِ درخواست توسط استاد (پیش از قطعی‌شدن). */
export async function editRequestTitleAction(input: { requestId: number; titleFa: string }) {
  try {
    const { user, uni, staff } = await ctx();
    const res = await editRequestTitleBySupervisor({
      requestId: Number(input.requestId),
      universityId: uni.id,
      supervisorStaffId: staff.id,
      actorUserId: user.id,
      titleFa: String(input.titleFa ?? ''),
    });
    if (res.ok) {
      revalidatePath(PATH);
      revalidatePath('/student/thesis-supervisor');
    }
    return res;
  } catch (e) { return fail(e); }
}
