import 'server-only';

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  majors,
  staff,
  thesis_quota_events,
  thesis_supervision_requests,
  thesis_supervisor_quotas,
  users,
} from '@/db/schema';
import {
  quotaRemaining,
  quotaUsed,
  type QuotaStatus,
  QUOTA_STATUSES,
} from './types';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type QuotaRow = {
  id: number;
  universityId: number;
  academicYear: number;
  majorId: number;
  majorName: string | null;
  supervisorStaffId: number;
  supervisorName: string | null;
  supervisorUserId: number | null;
  proposedCapacity: number;
  approvedCapacity: number | null;
  reservedCount: number;
  confirmedCount: number;
  legacyConfirmedCount: number;
  remaining: number;
  used: number;
  status: string;
  isLegacy: boolean;
  proposedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  /**
   * تعدادِ درخواست‌هایِ «قطعی‌شده» (CONFIRMED) برای همین استاد/رشته/سال.
   * مبنایِ «بارِ راهنمایی» است و ورودیِ حقوق و دستمزدِ راهنمایی خواهد بود.
   */
  supervisedCount: number;
};

const fail = (error: string) => ({ ok: false as const, error });

function toRow(r: {
  quota: typeof thesis_supervisor_quotas.$inferSelect;
  majorName: string | null;
  firstName: string | null;
  lastName: string | null;
  supervisorUserId: number | null;
  supervisedCount?: number | null;
}): QuotaRow {
  const q = r.quota;
  const name = [r.firstName, r.lastName].filter(Boolean).join(' ').trim();
  return {
    id: q.id,
    universityId: q.universityId,
    academicYear: q.academicYear,
    majorId: q.majorId,
    majorName: r.majorName,
    supervisorStaffId: q.supervisorStaffId,
    supervisorName: name || null,
    supervisorUserId: r.supervisorUserId,
    proposedCapacity: q.proposedCapacity,
    approvedCapacity: q.approvedCapacity,
    reservedCount: q.reservedCount,
    confirmedCount: q.confirmedCount,
    legacyConfirmedCount: q.legacyConfirmedCount,
    remaining: quotaRemaining(q),
    used: quotaUsed(q),
    status: q.status,
    isLegacy: q.isLegacy === 1,
    proposedAt: q.proposedAt ? q.proposedAt.toISOString() : null,
    reviewedAt: q.reviewedAt ? q.reviewedAt.toISOString() : null,
    reviewNote: q.reviewNote,
    supervisedCount: Number(r.supervisedCount ?? 0),
  };
}

/** فهرست سهمیه‌ها با نام استاد و رشته — پایهٔ کارتابل مدیر گروه/معاون. */
export async function listQuotas(opts: {
  universityId: number;
  academicYear: number;
  majorId?: number | null;
  supervisorStaffId?: number | null;
  statuses?: QuotaStatus[];
}): Promise<QuotaRow[]> {
  const where = [
    eq(thesis_supervisor_quotas.universityId, opts.universityId),
    eq(thesis_supervisor_quotas.academicYear, opts.academicYear),
  ];
  if (opts.majorId) where.push(eq(thesis_supervisor_quotas.majorId, opts.majorId));
  if (opts.supervisorStaffId) where.push(eq(thesis_supervisor_quotas.supervisorStaffId, opts.supervisorStaffId));
  if (opts.statuses?.length) where.push(inArray(thesis_supervisor_quotas.status, opts.statuses as string[]));

  const rows = await db
    .select({
      quota: thesis_supervisor_quotas,
      majorName: majors.name,
      firstName: users.firstName,
      lastName: users.lastName,
      supervisorUserId: staff.userId,
      supervisedCount: sql<number>`(
        select count(distinct tr."id")::int
          from thesis_supervision_requests tr
          join thesis_supervision_members m
            on m."requestId" = tr."id" and m."isActive" = 1
         where m."staffId" = ${thesis_supervisor_quotas.supervisorStaffId}
           and tr."majorId" = ${thesis_supervisor_quotas.majorId}
           and tr."academicYear" = ${thesis_supervisor_quotas.academicYear}
           and tr."status" = 'CONFIRMED'
      )`,
    })
    .from(thesis_supervisor_quotas)
    .leftJoin(majors, eq(majors.id, thesis_supervisor_quotas.majorId))
    .innerJoin(staff, eq(staff.id, thesis_supervisor_quotas.supervisorStaffId))
    .leftJoin(users, eq(users.id, staff.userId))
    .where(and(...where))
    .orderBy(desc(thesis_supervisor_quotas.academicYear), asc(majors.name), asc(users.lastName));

  return rows.map(toRow);
}

