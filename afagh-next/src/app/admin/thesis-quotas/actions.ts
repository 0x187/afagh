'use server';

import { actionFail } from '@/lib/error-engine';
import { and, eq, inArray } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { degree_level_configs, departments, majors, staff, users } from '@/db/schema';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { maghtaGroup } from '@/lib/regulations-types';
import { getBool, getNumber, getSetting } from '@/lib/settings';
import { getSelectedTerm } from '@/lib/term-scope';
import { THESIS_SETTING_KEYS } from '@/lib/thesis/types';
import { listAdminRequests, confirmSupervisionRequest } from '@/lib/thesis/request-engine';
import { adjustQuotaCapacity, listQuotas, proposeQuota, reviewQuota } from '@/lib/thesis/quota-engine';
import { listCohortStudents, listCohortSummaries } from '@/lib/thesis/cohort-engine';
import { listSupervisionTeam, setSupervisionTeam } from '@/lib/thesis/team-engine';
import { SUPERVISION_MEMBER_ROLES, type SupervisionMemberRole } from '@/lib/thesis/types';
import type { CohortStudent } from '@/lib/thesis/cohort-stats';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';

const PATH = '/admin/thesis-quotas';
const ROLES = ['ADMIN', 'DEP_HEAD', 'VICE_EDU', 'EDU_EXPERT'];
const fail = (e: unknown) => actionFail(e, { message: 'خطای نامشخص' });

/** لاگ ساخت‌یافته برای عیب‌یابی «صفحهٔ سفید» — در `docker logs` دیده می‌شود. */
function logAction(action: string, phase: 'start' | 'done', data: Record<string, unknown>) {
  try {
    console.log(JSON.stringify({ level: 'info', app: 'afagh', msg: 'thesis_quota_action', mod: 'thesis-quotas', action, phase, ...data }));
  } catch { /* ignore */ }
}

async function uni() {
  const u = await getCurrentUniversity().catch(() => null);
  if (!u || !isRealUniversityId(u.id)) throw new Error('دانشگاه فعال نامشخص است.');
  return u;
}

async function scope() {
  const user = await requireRole(ROLES);
  const u = await uni();
  const term = await getSelectedTerm(u.id);
  if (!term?.academicYear) throw new Error('سال تحصیلی ترم انتخاب‌شده مشخص نیست.');
  const me = await getStaffByUser(user.id).catch(() => null);
  return { user, u, term, academicYear: term.academicYear, me };
}

export async function proposeQuotaAction(input: {
  majorId: number; supervisorStaffId: number; proposedCapacity: number; note?: string; academicYear?: number;
}) {
  try {
    const { user, u, academicYear: currentAcademicYear } = await scope();
    const academicYear = Number.isInteger(Number(input.academicYear)) && Number(input.academicYear) > 1300
      ? Number(input.academicYear)
      : currentAcademicYear;
    if (!user.roles.some((r) => ['ADMIN', 'DEP_HEAD'].includes(r))) return { ok: false as const, error: 'فقط مدیر گروه یا مدیر سامانه می‌تواند سهمیه پیشنهاد دهد.' };
    const requireApproval = await getBool(THESIS_SETTING_KEYS.quotaRequireApproval).catch(() => true);
    const res = await proposeQuota({
      universityId: u.id,
      academicYear,
      majorId: Number(input.majorId),
      supervisorStaffId: Number(input.supervisorStaffId),
      proposedCapacity: Number(input.proposedCapacity),
      requireApproval,
      actorUserId: user.id,
      note: input.note,
    });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) { return fail(e); }
}

