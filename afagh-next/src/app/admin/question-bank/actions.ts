'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { courses, question_bank_items, question_bank_options } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { auditChain } from '@/lib/audit-chain';
import type { AnswerKey, QuestionType } from '@/lib/online-exam-types';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TYPES: QuestionType[] = [
  'MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL', 'MATCHING', 'ORDERING',
  'ESSAY', 'DESCRIPTION',
];

export interface BankOptionInput {
  body: string;
  isCorrect?: boolean;
  matchKey?: string | null;
}

export interface BankQuestionInput {
  id?: number;
  courseId?: number | null;
  type: QuestionType;
  stem: string;
  score: number;
  negativeScore?: number;
  difficulty?: number | null;
  topicTags?: string | null;
  explanation?: string | null;
  status?: 'DRAFT' | 'APPROVED';
  options?: BankOptionInput[];
  answerKey?: AnswerKey | null;
}

type Result = { ok: true; id: number } | { ok: false; error: string };

const fail = (e: unknown): Result => ({
  ok: false,
  error: e instanceof Error ? e.message : 'ذخیرهٔ سؤال ناموفق بود.',
});

/** اعتبارسنجی و ساخت کلید نهایی — هیچ کلیدی از کلاینت بی‌بررسی ذخیره نمی‌شود. */
function normalizeInput(input: BankQuestionInput):
  | { ok: true; type: QuestionType; options: { label: string; body: string; isCorrect: boolean; matchKey: string | null }[]; key: AnswerKey | null }
  | { ok: false; error: string } {
  const type = input.type;
  if (!TYPES.includes(type)) return { ok: false, error: 'نوع سؤال پشتیبانی نمی‌شود.' };
  const stem = (input.stem ?? '').trim();
  if (stem.length < 3) return { ok: false, error: 'صورت سؤال باید حداقل ۳ نویسه باشد.' };
  if (stem.length > 5000) return { ok: false, error: 'صورت سؤال بیش از ۵۰۰۰ نویسه است.' };

  const score = Number(input.score);
  if (!Number.isFinite(score) || score < 0 || score > 1000) return { ok: false, error: 'بارم نامعتبر است.' };
  const negative = Math.max(0, Number(input.negativeScore ?? 0) || 0);

  const rawOptions = (input.options ?? [])
    .map(o => ({ body: String(o.body ?? '').trim(), isCorrect: Boolean(o.isCorrect), matchKey: (o.matchKey ?? '').trim() || null }))
    .filter(o => o.body !== '');
  if (rawOptions.length > 8) return { ok: false, error: 'حداکثر ۸ گزینه مجاز است.' };

  if (type === 'MCQ_SINGLE' || type === 'MCQ_MULTI') {
    if (rawOptions.length < 2) return { ok: false, error: 'حداقل دو گزینه لازم است.' };
    const correct = rawOptions.filter(o => o.isCorrect).length;
    if (correct === 0) return { ok: false, error: 'حداقل یک گزینه باید درست باشد.' };
    if (type === 'MCQ_SINGLE' && correct !== 1) return { ok: false, error: 'سؤال تک‌پاسخ فقط یک گزینهٔ درست دارد.' };
    const options = rawOptions.map((o, i) => ({ label: LETTERS[i] as string, body: o.body, isCorrect: o.isCorrect, matchKey: null }));
    return {
      ok: true, type, options,
      key: { kind: 'CHOICE', correctLabels: options.filter(o => o.isCorrect).map(o => o.label) },
    };
  }

  if (type === 'TRUE_FALSE') {
    const raw = input.answerKey;
    const truth = Boolean(raw && raw.kind === 'CHOICE' && raw.correctLabels.includes('TRUE'));
    const options = [
      { label: 'TRUE', body: 'درست', isCorrect: truth, matchKey: null },
      { label: 'FALSE', body: 'غلط', isCorrect: !truth, matchKey: null },
    ];
    return { ok: true, type, options, key: { kind: 'CHOICE', correctLabels: [truth ? 'TRUE' : 'FALSE'] } };
  }

  if (type === 'SHORT_ANSWER' || type === 'RANDOM_MATCHING') {
    const raw = input.answerKey;
    const accepted = raw && raw.kind === 'TEXT' ? raw.accepted.map(a => String(a).trim()).filter(Boolean) : [];
    if (accepted.length === 0) return { ok: false, error: 'حداقل یک پاسخ قابل‌قبول وارد کنید.' };
    return { ok: true, type, options: [], key: { kind: 'TEXT', accepted } };
  }

  if (type === 'NUMERICAL') {
    const raw = input.answerKey;
    const accepted = raw && raw.kind === 'NUMERIC'
      ? raw.accepted.map(Number).filter(n => Number.isFinite(n))
      : [];
    if (accepted.length === 0) return { ok: false, error: 'حداقل یک مقدار عددی درست وارد کنید.' };
    const tolerance = raw && raw.kind === 'NUMERIC' ? Math.max(0, Number(raw.tolerance) || 0) : 0;
    return { ok: true, type, options: [], key: { kind: 'NUMERIC', accepted, tolerance } };
  }

  if (type === 'MATCHING') {
    if (rawOptions.length < 2) return { ok: false, error: 'حداقل دو جفت لازم است.' };
    if (rawOptions.some(o => !o.matchKey)) return { ok: false, error: 'برای هر مورد، پاسخ متناظر را وارد کنید.' };
    const options = rawOptions.map((o, i) => ({
      label: LETTERS[i] as string, body: o.body, isCorrect: false, matchKey: o.matchKey as string,
    }));
    const pairs: Record<string, string> = {};
    options.forEach(o => { pairs[o.label] = o.matchKey as string; });
    return { ok: true, type, options, key: { kind: 'MATCH', pairs } };
  }

  if (type === 'ORDERING') {
    if (rawOptions.length < 2) return { ok: false, error: 'حداقل دو مورد برای مرتب‌سازی لازم است.' };
    const options = rawOptions.map((o, i) => ({ label: LETTERS[i] as string, body: o.body, isCorrect: false, matchKey: null }));
    return { ok: true, type, options, key: { kind: 'ORDER', order: options.map(o => o.label) } };
  }

  if (type === 'ESSAY') {
    return { ok: true, type, options: [], key: { kind: 'MANUAL' } };
  }

  return { ok: true, type, options: [], key: null };
}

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