export async function getQuota(quotaId: number): Promise<QuotaRow | null> {
  const rows = await db
    .select({
      quota: thesis_supervisor_quotas,
      majorName: majors.name,
      firstName: users.firstName,
      lastName: users.lastName,
      supervisorUserId: staff.userId,
      supervisedCount: sql<number>`(
        select count(distinct tr."id")::int
          from thesis_supervision_requests tr
          join thesis_supervision_members m
            on m."requestId" = tr."id" and m."isActive" = 1
         where m."staffId" = ${thesis_supervisor_quotas.supervisorStaffId}
           and tr."majorId" = ${thesis_supervisor_quotas.majorId}
           and tr."academicYear" = ${thesis_supervisor_quotas.academicYear}
           and tr."status" = 'CONFIRMED'
      )`,
    })
    .from(thesis_supervisor_quotas)
    .leftJoin(majors, eq(majors.id, thesis_supervisor_quotas.majorId))
    .innerJoin(staff, eq(staff.id, thesis_supervisor_quotas.supervisorStaffId))
    .leftJoin(users, eq(users.id, staff.userId))
    .where(eq(thesis_supervisor_quotas.id, quotaId))
    .limit(1);
  return rows[0] ? toRow(rows[0]) : null;
}

/** سهمیه‌های تأییدشده و دارای ظرفیت — برای لیست انتخاب استاد توسط دانشجو. */
export async function listAvailableQuotas(opts: {
  universityId: number;
  academicYear: number;
  majorId?: number | null;
}): Promise<QuotaRow[]> {
  const rows = await listQuotas({
    ...opts,
    statuses: ['APPROVED'],
  });
  return rows.filter((r) => r.remaining > 0);
}

async function logQuotaEvent(tx: Tx, input: {
  universityId: number;
  quotaId: number;
  fromStatus: string | null;
  toStatus: string;
  actorUserId: number | null;
  note?: string | null;
}) {
  await tx.insert(thesis_quota_events).values({
    universityId: input.universityId,
    quotaId: input.quotaId,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    actorUserId: input.actorUserId,
    note: input.note ?? null,
  });
}

/**
 * ثبت/به‌روزرسانی پیشنهاد سهمیه توسط مدیر گروه.
 * - اگر رکورد وجود نداشته باشد ساخته می‌شود.
 * - اگر وجود داشته باشد، فقط ظرفیت پیشنهادی و وضعیت تغییر می‌کند؛ شمارنده‌ها
 *   هرگز با این تابع بازنویسی نمی‌شوند.
 * - کاهش سقف زیر مصرف فعلی مجاز نیست (جلوگیری از ظرفیت منفی).
 */