export async function reviewQuotaAction(input: {
  quotaId: number; decision: 'APPROVE' | 'REJECT'; approvedCapacity?: number | null; note?: string;
}) {
  logAction('review', 'start', { quotaId: Number(input.quotaId), decision: input.decision, approvedCapacity: input.approvedCapacity ?? null });
  try {
    const { user, u } = await scope();
    if (!user.roles.some((r) => ['ADMIN', 'VICE_EDU'].includes(r))) return { ok: false as const, error: 'فقط معاون آموزش یا مدیر سامانه می‌تواند سهمیه را بررسی کند.' };
    const res = await reviewQuota({
      quotaId: Number(input.quotaId),
      universityId: u.id,
      decision: input.decision,
      approvedCapacity: input.approvedCapacity ?? null,
      actorUserId: user.id,
      note: input.note,
    });
    logAction('review', 'done', { quotaId: Number(input.quotaId), ok: res.ok, error: res.ok ? null : res.error });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) {
    logAction('review', 'done', { quotaId: Number(input.quotaId), ok: false, error: e instanceof Error ? e.message : String(e) });
    return fail(e);
  }
}

export async function confirmRequestAction(input: { requestId: number; note?: string }) {
  logAction('confirm', 'start', { requestId: Number(input.requestId) });
  try {
    const { user, u } = await scope();
    if (!user.roles.some((r) => ['ADMIN', 'EDU_EXPERT', 'VICE_EDU'].includes(r))) return { ok: false as const, error: 'فقط کارشناس/معاون آموزش می‌تواند درخواست را نهایی کند.' };
    const res = await confirmSupervisionRequest({
      requestId: Number(input.requestId),
      universityId: u.id,
      actorUserId: user.id,
      note: input.note,
    });
    logAction('confirm', 'done', { requestId: Number(input.requestId), ok: res.ok, error: res.ok ? null : res.error });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) {
    logAction('confirm', 'done', { requestId: Number(input.requestId), ok: false, error: e instanceof Error ? e.message : String(e) });
    return fail(e);
  }
}

export async function loadBoardAction(input?: { academicYear?: number }) {
  try {
    const { user, u, academicYear: currentAcademicYear, me } = await scope();
    const academicYear = Number.isInteger(Number(input?.academicYear)) && Number(input?.academicYear) > 1300
      ? Number(input?.academicYear)
      : currentAcademicYear;
    const role = ['ADMIN','VICE_EDU','DEP_HEAD','EDU_EXPERT'].find((r) => user.roles.includes(r)) ?? user.roles[0] ?? '';
    const isDepHead = role === 'DEP_HEAD';
    const depId = isDepHead ? me?.departmentId ?? null : null;

    const majorRows = await db.select({
      id: majors.id, name: majors.name, majorCode: majors.majorCode, departmentId: majors.departmentId,
      departmentName: departments.name, degreeLevelCode: degree_level_configs.code,
    }).from(majors)
      .leftJoin(departments, eq(departments.id, majors.departmentId))
      .innerJoin(degree_level_configs, eq(degree_level_configs.id, majors.degreeLevelId))
      .where(and(eq(majors.universityId, u.id), ...(depId ? [eq(majors.departmentId, depId)] : [])));

    const staffRows = await db.select({
      id: staff.id,
      firstName: users.firstName,
      lastName: users.lastName,
      departmentId: staff.departmentId,
      staffCode: staff.staffCode,
      academicRank: staff.academicRank,
      isActive: staff.isActive,
    }).from(staff)
      .innerJoin(users, eq(users.id, staff.userId))
      .where(and(
        eq(staff.universityId, u.id),
        eq(staff.isActive, 1),
        ...(depId ? [eq(staff.departmentId, depId)] : []),
      ));

    const [quotas, requests, defaultCapacity, requireApproval, quotaYearBasis] = await Promise.all([
      listQuotas({ universityId: u.id, academicYear }),
      listAdminRequests({ universityId: u.id }),
      getNumber(THESIS_SETTING_KEYS.defaultCapacity, 5).catch(() => 5),
      getBool(THESIS_SETTING_KEYS.quotaRequireApproval).catch(() => true),
      getSetting(THESIS_SETTING_KEYS.quotaYearBasis).catch(() => 'STUDENT_ENTRY_YEAR'),
    ]);

    /* آمارِ جمعیتی دانشجویان (رشته × سال ورودی) — فقط برای رشته‌هایی که کاربر می‌بیند
       (مدیرِ گروه فقط رشته‌های گروهِ خودش را می‌بیند). */
    const cohorts = await listCohortSummaries({
      universityId: u.id,
      majorIds: majorRows.map((m) => m.id),
    }).catch(() => []);

    const departmentsList = Array.from(
      new Map(
        majorRows
          .filter((m) => m.departmentId && m.departmentName)
          .map((m) => [m.departmentId as number, { id: m.departmentId as number, name: m.departmentName as string }]),
      ).values(),
    ).sort((a, b) => a.name.localeCompare(b.name, 'fa'));

    return {
      ok: true as const,
      board: {
        academicYear,
        currentAcademicYear,
        quotaYearBasis: (quotaYearBasis === 'STUDENT_ENTRY_YEAR' ? 'STUDENT_ENTRY_YEAR' : 'ACADEMIC_YEAR') as 'ACADEMIC_YEAR' | 'STUDENT_ENTRY_YEAR',
        role,
        defaultCapacity,
        requireApproval,
        departments: departmentsList,
        majors: majorRows.map((m) => {
          const g = maghtaGroup(String(m.degreeLevelCode ?? '').replace(/^HAMAVA-/i, ''));
          return {
            id: m.id, name: m.name, majorCode: m.majorCode ?? '', departmentId: m.departmentId,
            departmentName: m.departmentName ?? '',
            degreeLevelCode: m.degreeLevelCode ?? '',
            isPostgraduate: g === 'MS' || g === 'PHD',
          };
        }),
        professors: staffRows.map((s) => ({
          id: s.id,
          name: `${s.firstName} ${s.lastName}`.trim(),
          departmentId: s.departmentId,
          staffCode: s.staffCode ?? '',
          academicRank: s.academicRank ?? '',
        })),
        quotas,
        requests: requests.filter((r) => r.academicYear === academicYear),
        cohorts,
      },
    };
  } catch (e) { return fail(e); }
}

