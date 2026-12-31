'use server';

import { actionFail } from '@/lib/error-engine';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { decryptPii, usersNcSearchBlind } from '@/lib/pii';
import { db } from '@/db';
import { degree_level_configs, financial_clearances, majors, students, users } from '@/db/schema';
import { requireRole, getSessionUser } from '@/lib/auth';
import { assertServerActionOrigin } from '@/lib/security';
import { getCurrentUniversity } from '@/lib/university-scope';
import { escapeLikeChars, fullNameCond, toEnDigits } from '@/lib/persian-search';
import { appendAudit } from '@/lib/audit';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  میز کار مالی کارشناس — جستجوی سریع دانشجو
 *  جستجو با شمارهٔ دانشجویی، کد ملی یا نام/نام خانوادگی؛ نتیجهٔ محدود
 *  به دانشگاه فعال (قرارداد بقیهٔ صفحات ادمین: legacy با universityId NULL هم
 *  دیده می‌شود).
 * ══════════════════════════════════════════════════════════════════════
 */

export type DeskStudentCandidate = {
  id: number;
  studentCode: string | null;
  fullName: string;
  nationalCode: string | null;
  majorTitle: string | null;
  degreeTitle: string | null;
  entryYear: number | null;
  status: string | null;
};

export async function findFinanceStudentsAction(
  q: string,
): Promise<{ ok: boolean; error?: string; results?: DeskStudentCandidate[] }> {
  await requireRole(['ADMIN', 'FINANCE_EXPERT', 'FINANCE']);
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };

  const needleRaw = String(q ?? '').trim();
  if (needleRaw.length < 2) return { ok: false, error: 'عبارت جستجو باید دست‌کم ۲ کاراکتر باشد.' };
  // نام‌ها با «ي/ك/ة» یکسان می‌شوند و «نام + نام خانوادگی» یک‌جا جست‌وجو می‌شود.
  const needle = `%${escapeLikeChars(toEnDigits(needleRaw))}%`;

  const uni = await getCurrentUniversity().catch(() => null);

  try {
    const rows = await db.select({
      id: students.id,
      studentCode: students.studentCode,
      firstName: users.firstName,
      lastName: users.lastName,
      nationalCodeEnc: users.nationalCodeEnc,
      majorTitle: majors.name,
      degreeTitle: degree_level_configs.title,
      entryYear: students.entryYear,
      status: students.status,
    })
      .from(students)
      .innerJoin(users, sql`${users.id} = ${students.userId}`)
      .leftJoin(majors, sql`${majors.id} = ${students.majorId}`)
      .leftJoin(degree_level_configs, sql`${degree_level_configs.id} = ${students.degreeLevelId}`)
      .where(and(
        or(
          fullNameCond(users.firstName, users.lastName, q)!,
          (() => { const b = usersNcSearchBlind(q); return b ? eq(users.nationalCodeBlindIndex, b) : sql`1 = 0`; })(),
          sql`${students.studentCode} ILIKE ${needle} ESCAPE '\\'`,
        ),
        uni ? or(sql`${students.universityId} = ${uni.id}`, isNull(students.universityId)) : undefined,
      ))
      .orderBy(desc(students.id))
      .limit(10);

    return {
      ok: true,
      results: rows.map((r) => ({
        id: r.id,
        studentCode: r.studentCode,
        fullName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
        nationalCode: decryptPii(r.nationalCodeEnc),
        majorTitle: r.majorTitle,
        degreeTitle: r.degreeTitle,
        entryYear: r.entryYear,
        status: r.status,
      })),
    };
  } catch (e) {
    return actionFail(e, { message: 'خطا در جستجوی دانشجو' });
  }
}

/**
 * ثبت/لغو تسویهٔ مالی یک نیمسال دانشجو (جایگزین فرم «تسویه با مال دانشجو»
 * سیستم قدیمی). جدول financial_clearances قید UNIQUE (studentId, termId)
 * دارد → upsert اتمیک.
 */
export async function setTermClearanceAction(input: {
  studentId: number;
  termId: number;
  cleared: boolean;
  note?: string;
}): Promise<{ ok: boolean; error?: string }> {
  await requireRole(['ADMIN', 'FINANCE_EXPERT', 'FINANCE']);
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  if (!Number.isInteger(input.studentId) || input.studentId <= 0) return { ok: false, error: 'دانشجو نامعتبر است.' };
  if (!Number.isInteger(input.termId) || input.termId <= 0) return { ok: false, error: 'نیمسال نامعتبر است.' };

  // مرز دانشگاه: دانشجو باید متعلق به دانشگاه فعال باشد
  const { requireStudentUni } = await import('../actions/shared');
  const su = await requireStudentUni(input.studentId);
  if (!su.ok) return { ok: false, error: su.error };

  const user = await getSessionUser();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(financial_clearances).values({
        studentId: input.studentId,
        termId: input.termId,
        isCleared: input.cleared ? 1 : 0,
        clearedAt: new Date(),
        universityId: su.uniId,
      }).onConflictDoUpdate({
        target: [financial_clearances.studentId, financial_clearances.termId],
        set: { isCleared: input.cleared ? 1 : 0, clearedAt: new Date() },
      });
      await appendAudit(tx, {
        actorUserId: user?.id ?? null,
        action: input.cleared ? 'FINANCE_TERM_CLEARED' : 'FINANCE_TERM_CLEARANCE_REVOKED',
        entityType: 'financial_clearances',
        entityId: input.studentId,
        details: JSON.stringify({ studentId: input.studentId, termId: input.termId, cleared: input.cleared, note: input.note ?? null }),
      });
    });
    return { ok: true };
  } catch (e) {
    return actionFail(e, { message: 'خطا در ثبت تسویهٔ نیمسال' });
  }
}