export async function proposeQuota(input: {
  universityId: number;
  academicYear: number;
  majorId: number;
  supervisorStaffId: number;
  proposedCapacity: number;
  requireApproval: boolean;
  actorUserId: number;
  note?: string | null;
}): Promise<{ ok: true; quotaId: number } | { ok: false; error: string }> {
  const capacity = Math.trunc(Number(input.proposedCapacity));
  if (!Number.isFinite(capacity) || capacity < 0) return fail('ظرفیت پیشنهادی باید عددی صفر یا بزرگ‌تر باشد.');

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(thesis_supervisor_quotas)
        .where(and(
          eq(thesis_supervisor_quotas.universityId, input.universityId),
          eq(thesis_supervisor_quotas.academicYear, input.academicYear),
          eq(thesis_supervisor_quotas.majorId, input.majorId),
          eq(thesis_supervisor_quotas.supervisorStaffId, input.supervisorStaffId),
        ))
        .for('update')
        .limit(1);

      if (existing) {
        const used = quotaUsed(existing);
        if (capacity < used) {
          return fail(`ظرفیت پیشنهادی (${capacity}) کمتر از مصرف فعلی (${used}) است. ابتدا تکلیف درخواست‌های فعال را روشن کنید.`);
        }
        const nextStatus: QuotaStatus = input.requireApproval ? 'PROPOSED' : 'APPROVED';
        await tx.update(thesis_supervisor_quotas)
          .set({
            proposedCapacity: capacity,
            // پیشنهاد جدید، تأیید قبلی را باطل می‌کند تا معاون دوباره تصمیم بگیرد.
            approvedCapacity: input.requireApproval ? null : capacity,
            status: nextStatus,
            proposedByUserId: input.actorUserId,
            proposedAt: new Date(),
            reviewedByUserId: input.requireApproval ? null : input.actorUserId,
            reviewedAt: input.requireApproval ? null : new Date(),
            reviewNote: input.note ?? null,
            updatedAt: new Date(),
          })
          .where(eq(thesis_supervisor_quotas.id, existing.id));

        if (existing.status !== nextStatus) {
          await logQuotaEvent(tx, {
            universityId: input.universityId,
            quotaId: existing.id,
            fromStatus: existing.status,
            toStatus: nextStatus,
            actorUserId: input.actorUserId,
            note: input.note,
          });
        }
        return { ok: true as const, quotaId: existing.id };
      }

      const nextStatus: QuotaStatus = input.requireApproval ? 'PROPOSED' : 'APPROVED';
      const [created] = await tx.insert(thesis_supervisor_quotas).values({
        universityId: input.universityId,
        academicYear: input.academicYear,
        majorId: input.majorId,
        supervisorStaffId: input.supervisorStaffId,
        proposedCapacity: capacity,
        approvedCapacity: input.requireApproval ? null : capacity,
        status: nextStatus,
        proposedByUserId: input.actorUserId,
        proposedAt: new Date(),
        reviewedByUserId: input.requireApproval ? null : input.actorUserId,
        reviewedAt: input.requireApproval ? null : new Date(),
        reviewNote: input.note ?? null,
      }).returning({ id: thesis_supervisor_quotas.id });

      await logQuotaEvent(tx, {
        universityId: input.universityId,
        quotaId: created.id,
        fromStatus: null,
        toStatus: nextStatus,
        actorUserId: input.actorUserId,
        note: input.note,
      });
      return { ok: true as const, quotaId: created.id };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ثبت سهمیه.');
  }
}

/**
 * تأیید/رد سهمیه توسط معاون آموزش (یا ادمین).
 * فقط رکورد‌های PROPOSED قابل بررسی‌اند؛ تصمیم دوباره روی APPROVED مجاز نیست
 * تا شمارنده‌ها و تاریخچه دستکاری نشوند.
 */