/**
 * فهرست دانشجویانِ یک cohort (رشته × سال ورودی) برای سه فهرستِ تفکیکی:
 * دارای استاد راهنما / در انتظار تأیید / بدون اقدام.
 */
export async function loadCohortStudentsAction(input: { majorId: number; entryYear: number }): Promise<
  { ok: true; students: CohortStudent[] } | { ok: false; error: string }
> {
  try {
    const { u } = await scope();
    const majorId = Number(input.majorId);
    const entryYear = Number(input.entryYear);
    if (!Number.isInteger(majorId) || majorId <= 0) return { ok: false as const, error: 'شناسهٔ رشته نامعتبر است.' };
    if (!Number.isInteger(entryYear) || entryYear < 1300 || entryYear > 1600) {
      return { ok: false as const, error: 'سال ورودی نامعتبر است.' };
    }
    const cohortStudents = await listCohortStudents({ universityId: u.id, majorId, entryYear });
    return { ok: true as const, students: cohortStudents };
  } catch (e) { return fail(e); }
}


export async function adjustQuotaCapacityAction(input: { quotaId: number; approvedCapacity: number; note: string }) {
  logAction('adjust', 'start', { quotaId: Number(input.quotaId), approvedCapacity: Number(input.approvedCapacity) });
  try {
    const { user, u } = await scope();
    if (!user.roles.some((r) => ['ADMIN', 'VICE_EDU'].includes(r))) return { ok: false as const, error: 'فقط معاون آموزش یا مدیر سامانه می‌تواند ظرفیت را اصلاح کند.' };
    const res = await adjustQuotaCapacity({
      quotaId: Number(input.quotaId),
      universityId: u.id,
      approvedCapacity: Number(input.approvedCapacity),
      actorUserId: user.id,
      note: String(input.note ?? ''),
    });
    logAction('adjust', 'done', { quotaId: Number(input.quotaId), ok: res.ok, error: res.ok ? null : res.error });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) {
    logAction('adjust', 'done', { quotaId: Number(input.quotaId), ok: false, error: e instanceof Error ? e.message : String(e) });
    return fail(e);
  }
}

/* ─────────────────────────────────────────────────────────────────────────
   تیمِ راهنمایی: راهنمای اول، راهنمای دوم و مشاوران + درصدِ مشارکت
   ───────────────────────────────────────────────────────────────────────── */

