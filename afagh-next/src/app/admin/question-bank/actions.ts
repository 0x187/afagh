'use server';

import { friendlyErrorMessage } from '@/lib/user-error';
import { revalidatePath } from 'next/cache';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { courses, question_bank_items, question_bank_options } from '@/db/schema';
import { requireRole, getStaffByUser } from '@/lib/auth';
import { ALLOWED, isPrivileged } from '@/lib/online-exam-access';
import { getCurrentUniversity } from '@/lib/university-scope';
import { auditChain } from '@/lib/audit-chain';

import { normalizeBankQuestion, type BankQuestionInput, type NormalizedBankQuestion } from '@/lib/question-bank-core';
import { normalizeQuestionMedia } from '@/lib/question-media';

export type { BankQuestionInput, BankOptionInput } from '@/lib/question-bank-core';

type Result = { ok: true; id: number } | { ok: false; error: string };

const fail = (e: unknown): Result => ({
  ok: false,
  error: friendlyErrorMessage(e, 'ذخیرهٔ سؤال ناموفق بود.'),
});

const normalizeInput = (input: BankQuestionInput): NormalizedBankQuestion => normalizeBankQuestion(input);

async function assertCourse(courseId: number | null, universityId: number | null): Promise<void> {
  if (courseId == null) return;
  const [row] = await db
    .select({ id: courses.id })
    .from(courses)
    .where(and(
      eq(courses.id, courseId),
      universityId ? or(eq(courses.universityId, universityId), isNull(courses.universityId)) : undefined,
    ))
    .limit(1);
  if (!row) throw new Error('درس انتخاب‌شده در این دانشگاه تعریف نشده است.');
}

/** گارد مشترک سیاست امنیتی بانک سؤال: فقط استاد، فقط سؤال‌های خودش. */
async function requireProfessorStaff() {
  const user = await requireRole(ALLOWED);
  if (isPrivileged(user)) {
    throw new Error('مدیریت بانک سؤالات فقط برای استاد در دسترس است (سیاست امنیتی سؤال‌ها).');
  }
  const staff = await getStaffByUser(user.id);
  if (!staff) throw new Error('پروندهٔ استاد پیدا نشد.');
  return { user, staff };
}