export async function reviewQuota(input: {
  quotaId: number;
  universityId: number;
  decision: 'APPROVE' | 'REJECT';
  approvedCapacity?: number | null;
  actorUserId: number;
  note?: string | null;
}): Promise<{ ok: true; quotaId: number } | { ok: false; error: string }> {
  try {
    return await db.transaction(async (tx) => {
      const [q] = await tx
        .select()
        .from(thesis_supervisor_quotas)
        .where(eq(thesis_supervisor_quotas.id, input.quotaId))
        .for('update')
        .limit(1);
      if (!q) return fail('سهمیه یافت نشد.');
      if (q.universityId !== input.universityId) return fail('سهمیه متعلق به دانشگاه دیگری است.');
      if (q.status !== 'PROPOSED') return fail('فقط سهمیهٔ «در انتظار تأیید» قابل بررسی است.');

      if (input.decision === 'REJECT') {
        await tx.update(thesis_supervisor_quotas).set({
          status: 'REJECTED',
          approvedCapacity: null,
          reviewedByUserId: input.actorUserId,
          reviewedAt: new Date(),
          reviewNote: input.note ?? null,
          updatedAt: new Date(),
        }).where(eq(thesis_supervisor_quotas.id, q.id));

        await logQuotaEvent(tx, {
          universityId: q.universityId,
          quotaId: q.id,
          fromStatus: q.status,
          toStatus: 'REJECTED',
          actorUserId: input.actorUserId,
          note: input.note,
        });
        return { ok: true as const, quotaId: q.id };
      }

      const approved = Math.trunc(Number(input.approvedCapacity ?? q.proposedCapacity));
      if (!Number.isFinite(approved) || approved < 0) return fail('ظرفیت تأییدشده باید عددی صفر یا بزرگ‌تر باشد.');
      const used = quotaUsed(q);
      if (approved < used) {
        return fail(`ظرفیت تأییدشده (${approved}) کمتر از مصرف فعلی (${used}) است.`);
      }

      await tx.update(thesis_supervisor_quotas).set({
        approvedCapacity: approved,
        status: 'APPROVED',
        reviewedByUserId: input.actorUserId,
        reviewedAt: new Date(),
        reviewNote: input.note ?? null,
        updatedAt: new Date(),
      }).where(eq(thesis_supervisor_quotas.id, q.id));

      await logQuotaEvent(tx, {
        universityId: q.universityId,
        quotaId: q.id,
        fromStatus: q.status,
        toStatus: 'APPROVED',
        actorUserId: input.actorUserId,
        note: input.note,
      });
      return { ok: true as const, quotaId: q.id };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در بررسی سهمیه.');
  }
}

/** قفل ردیف سهمیه بدون بررسی ظرفیت — برای تأیید نهایی/تغییر وضعیت. */
export async function lockQuotaRowForUpdate(
  tx: Tx,
  quotaId: number,
): Promise<typeof thesis_supervisor_quotas.$inferSelect | null> {
  const [q] = await tx
    .select()
    .from(thesis_supervisor_quotas)
    .where(eq(thesis_supervisor_quotas.id, quotaId))
    .for('update')
    .limit(1);
  return q ?? null;
}

/**
 * قفل ردیف سهمیه و بررسی ظرفیت — باید داخل تراکنش رزرو صدا زده شود.
 * خروجی، ردیف قفل‌شده است تا فراخواننده شمارنده را در همان تراکنش به‌روز کند.
 */
export async function lockQuotaForReservation(
  tx: Tx,
  quotaId: number,
): Promise<{ ok: true; quota: typeof thesis_supervisor_quotas.$inferSelect } | { ok: false; error: string }> {
  const [q] = await tx
    .select()
    .from(thesis_supervisor_quotas)
    .where(eq(thesis_supervisor_quotas.id, quotaId))
    .for('update')
    .limit(1);
  if (!q) return fail('سهمیهٔ استاد یافت نشد.');
  if (q.status !== 'APPROVED') return fail('سهمیهٔ این استاد برای سال تحصیلی جاری تأیید نشده است.');
  if (q.approvedCapacity === null) return fail('سقف ظرفیت این استاد تعیین نشده است.');
  if (quotaRemaining(q) <= 0) return fail('ظرفیت راهنمایی این استاد در این رشته تکمیل شده است.');
  return { ok: true as const, quota: q };
}

/**
 * بازشماری شمارنده‌ها از روی درخواست‌های فعال — برای job آشتی‌سازی شبانه.
 * `legacyConfirmedCount` دست‌نخورده می‌ماند چون منبع آن دادهٔ قبل از فعال‌سازی است.
 */
export async function recomputeQuotaCounters(quotaId: number): Promise<{
  reservedCount: number;
  confirmedCount: number;
}> {
  return db.transaction(async (tx) => {
    const [q] = await tx
      .select({ id: thesis_supervisor_quotas.id })
      .from(thesis_supervisor_quotas)
      .where(eq(thesis_supervisor_quotas.id, quotaId))
      .for('update')
      .limit(1);
    if (!q) return { reservedCount: 0, confirmedCount: 0 };

    const [reserved] = await tx
      .select({ c: sql<number>`count(*)::int` })
      .from(thesis_supervision_requests)
      .where(and(
        eq(thesis_supervision_requests.quotaId, quotaId),
        inArray(thesis_supervision_requests.status, ['SUBMITTED', 'SUPERVISOR_APPROVED']),
      ));
    const [confirmed] = await tx
      .select({ c: sql<number>`count(*)::int` })
      .from(thesis_supervision_requests)
      .where(and(
        eq(thesis_supervision_requests.quotaId, quotaId),
        eq(thesis_supervision_requests.status, 'CONFIRMED'),
      ));

    const reservedCount = Number(reserved?.c ?? 0);
    const confirmedCount = Number(confirmed?.c ?? 0);
    await tx.update(thesis_supervisor_quotas).set({
      reservedCount,
      confirmedCount,
      updatedAt: new Date(),
    }).where(eq(thesis_supervisor_quotas.id, quotaId));

    return { reservedCount, confirmedCount };
  });
}

/** فهرست وضعیت‌های معتبر برای اعتبارسنجی ورودی اکشن‌ها */
export function isQuotaStatus(value: string): value is QuotaStatus {
  return (QUOTA_STATUSES as readonly string[]).includes(value);
}

export { fail };


/** تغییر ظرفیت پس از تأیید اولیه — فقط با دستور معاونت/ادمین و یادداشت اجباری. */
export async function adjustQuotaCapacity(input: {
  quotaId: number;
  universityId: number;
  approvedCapacity: number;
  actorUserId: number;
  note: string;
}): Promise<{ ok: true; quotaId: number } | { ok: false; error: string }> {
  const note = (input.note ?? '').trim();
  if (!note) return fail('ثبت یادداشت/علت تغییر ظرفیت الزامی است.');
  const cap = Math.trunc(Number(input.approvedCapacity));
  if (!Number.isFinite(cap) || cap < 0) return fail('ظرفیت تأییدشده نامعتبر است.');

  try {
    return await db.transaction(async (tx) => {
      const [q] = await tx
        .select()
        .from(thesis_supervisor_quotas)
        .where(eq(thesis_supervisor_quotas.id, input.quotaId))
        .for('update')
        .limit(1);
      if (!q) return fail('سهمیه یافت نشد.');
      if (q.universityId !== input.universityId) return fail('سهمیه متعلق به دانشگاه دیگری است.');
      if (q.status !== 'APPROVED') return fail('فقط سهمیهٔ تأییدشده قابل اصلاح ظرفیت است.');

      const used = quotaUsed({
        approvedCapacity: q.approvedCapacity,
        reservedCount: q.reservedCount ?? 0,
        confirmedCount: q.confirmedCount ?? 0,
        legacyConfirmedCount: q.legacyConfirmedCount ?? 0,
      });
      if (cap < used) {
        return fail(`ظرفیت جدید (${cap}) نمی‌تواند کمتر از میزان مصرف‌شده (${used}) باشد.`);
      }

      await tx.update(thesis_supervisor_quotas).set({
        approvedCapacity: cap,
        reviewedByUserId: input.actorUserId,
        reviewedAt: new Date(),
        reviewNote: note,
        updatedAt: new Date(),
      }).where(eq(thesis_supervisor_quotas.id, q.id));

      await logQuotaEvent(tx, {
        universityId: q.universityId,
        quotaId: q.id,
        fromStatus: q.status,
        toStatus: q.status,
        actorUserId: input.actorUserId,
        note: `[ADJUST_CAPACITY ${q.approvedCapacity}→${cap}] ${note}`,
      });

      return { ok: true as const, quotaId: q.id };
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در اصلاح ظرفیت.');
  }
}