export type SupervisionTeamItem = {
  staffId: number;
  role: SupervisionMemberRole;
  contributionPercent: number;
};

/**
 * خواندنِ تیمِ راهنماییِ یک دانشجو (به‌همراه مبلغِ حق‌الزحمهٔ پایه).
 * اگر پروندهٔ پایان‌نامه هنوز ساخته نشده باشد، لیست خالی برگردانده می‌شود
 * و خودِ اکشنِ ذخیره آن را می‌سازد.
 */
export async function loadSupervisionTeamAction(input: { studentId: number }): Promise<
  | {
      ok: true;
      team: { staffId: number; role: SupervisionMemberRole; contributionPercent: number; name: string | null }[];
      remunerationRials: number;
      roles: readonly SupervisionMemberRole[];
    }
  | { ok: false; error: string }
> {
  try {
    const { u } = await scope();
    const studentId = Number(input.studentId);
    if (!Number.isInteger(studentId) || studentId <= 0) return { ok: false as const, error: 'شناسهٔ دانشجو نامعتبر است.' };
    const [team, remunerationRials] = await Promise.all([
      listSupervisionTeam({ studentId, universityId: u.id }).catch(() => []),
      getNumber(THESIS_SETTING_KEYS.supervisionRemuneration, 0).catch(() => 0),
    ]);
    return {
      ok: true as const,
      team: team.map((t) => ({
        staffId: t.staffId,
        role: t.role,
        contributionPercent: t.contributionPercent,
        name: t.name ?? null,
      })),
      remunerationRials,
      roles: SUPERVISION_MEMBER_ROLES,
    };
  } catch (e) { return fail(e); }
}

/**
 * ذخیرهٔ تیمِ راهنمایی (راهنمای دوم/مشاوران + درصدهای مشارکت).
 * مجموعِ درصدها باید ۱۰۰ باشد — این قاعده در خودِ موتور هم اعمال می‌شود.
 */
export async function setSupervisionTeamAction(input: { studentId: number; items: SupervisionTeamItem[] }): Promise<
  | { ok: true; team: { staffId: number; role: SupervisionMemberRole; contributionPercent: number; name: string | null }[] }
  | { ok: false; error: string }
> {
  logAction('team', 'start', { studentId: Number(input.studentId), count: Array.isArray(input.items) ? input.items.length : 0 });
  try {
    const { user, u } = await scope();
    if (!user.roles.some((r) => ['ADMIN', 'VICE_EDU', 'EDU_EXPERT'].includes(r))) {
      return { ok: false as const, error: 'فقط کارشناس/معاون آموزش یا مدیر سامانه می‌تواند تیمِ راهنمایی را تعیین کند.' };
    }
    const studentId = Number(input.studentId);
    if (!Number.isInteger(studentId) || studentId <= 0) return { ok: false as const, error: 'شناسهٔ دانشجو نامعتبر است.' };
    const items: SupervisionTeamItem[] = (Array.isArray(input.items) ? input.items : [])
      .map((i) => ({
        staffId: Number(i.staffId),
        role: i.role,
        contributionPercent: Number(i.contributionPercent),
      }))
      .filter((i) => Number.isFinite(i.staffId) && i.staffId > 0);

    const res = await setSupervisionTeam({ studentId, universityId: u.id, actorUserId: user.id, items });
    logAction('team', 'done', { studentId, ok: res.ok, error: res.ok ? null : res.error });
    if (res.ok) {
      revalidatePath(PATH);
      revalidatePath('/student/transcript');
      revalidatePath('/professor/thesis');
    }
    if (!res.ok) return { ok: false as const, error: res.error };
    return {
      ok: true as const,
      team: res.team.map((t) => ({
        staffId: t.staffId,
        role: t.role,
        contributionPercent: t.contributionPercent,
        name: t.name ?? null,
      })),
    };
  } catch (e) {
    logAction('team', 'done', { studentId: Number(input.studentId), ok: false, error: e instanceof Error ? e.message : String(e) });
    return fail(e);
  }
}
