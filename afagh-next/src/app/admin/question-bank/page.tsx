import { asc, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { courses, question_bank_items, question_bank_options } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import QuestionBankClient from './QuestionBankClient';

export const dynamic = 'force-dynamic';

export default async function QuestionBankPage() {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = uni?.id ?? null;

  const items = await db
    .select()
    .from(question_bank_items)
    .where(universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined)
    .orderBy(desc(question_bank_items.id))
    .limit(1000);

  const ids = items.map(i => i.id);
  const options = ids.length
    ? await db
      .select()
      .from(question_bank_options)
      .where(inArray(question_bank_options.questionId, ids))
      .orderBy(asc(question_bank_options.questionId), asc(question_bank_options.order))
    : [];

  const courseRows = await db
    .select({ id: courses.id, code: courses.code, title: courses.title })
    .from(courses)
    .where(universityId ? or(eq(courses.universityId, universityId), isNull(courses.universityId)) : undefined)
    .orderBy(asc(courses.title));

  const optionsByQuestion = new Map<number, typeof options>();
  for (const o of options) {
    const list = optionsByQuestion.get(o.questionId) ?? [];
    list.push(o);
    optionsByQuestion.set(o.questionId, list);
  }

  return (
    <QuestionBankClient
      courses={courseRows}
      items={items.map(i => ({
        id: i.id,
        type: i.type,
        stem: i.stem,
        courseId: i.courseId,
        score: Number(i.defaultScore ?? 0),
        negativeScore: Number(i.negativeScore ?? 0),
        difficulty: i.difficulty,
        topicTags: i.topicTags,
        explanation: i.explanation,
        status: i.status,
        usageCount: i.usageCount ?? 0,
        updatedAt: i.updatedAt ? i.updatedAt.toISOString() : null,
        answerKey: i.answerKeyJson as unknown,
        options: (optionsByQuestion.get(i.id) ?? []).map(o => ({
          label: o.label ?? '',
          body: o.body,
          isCorrect: o.isCorrect === 1,
          matchKey: o.matchKey,
        })),
      }))}
    />
  );
}