export async function saveQuestionAction(input: BankQuestionInput): Promise<Result> {
  try {
    const { user, staff } = await requireProfessorStaff();
    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;

    const normalized = normalizeInput(input);
    if (!normalized.ok) return { ok: false, error: normalized.error };

    const courseId = input.courseId ? Number(input.courseId) : null;
    await assertCourse(courseId, universityId);

    const difficulty = input.difficulty != null && Number(input.difficulty) >= 1 && Number(input.difficulty) <= 5
      ? Math.round(Number(input.difficulty)) : null;

    // فقط تصاویر بارگذاری‌شده توسط همین استاد قابل attaching است (جلوگیری از حدس کلید همکار)
    const ownPrefix = `exam-media/${staff.id}/`;
    const media = normalizeQuestionMedia(input.mediaJson).filter(m => m.key.startsWith(ownPrefix));

    const values = {
      universityId,
      courseId,
      ownerStaffId: staff.id,
      type: normalized.type,
      stem: (input.stem ?? '').trim(),
      stemFormat: 'MARKDOWN',
      mediaJson: media.length ? media : null,
      difficulty,
      topicTags: (input.topicTags ?? '').trim() || null,
      defaultScore: String(Number(input.score)),
      negativeScore: String(Math.max(0, Number(input.negativeScore ?? 0) || 0)),
      partialCreditMode: 'PROPORTIONAL',
      answerKeyJson: normalized.key,
      explanation: (input.explanation ?? '').trim() || null,
      status: input.status === 'APPROVED' ? 'APPROVED' : input.status === 'RETIRED' ? 'RETIRED' : 'DRAFT',
      updatedAt: new Date(),
    };

    if (input.id) {
      const [existing] = await db
        .select({ id: question_bank_items.id })
        .from(question_bank_items)
        .where(and(
          eq(question_bank_items.id, input.id),
          // 🔒 استاد فقط سؤال خودش را ویرایش می‌کند — حتی با حدس شناسه
          eq(question_bank_items.ownerStaffId, staff.id),
          universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
        ))
        .limit(1);
      if (!existing) return { ok: false, error: 'سؤال پیدا نشد یا متعلق به شما نیست.' };

      await db.transaction(async (tx) => {
        await tx.update(question_bank_items)
          .set({ ...values, version: sql`${question_bank_items.version} + 1` })
          .where(eq(question_bank_items.id, input.id as number));
        await tx.delete(question_bank_options).where(eq(question_bank_options.questionId, input.id as number));
        if (normalized.options.length) {
          await tx.insert(question_bank_options).values(normalized.options.map((o, i) => ({
            questionId: input.id as number,
            order: i,
            label: o.label,
            body: o.body,
            isCorrect: o.isCorrect ? 1 : 0,
            matchKey: o.matchKey,
          })));
        }
        await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_UPDATE', 'question_bank_items', input.id as number, {
          type: normalized.type, stem: values.stem.slice(0, 80),
        });
      });
      revalidatePath('/admin/question-bank');
      return { ok: true, id: input.id };
    }

    const id = await db.transaction(async (tx) => {
      const [item] = await tx.insert(question_bank_items).values({
        ...values,
        createdByUserId: user.id,
      }).returning({ id: question_bank_items.id });
      const newId = item?.id;
      if (!newId) throw new Error('درج سؤال ناموفق بود.');
      if (normalized.options.length) {
        await tx.insert(question_bank_options).values(normalized.options.map((o, i) => ({
          questionId: newId,
          order: i,
          label: o.label,
          body: o.body,
          isCorrect: o.isCorrect ? 1 : 0,
          matchKey: o.matchKey,
        })));
      }
      await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_CREATE', 'question_bank_items', newId, {
        type: normalized.type, stem: values.stem.slice(0, 80),
      });
      return newId;
    });

    revalidatePath('/admin/question-bank');
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function setQuestionStatusAction(id: number, status: 'DRAFT' | 'APPROVED' | 'RETIRED'): Promise<Result> {
  try {
    const { user, staff } = await requireProfessorStaff();
    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;
    if (!['DRAFT', 'APPROVED', 'RETIRED'].includes(status)) return { ok: false, error: 'وضعیت نامعتبر است.' };

    const [existing] = await db
      .select({ id: question_bank_items.id })
      .from(question_bank_items)
      .where(and(
        eq(question_bank_items.id, id),
        eq(question_bank_items.ownerStaffId, staff.id),
        universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
      ))
      .limit(1);
    if (!existing) return { ok: false, error: 'سؤال پیدا نشد یا متعلق به شما نیست.' };

    await db.transaction(async (tx) => {
      await tx.update(question_bank_items)
        .set({ status, updatedAt: new Date() })
        .where(eq(question_bank_items.id, id));
      await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_STATUS', 'question_bank_items', id, { status });
    });
    revalidatePath('/admin/question-bank');
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

/** حذف فقط وقتی سؤال هرگز در آزمونی استفاده نشده است؛ وگرنه بازنشسته می‌شود. */
export async function deleteQuestionAction(id: number): Promise<Result> {
  try {
    const { user, staff } = await requireProfessorStaff();
    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;

    const [existing] = await db
      .select({ id: question_bank_items.id, usageCount: question_bank_items.usageCount })
      .from(question_bank_items)
      .where(and(
        eq(question_bank_items.id, id),
        eq(question_bank_items.ownerStaffId, staff.id),
        universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
      ))
      .limit(1);
    if (!existing) return { ok: false, error: 'سؤال پیدا نشد یا متعلق به شما نیست.' };
    if ((existing.usageCount ?? 0) > 0) {
      return { ok: false, error: 'این سؤال در آزمون‌ها استفاده شده؛ فقط می‌توان بازنشسته‌اش کرد.' };
    }

    await db.transaction(async (tx) => {
      await tx.delete(question_bank_items).where(eq(question_bank_items.id, id));
      await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_DELETE', 'question_bank_items', id, {});
    });
    revalidatePath('/admin/question-bank');
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}
