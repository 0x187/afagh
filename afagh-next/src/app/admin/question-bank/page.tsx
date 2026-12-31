import { redirect } from 'next/navigation';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, courses, departments, question_bank_items, question_bank_options } from '@/db/schema';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ALLOWED, isPrivileged } from '@/lib/online-exam-access';
import { getCurrentUniversity } from '@/lib/university-scope';
import QuestionBankClient from './QuestionBankClient';

export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function QuestionBankPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireRole(ALLOWED);
  // 🔒 سیاست امنیتی سؤال‌ها: هر استاد فقط سؤال‌های خودش را می‌بیند و مدیر/کارشناس
  // متن سؤال‌های اساتید را به هیچ شکلی نمی‌بیند — بانک سؤالات فقط ابزار استاد است.
  if (isPrivileged(user)) {
    redirect('/admin?error=' + encodeURIComponent('مدیریت بانک سؤالات فقط برای استاد در دسترس است (سیاست امنیتی سؤال‌ها).'));
  }
  const staff = await getStaffByUser(user.id);
  if (!staff) redirect('/professor?error=' + encodeURIComponent('پروندهٔ استاد پیدا نشد.'));
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = uni?.id ?? null;

  const sp = await searchParams;
  const get = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
  };
  const q = get('q').slice(0, 120);
  const type = get('type');
  const status = get('status');
  const courseParam = get('course');
  const difficultyParam = get('difficulty');
  const topicParam = get('topic').slice(0, 80);

  const ownerScope = and(
    eq(question_bank_items.ownerStaffId, staff.id),
    universityId ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId)) : undefined,
  );
  const filters = [ownerScope];
  // فیلترها روی سرور اعمال می‌شوند تا استادان با بیش از ۱۰۰۰ سؤال هم به سؤال‌های قدیمی دسترسی داشته باشند.
  if (q) filters.push(or(
    ilike(question_bank_items.stem, `%${q}%`),
    ilike(question_bank_items.topicTags, `%${q}%`),
  ));
  if (type) filters.push(eq(question_bank_items.type, type));
  if (status === 'DRAFT' || status === 'APPROVED' || status === 'RETIRED') {
    filters.push(eq(question_bank_items.status, status));
  }
  if (courseParam === 'general') filters.push(isNull(question_bank_items.courseId));
  else if (/^\d+$/.test(courseParam)) filters.push(eq(question_bank_items.courseId, Number(courseParam)));
  if (/^[1-5]$/.test(difficultyParam)) filters.push(eq(question_bank_items.difficulty, Number(difficultyParam)));
  if (topicParam) filters.push(ilike(question_bank_items.topicTags, `%${topicParam}%`));
  const where = and(...filters);

  const [stats] = await db.select({
    total: sql<number>`count(*)::int`,
    approved: sql<number>`count(*) filter (where ${question_bank_items.status} = 'APPROVED')::int`,
    draft: sql<number>`count(*) filter (where ${question_bank_items.status} = 'DRAFT')::int`,
    retired: sql<number>`count(*) filter (where ${question_bank_items.status} = 'RETIRED')::int`,
  }).from(question_bank_items).where(ownerScope);
  const [filteredCount] = await db.select({ total: sql<number>`count(*)::int` })
    .from(question_bank_items).where(where);

  const items = await db
    .select()
    .from(question_bank_items)
    .where(where)
    .orderBy(desc(question_bank_items.id))
    .limit(5000);

  const ids = items.map(i => i.id);
  const options = ids.length
    ? await db
      .select()
      .from(question_bank_options)
      .where(inArray(question_bank_options.questionId, ids))
      .orderBy(asc(question_bank_options.questionId), asc(question_bank_options.order))
    : [];

  // فهرست درس‌ها: فقط درس‌هایی که این استاد ارائه داده یا سؤالی برای آن‌ها دارد
  const taught = await db
    .select({ courseId: course_offerings.courseId })
    .from(course_offerings)
    .where(and(
      eq(course_offerings.professorId, staff.id),
      universityId ? or(eq(course_offerings.universityId, universityId), isNull(course_offerings.universityId)) : undefined,
    ));
  const taughtIds = new Set(taught.map(t => t.courseId).filter((x): x is number => x != null));
  const courseRows = await db
    .select({ id: courses.id, code: courses.code, title: courses.title, groupCode: departments.departmentCode })
    .from(courses)
    .leftJoin(departments, eq(departments.id, courses.departmentId))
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
      courses={courseRows.filter(c => taughtIds.has(c.id))}
      allCourses={courseRows}
      stats={{
        total: Number(stats?.total ?? 0),
        approved: Number(stats?.approved ?? 0),
        draft: Number(stats?.draft ?? 0),
        retired: Number(stats?.retired ?? 0),
      }}
      filteredTotal={Number(filteredCount?.total ?? 0)}
      initialFilters={{ q, type, course: courseParam, status, difficulty: difficultyParam, topic: topicParam }}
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
        mediaJson: i.mediaJson,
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
