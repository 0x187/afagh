import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, course_offerings, courses, online_exam_pool_rules, online_exam_questions,
  online_exam_sections, question_bank_items, question_bank_options,
} from '@/db/schema';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ALLOWED, examContentLockedForPrivileged, isPrivileged, loadExamForUser, resolveExamUniversityId } from '@/lib/online-exam-access';
import { formatJalaliInput } from '@/lib/online-exam-builder';
import { normalizeLevelCuts } from '@/lib/online-exam-levels';
import { groupConsecutiveByCourse, isMergedOfferingKey } from '@/lib/online-exam-copy-core';
import type { ReviewMatrix } from '@/lib/online-exam-types';
import { copyExamFormAction, listCopyTargetOfferings } from '../actions';
import ExamBuilderClient from './ExamBuilderClient';

export const dynamic = 'force-dynamic';

export default async function ExamBuilderPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await requireRole(ALLOWED);
  const { id: rawId } = await params;
  const sp = await searchParams;
  const examId = Number(rawId);
  if (!Number.isFinite(examId) || examId <= 0) redirect('/admin/online-exams?error=' + encodeURIComponent('شناسهٔ آزمون نامعتبر است.'));

  let exam;
  try {
    exam = await loadExamForUser(user, examId);
  } catch (e) {
    redirect('/admin/online-exams?error=' + encodeURIComponent(e instanceof Error ? e.message : 'دسترسی مجاز نیست.'));
  }

  const [info] = await db
    .select({
      courseTitle: courses.title,
      courseCode: courses.code,
      groupNumber: course_offerings.groupNumber,
      termTitle: academic_terms.title,
    })
    .from(course_offerings)
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .innerJoin(academic_terms, eq(academic_terms.id, course_offerings.termId))
    .where(eq(course_offerings.id, exam.offeringId))
    .limit(1);

  const [sections, questions, pools] = await Promise.all([
    db.select().from(online_exam_sections).where(eq(online_exam_sections.examId, examId)).orderBy(asc(online_exam_sections.order)),
    db.select({
      id: online_exam_questions.id,
      questionId: online_exam_questions.questionId,
      sectionId: online_exam_questions.sectionId,
      order: online_exam_questions.order,
      score: online_exam_questions.score,
      poolGroupId: online_exam_questions.poolGroupId,
      snapshotJson: online_exam_questions.snapshotJson,
      type: question_bank_items.type,
      stem: question_bank_items.stem,
    })
      .from(online_exam_questions)
      .leftJoin(question_bank_items, eq(question_bank_items.id, online_exam_questions.questionId))
      .where(eq(online_exam_questions.examId, examId))
      .orderBy(asc(online_exam_questions.order)),
    db.select().from(online_exam_pool_rules).where(eq(online_exam_pool_rules.examId, examId)).orderBy(asc(online_exam_pool_rules.id)),
  ]);

  const qIds = questions.map(q => q.questionId).filter((x): x is number => x != null);
  const opts = qIds.length
    ? await db.select().from(question_bank_options).where(inArray(question_bank_options.questionId, qIds)).orderBy(asc(question_bank_options.order))
    : [];
  const optsByQ = new Map<number, typeof opts>();
  for (const o of opts) {
    const list = optsByQ.get(o.questionId) ?? [];
    list.push(o);
    optsByQ.set(o.questionId, list);
  }

  const staff = isPrivileged(user) ? null : await getStaffByUser(user.id);

  // 🔒 سیاست امنیتی: مدیر/کارشناس تا پایان امتحان متن سؤالها و گزینهها را
  // نمیبیند (فقط فراداده: تعداد، بارم، نوع). استاد صاحب آزمون همیشه کامل.
  const contentLocked = isPrivileged(user) && examContentLockedForPrivileged(exam);

  // دانشگاهِ مؤثر (fallback به ارائه) — نه ستون خامِ آزمون؛ وگرنه آزمون‌های
  // قدیمی با universityId=NULL کل بانک سایر دانشگاه‌ها را نشان می‌دهند.
  const examUniversityId = await resolveExamUniversityId(exam);

  const bank = await db
    .select({
      id: question_bank_items.id,
      type: question_bank_items.type,
      stem: question_bank_items.stem,
      difficulty: question_bank_items.difficulty,
      topicTags: question_bank_items.topicTags,
      defaultScore: question_bank_items.defaultScore,
      courseId: question_bank_items.courseId,
    })
    .from(question_bank_items)
    .where(and(
      ne(question_bank_items.status, 'RETIRED'),
      examUniversityId != null
        ? or(eq(question_bank_items.universityId, examUniversityId), isNull(question_bank_items.universityId))
        : undefined,
      // 🔒 استاد فقط سؤالهای خودش را در بانک میبیند — سؤالهای همکاران پنهان است.
      staff ? eq(question_bank_items.ownerStaffId, staff.id) : undefined,
    ))
    .orderBy(asc(question_bank_items.id))
    .limit(1000);

  // مقصدهای مجازِ کپی — همان ترم، فعال، غیر از ارائهٔ خودِ آزمون (برای استاد فقط مالِ خودش)
  const copyRes = await listCopyTargetOfferings(examId);
  const copyTargets = copyRes.ok ? copyRes.offerings : [];
  const copyGroups = groupConsecutiveByCourse(copyTargets);

  /* 🔗 دروس ادغامی / گروههای همدرس — همانچیزی که استاد هنگام طراحی سؤال
     باید ببیند: کدام ارائهها همزماناند و آزمونشان کدام است تا بداند سؤالها
     را باید روی کدام گروهها کپی کند. */
  const [ownOffering] = await db
    .select({
      courseId: course_offerings.courseId,
      mergeKey: course_offerings.sharedScheduleGroupKey,
    })
    .from(course_offerings)
    .where(eq(course_offerings.id, exam.offeringId))
    .limit(1);
  const siblingsRes = await db.execute(sql`
    select o.id, c.title, o."groupNumber", o."sharedScheduleGroupKey" as "mergeKey",
           x.id as "examId", x.title as "examTitle"
    from "course_offerings" o
    join "courses" c on c.id = o."courseId"
    left join "online_exam_defs" x on x."offeringId" = o.id and x."termId" = ${exam.termId}
    where o."isActive" = 1 and o."termId" = ${exam.termId} and o.id <> ${exam.offeringId}
      and (
        ${ownOffering?.courseId != null ? sql`o."courseId" = ${ownOffering.courseId} or ` : sql``}
        ${ownOffering?.mergeKey && !ownOffering.mergeKey.startsWith('SOLO-')
          ? sql`(o."sharedScheduleGroupKey" = ${ownOffering.mergeKey} and o."sharedScheduleGroupKey" not like 'SOLO-%')`
          : sql`false`}
      )
      ${examUniversityId != null
        ? sql`and (o."universityId" = ${examUniversityId} or o."universityId" is null)`
        : sql``}
      ${staff ? sql`and (o."professorId" = ${staff.id} or exists (
        select 1 from "offering_professors" op where op."offeringId" = o.id and op."staffId" = ${staff.id}
      ))` : sql``}
    order by c.title, o."groupNumber", x.id desc
    limit 100
  `);
  const siblings = (siblingsRes.rows as {
    id: number; title: string; groupNumber: number; mergeKey: string | null;
    examId: number | null; examTitle: string | null;
  }[]).map(r => ({ ...r, id: Number(r.id), groupNumber: Number(r.groupNumber), examId: r.examId == null ? null : Number(r.examId) }));

  return (
    <div className="space-y-4">
      {sp.error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800" dir="rtl">
          {sp.error}
        </div>
      )}
      {siblings.length > 0 && (
        <section dir="rtl" className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-3">
          <h2 className="text-xs font-black text-indigo-900">🔗 دروس ادغامی و گروههای همدرسِ این ترم</h2>
          <p className="mt-0.5 text-2xs text-slate-600">
            اگر زمان امتحانِ این گروهها یکسان است، سؤالها را میتوانید از پایین همین صفحه («کپی آزمون») روی آنها کپی کنید —
            همراه با بارمبندی.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {siblings.map(s => (
              <div key={s.id} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-2xs">
                <span className="font-bold">{s.title}</span> · گروه {s.groupNumber}
                {isMergedOfferingKey(s.mergeKey) && <span title="ادغامی (همجلسه)"> 🔗</span>}
                {s.examId != null ? (
                  <Link prefetch={false} href={`/admin/online-exams/${s.examId}`} className="mr-2 font-bold text-sky-700 hover:underline">
                    {s.examTitle ?? 'آزمون'} ←
                  </Link>
                ) : (
                  <span className="mr-2 text-slate-400">آزمونی ندارد</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <ExamBuilderClient
      canApprove={isPrivileged(user)}
      contentLocked={contentLocked}
      exam={{
        id: exam.id,
        title: exam.title,
        status: exam.status,
        examType: exam.examType,
        deliveryMode: exam.deliveryMode,
        structureMode: exam.structureMode,
        gradingMode: exam.gradingMode,
        questionBehaviour: exam.questionBehaviour,
        gradingMethod: exam.gradingMethod,
        startAtText: formatJalaliInput(exam.startAt),
        endAtText: formatJalaliInput(exam.endAt),
        durationMinutes: exam.durationMinutes,
        graceSeconds: exam.graceSeconds,
        attemptsAllowed: exam.attemptsAllowed,
        passScore: exam.passScore == null ? '' : String(Number(exam.passScore)),
        shuffleQuestions: exam.shuffleQuestions === 1,
        shuffleOptions: exam.shuffleOptions === 1,
        questionsPerPage: exam.questionsPerPage,
        allowBackwardNav: exam.allowBackwardNav === 1,
        allowReviewBeforeSubmit: exam.allowReviewBeforeSubmit === 1,
        lockdownLevel: exam.lockdownLevel,
        webcamRequired: exam.webcamRequired === 1,
        resultPolicy: exam.resultPolicy,
        reviewPolicy: exam.reviewPolicy,
        reviewMatrix: (exam.reviewMatrix as ReviewMatrix | null) ?? {},
        gradeComponent: exam.gradeComponent,
        requireEduApproval: exam.requireEduApproval === 1,
        courseTitle: info ? `${info.courseTitle} — گروه ${info.groupNumber}` : '—',
        termTitle: info?.termTitle ?? '—',
        levelCuts: normalizeLevelCuts(exam.levelCuts),
      }}
      sections={sections.map(s => ({ id: s.id, title: s.title, timeLimitMinutes: s.timeLimitMinutes, order: s.order }))}
      questions={questions.map(q => ({
        id: q.id,
        questionId: q.questionId,
        sectionId: q.sectionId,
        order: q.order,
        score: Number(q.score ?? 0),
        poolGroupId: q.poolGroupId,
        type: contentLocked ? '🔒' : (q.type ?? '—'),
        stem: contentLocked ? '' : (q.stem ?? '—'),
        hasSnapshot: q.snapshotJson != null,
        options: contentLocked || q.questionId == null ? [] : (optsByQ.get(q.questionId) ?? []).map(o => ({
          label: o.label ?? '', body: o.body, isCorrect: o.isCorrect === 1,
        })),
      }))}
      pools={pools.map(p => ({
        id: p.id, tagFilter: p.tagFilter, typeFilter: p.typeFilter,
        difficultyMin: p.difficultyMin, difficultyMax: p.difficultyMax,
        drawCount: p.drawCount, scoreEach: Number(p.scoreEach ?? 0), drawMode: p.drawMode,
      }))}
      bank={bank.map(b => ({
        id: b.id, type: b.type, stem: b.stem, difficulty: b.difficulty,
        topicTags: b.topicTags, defaultScore: Number(b.defaultScore ?? 1), courseId: b.courseId,
      }))}
    />

      {!contentLocked && copyGroups.length > 0 && (
        <form action={copyExamFormAction} dir="rtl"
          className="grid grid-cols-1 items-end gap-3 rounded-2xl border border-sky-200 bg-sky-50/60 p-4 md:grid-cols-4">
          <input type="hidden" name="examId" value={examId} />
          <div className="md:col-span-1">
            <div className="text-xs font-black text-slate-800">📋 کپی آزمون به گروه دیگر</div>
            <p className="mt-1 text-2xs leading-5 text-slate-500">
              کل آزمون — سؤال‌ها با همان بارم‌بندی، بخش‌ها و استخر تصادفی — به
              ارائهٔ دیگرِ همین ترم کپی می‌شود و به‌صورت پیش‌نویس ساخته می‌گردد؛
              پس از بازبینی، آن را منتشر کنید.
            </p>
          </div>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            ارائهٔ مقصد (همان ترم)
            <select name="targetOfferingId" required className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
              <option value="">انتخاب گروه/درس…</option>
              {copyGroups.map(g => (
                <optgroup key={g.courseTitle} label={g.courseTitle}>
                  {g.offerings.map(o => (
                    <option key={o.id} value={o.id}>
                      {isMergedOfferingKey(o.mergeKey) ? '🔗 ' : ''}گروه {o.groupNumber}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            عنوان (اختیاری)
            <input name="title" maxLength={200} placeholder={exam.title}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs" />
          </label>
          <button type="submit"
            className="mb-0.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800">
            کپی کن
          </button>
        </form>
      )}
    </div>
  );
}
