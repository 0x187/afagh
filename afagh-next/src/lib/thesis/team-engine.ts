/**
 * موتورِ «تیمِ راهنمایی» — نوشتن/خواندنِ اعضای راهنماییِ یک پایان‌نامه
 * (راهنمای اول، راهنمای دوم، مشاوران) به‌همراه درصدِ مشارکت.
 *
 * چرا: تأییدِ درخواست فقط «راهنمای اول» را می‌نویسد (۱۰۰٪). در عمل
 * پایان‌نامه‌ها راهنمای دوم و مشاور دارند و **حق‌الزحمه** بر پایهٔ درصدِ
 * مشارکت تقسیم می‌شود؛ پس باید جایی برای نگهداریِ این تیم باشد. همان تیم
 * روی کارنامهٔ دانشجوی تحصیلات تکمیلی چاپ می‌شود.
 *
 * قاعدهٔ سخت: **مجموعِ درصدها = ۱۰۰** (با تلورانسِ ۰٫۰۱) — وگرنه سهم‌ها
 * مبهم می‌شود و تقسیمِ حق‌الزحمه بی‌معنا.
 */
import 'server-only';

import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  graduation_audits,
  staff,
  thesis_progress,
  thesis_supervision_members,
  users,
} from '@/db/schema';
import { SUPERVISION_MEMBER_ROLES, type SupervisionMemberRole } from './types';
import { hasFullContributions, sumContributions, type TeamMember } from './supervision-team';

const fail = (error: string) => ({ ok: false as const, error });

export type SupervisionTeamRow = TeamMember & {
  id: number;
  universityId: number;
  thesisProgressId: number;
  studentId: number;
  isActive: boolean;
};

/** اعضای فعالِ تیمِ راهنماییِ یک دانشجو (به‌همراه نامِ استاد). */
export async function listSupervisionTeam(input: {
  studentId: number;
  universityId?: number | null;
}): Promise<SupervisionTeamRow[]> {
  const rows = await db
    .select({
      id: thesis_supervision_members.id,
      universityId: thesis_supervision_members.universityId,
      thesisProgressId: thesis_supervision_members.thesisProgressId,
      studentId: thesis_progress.studentId,
      staffId: thesis_supervision_members.staffId,
      role: thesis_supervision_members.role,
      contributionPercent: thesis_supervision_members.contributionPercent,
      isActive: thesis_supervision_members.isActive,
      name: sql<string | null>`concat(${users.firstName}, ' ', ${users.lastName})`,
    })
    .from(thesis_supervision_members)
    .innerJoin(thesis_progress, eq(thesis_progress.id, thesis_supervision_members.thesisProgressId))
    .innerJoin(staff, eq(staff.id, thesis_supervision_members.staffId))
    .innerJoin(users, eq(users.id, staff.userId))
    .where(
      and(
        eq(thesis_progress.studentId, input.studentId),
        eq(thesis_supervision_members.isActive, 1),
        ...(input.universityId ? [eq(thesis_supervision_members.universityId, input.universityId)] : []),
      ),
    );

  return rows.map((r) => ({
    id: r.id,
    universityId: r.universityId,
    thesisProgressId: r.thesisProgressId,
    studentId: r.studentId,
    staffId: r.staffId,
    role: r.role as SupervisionMemberRole,
    contributionPercent: Number(r.contributionPercent ?? 0),
    isActive: Number(r.isActive ?? 0) === 1,
    name: r.name?.trim() || null,
  }));
}

export type TeamInput = {
  staffId: number;
  role: SupervisionMemberRole;
  contributionPercent: number;
};

/**
 * جایگزینیِ کاملِ تیمِ راهنماییِ یک دانشجو.
 *
 * تراکنشی و idempotent: اعضای جدید درج/به‌روزرسانی می‌شوند و اعضایی که
 * از تیم خارج شده‌اند `isActive=0` می‌شوند (سابقه می‌ماند، اما در تقسیمِ
 * حق‌الزحمه و چاپِ کارنامه نمی‌آیند).
 */
export async function setSupervisionTeam(input: {
  studentId: number;
  universityId: number;
  actorUserId: number;
  items: TeamInput[];
}): Promise<
  | { ok: true; thesisProgressId: number; team: SupervisionTeamRow[] }
  | { ok: false; error: string }