export async function saveQuestionAction(input: BankQuestionInput): Promise<Result> {
  try {
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;

    const normalized = normalizeInput(input);
    if (!normalized.ok) return { ok: false, error: normalized.error };

    const courseId = input.courseId ? Number(input.courseId) : null;
    await assertCourse(courseId, universityId);

    const difficulty = input.difficulty != null && Number(input.difficulty) >= 1 && Number(input.difficulty) <= 5
      ? Math.round(Number(input.difficulty)) : null;

    const values = {
      universityId,
      courseId,
      type: normalized.type,
      stem: (input.stem ?? '').trim(),
      stemFormat: 'MARKDOWN',
      difficulty,
      topicTags: (input.topicTags ?? '').trim() || null,
      defaultScore: String(Number(input.score)),
      negativeScore: String(Math.max(0, Number(input.negativeScore ?? 0) || 0)),
      partialCreditMode: 'PROPORTIONAL',
      answerKeyJson: normalized.key,
      explanation: (input.explanation ?? '').trim() || null,
      status: input.status === 'APPROVED' ? 'APPROVED' : 'DRAFT',
      updatedAt: new Date(),
    };

    if (input.id) {
      const [existing] = await db
        .select({ id: question_bank_items.id })
        .from(question_bank_items)
        .where(and(
          eq(question_bank_items.id, input.id),
          universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
        ))
        .limit(1);
      if (!existing) return { ok: false, error: 'سؤال پیدا نشد یا به این دانشگاه تعلق ندارد.' };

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
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;
    if (!['DRAFT', 'APPROVED', 'RETIRED'].includes(status)) return { ok: false, error: 'وضعیت نامعتبر است.' };

    const [existing] = await db
      .select({ id: question_bank_items.id })
      .from(question_bank_items)
      .where(and(
        eq(question_bank_items.id, id),
        universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
      ))
      .limit(1);
    if (!existing) return { ok: false, error: 'سؤال پیدا نشد.' };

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
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;

    const [existing] = await db
      .select({ id: question_bank_items.id, usageCount: question_bank_items.usageCount })
      .from(question_bank_items)
      .where(and(
        eq(question_bank_items.id, id),
        universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
      ))
      .limit(1);
    if (!existing) return { ok: false, error: 'سؤال پیدا نشد.' };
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