> {
  try {
    if (!Number.isInteger(input.studentId) || input.studentId <= 0) {
      return fail('شناسهٔ دانشجو نامعتبر است.');
    }
    const items = input.items.map((i) => ({
      staffId: Number(i.staffId),
      role: i.role,
      contributionPercent: Number(i.contributionPercent),
    }));

    if (items.length === 0) return fail('تیمِ راهنمایی نمی‌تواند خالی باشد.');
    if (items.length > SUPERVISION_MEMBER_ROLES.length) {
      return fail('تعدادِ اعضای تیمِ راهنمایی بیش از حد مجاز است.');
    }
    for (const i of items) {
      if (!Number.isInteger(i.staffId) || i.staffId <= 0) return fail('شناسهٔ استاد نامعتبر است.');
      if (!SUPERVISION_MEMBER_ROLES.includes(i.role)) return fail('نقشِ عضوِ تیم نامعتبر است.');
      if (!Number.isFinite(i.contributionPercent) || i.contributionPercent < 0 || i.contributionPercent > 100) {
        return fail('درصدِ مشارکت باید بین ۰ تا ۱۰۰ باشد.');
      }
    }
    if (items.filter((i) => i.role === 'SUPERVISOR').length !== 1) {
      return fail('تیمِ راهنمایی باید دقیقاً یک «استاد راهنما» داشته باشد.');
    }
    const dupRole = new Set(items.map((i) => i.role));
    if (dupRole.size !== items.length) return fail('هر نقش فقط یک بار در تیم قابل‌استفاده است.');
    if (!hasFullContributions(items)) {
      return fail(`مجموعِ درصدهای مشارکت باید ۱۰۰ باشد (اکنون ${Math.round(sumContributions(items) * 100) / 100}).`);
    }

    const appliedProgressId = await db.transaction(async (tx) => {
      /* پروندهٔ پایان‌نامه (`thesis_progress`) ممکن است هنوز ساخته نشده باشد —
         در آن صورت ابتدا «ممیزی فارغ‌التحصیلی» و سپس خودِ پرونده ساخته می‌شود
         تا تعیینِ راهنمای دوم/مشاور برای هر درخواستِ قطعی ممکن باشد. */
      let progressId: number | null = null;
      const [progress] = await tx
        .select({ id: thesis_progress.id })
        .from(thesis_progress)
        .where(eq(thesis_progress.studentId, input.studentId))
        .limit(1);
      progressId = progress?.id ?? null;

      if (!progressId) {
        let auditId: number | null = null;
        const [audit] = await tx
          .select({ id: graduation_audits.id })
          .from(graduation_audits)
          .where(eq(graduation_audits.studentId, input.studentId))
          .limit(1);
        auditId = audit?.id ?? null;
        if (!auditId) {
          const [createdAudit] = await tx
            .insert(graduation_audits)
            .values({
              studentId: input.studentId,
              universityId: input.universityId,
              workflowStatus: 'CATALOG_REVIEW',
              thesisRequired: 1,
            })
            .onConflictDoNothing()
            .returning({ id: graduation_audits.id });
          auditId =
            createdAudit?.id ??
            (
              await tx
                .select({ id: graduation_audits.id })
                .from(graduation_audits)
                .where(eq(graduation_audits.studentId, input.studentId))
                .limit(1)
            )[0]?.id ??
            null;
        }
        if (!auditId) throw new Error('پروندهٔ پایان‌نامه برای این دانشجو ایجاد نشد.');
        const [createdProgress] = await tx
          .insert(thesis_progress)
          .values({
            auditId,
            studentId: input.studentId,
            universityId: input.universityId,
          })
          .onConflictDoNothing()
          .returning({ id: thesis_progress.id });
        progressId =
          createdProgress?.id ??
          (
            await tx
              .select({ id: thesis_progress.id })
              .from(thesis_progress)
              .where(eq(thesis_progress.studentId, input.studentId))
              .limit(1)
          )[0]?.id ??
          null;
        if (!progressId) throw new Error('پروندهٔ پایان‌نامه برای این دانشجو ایجاد نشد.');
      }

      const staffIds = items.map((i) => i.staffId);
      const known = await tx
        .select({ id: staff.id, universityId: staff.universityId, isActive: staff.isActive })
        .from(staff)
        .where(inArray(staff.id, staffIds));
      if (known.length !== staffIds.length) throw new Error('یکی از اساتیدِ انتخاب‌شده یافت نشد.');
      const inactive = known.find((s) => Number(s.isActive ?? 0) !== 1);
      if (inactive) throw new Error('یکی از اساتیدِ انتخاب‌شده غیرفعال است.');
      const otherUni = known.find((s) => s.universityId != null && s.universityId !== input.universityId);
      if (otherUni) throw new Error('یکی از اساتیدِ انتخاب‌شده مربوط به دانشگاهِ دیگری است.');

      const existing = await tx
        .select({
          id: thesis_supervision_members.id,
          staffId: thesis_supervision_members.staffId,
          role: thesis_supervision_members.role,
        })
        .from(thesis_supervision_members)
        .where(
          and(
            eq(thesis_supervision_members.thesisProgressId, progressId),
            eq(thesis_supervision_members.isActive, 1),
          ),
        );

      const keepIds = new Set(items.map((i) => `${i.staffId}:${i.role}`));
      for (const e of existing) {
        if (!keepIds.has(`${e.staffId}:${e.role}`)) {
          await tx
            .update(thesis_supervision_members)
            .set({ isActive: 0 })
            .where(eq(thesis_supervision_members.id, e.id));
        }
      }

      for (const i of items) {
        await tx
          .insert(thesis_supervision_members)
          .values({
            universityId: input.universityId,
            thesisProgressId: progressId,
            staffId: i.staffId,
            role: i.role,
            contributionPercent: String(i.contributionPercent),
            isActive: 1,
          })
          .onConflictDoUpdate({
            target: [
              thesis_supervision_members.thesisProgressId,
              thesis_supervision_members.staffId,
              thesis_supervision_members.role,
            ],
            set: {
              contributionPercent: String(i.contributionPercent),
              isActive: 1,
              universityId: input.universityId,
            },
          });
      }

      /* ستونِ کلاسیکِ thesis_progress.supervisorId هم‌راستا می‌ماند (legacy). */
      const main = items.find((i) => i.role === 'SUPERVISOR');
      if (main) {
        await tx
          .update(thesis_progress)
          .set({ supervisorId: main.staffId, updatedAt: new Date() })
          .where(eq(thesis_progress.id, progressId));
      }

      return progressId;
    });

    return {
      ok: true as const,
      thesisProgressId: appliedProgressId,
      team: await listSupervisionTeam({ studentId: input.studentId, universityId: input.universityId }),
    };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ثبتِ تیمِ راهنمایی.');
  }
}
