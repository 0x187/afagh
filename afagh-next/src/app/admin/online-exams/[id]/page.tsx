import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, course_offerings, courses, departments, online_exam_pool_rules, online_exam_questions,
  online_exam_sections, question_bank_items, question_bank_options, schedules, staff as staffTable, users,
} from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ALLOWED, examContentLockedForPrivileged, isPrivileged, loadExamForUser, resolveExamBankOwnerStaffId, resolveExamUniversityId } from '@/lib/online-exam-access';
import { formatJalaliInput, parseFormalExamTypes, plannedStartText } from '@/lib/online-exam-builder';
import { normalizeLevelCuts } from '@/lib/online-exam-levels';
import { groupConsecutiveByCourse, isMergedOfferingKey } from '@/lib/online-exam-copy-core';
import type { QuestionSnapshot, ReviewMatrix } from '@/lib/online-exam-types';
import { copyExamFormAction, linkOfferingFormAction, listLinkTargetOfferings, unlinkOfferingFormAction } from '../actions';
import ExamBuilderClient from './ExamBuilderClient';

export const dynamic = 'force-dynamic';

export default async function ExamBuilderPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; msg?: string }>;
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

  // سیاست چنداستاده: استخر تصادفی از بانک کدام استاد کشیده می‌شود؟ (سازندهٔ استادِ
  // همین درس، وگرنه استاد اصلی ارائه) — نامش را در مرحلهٔ استخرها نشان می‌دهیم.
  const bankOwnerStaffId = await resolveExamBankOwnerStaffId(exam).catch(() => null);
  const [bankOwnerRow] = bankOwnerStaffId
    ? await db.select({ name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))` })
      .from(staffTable).innerJoin(users, eq(users.id, staffTable.userId))
      .where(eq(staffTable.id, bankOwnerStaffId)).limit(1)
    : [];
  const bankOwnerName = bankOwnerRow?.name?.trim() || null;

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

  // زمان برنامه‌ریزی‌شدهٔ امتحان این درس (schedules.scheduleType='EXAM') + سیاست‌های قفل از تنظیمات مدیر
  const [plannedSlot] = await db
    .select({ examDate: schedules.examDate, startTime: schedules.startTime })
    .from(schedules)
    .where(and(eq(schedules.offeringId, exam.offeringId), eq(schedules.scheduleType, 'EXAM')))
    .orderBy(asc(schedules.id))
    .limit(1);
  const plannedStart = plannedStartText(plannedSlot?.examDate, plannedSlot?.startTime);
  const formalTypes = parseFormalExamTypes(await getSetting('ONLINE_EXAM_FORMAL_TYPES'));
  const planningTypes = parseFormalExamTypes(await getSetting('ONLINE_EXAM_PLANNING_TYPES'));
  const maxDurationMinutes = Number(await getSetting('ONLINE_EXAM_MAX_DURATION_MINUTES')) || 120;
  const targetTotalScore = Number(await getSetting('ONLINE_EXAM_TARGET_TOTAL_SCORE')) || 0;

  // فهرست دروس (همراه کد گروه) برای پیشنهاد کد درسِ قابل تایپ در موتور طرح سؤال
  const courseRows = await db
    .select({ id: courses.id, code: courses.code, title: courses.title, groupCode: departments.departmentCode })
    .from(courses)
    .leftJoin(departments, eq(departments.id, courses.departmentId))
    .where(examUniversityId != null
      ? or(eq(courses.universityId, examUniversityId), isNull(courses.universityId))
      : undefined)
    .orderBy(asc(courses.title))
    .limit(2000);

  // 🔒 در وضعیت قفل محتوا (contentLocked) متن سؤال‌های بانک هم اصلاً به کلاینت ارسال نمی‌شود؛
  // و طبق سیاست امنیتی سؤال‌ها، مدیر/کارشناس (بدون پروندهٔ استاد) فهرست بانک را اصلاً نمی‌گیرد.
  const bank = contentLocked || !staff ? [] : await db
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

  // مقصدهای مجازِ اتصال — همان ترم، فعال، غیر از ارائه‌های از قبل متصل (برای استاد فقط مالِ خودش)
  const linkRes = await listLinkTargetOfferings(examId);
  const linkTargets = linkRes.ok ? linkRes.offerings : [];
  const linkGroups = groupConsecutiveByCourse(linkTargets);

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
    left join lateral (
      select d.id, d.title
      from "online_exam_offerings" eo2
      join "online_exam_defs" d on d.id = eo2."examId"
      where eo2."offeringId" = o.id and d."termId" = ${exam.termId}
      order by d.id desc
      limit 1
    ) x on true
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

  /* ارائه‌های متصل به همین آزمون (آزمون مشترک) — ارائهٔ اصلی + گروه‌های افزوده. */
  const linkedRes = await db.execute(sql`
    select o.id, c.title, o."groupNumber", o."sharedScheduleGroupKey" as "mergeKey",
           (o.id = ${exam.offeringId}) as "isPrimary"
    from "online_exam_offerings" eo
    join "course_offerings" o on o.id = eo."offeringId"
    join "courses" c on c.id = o."courseId"
    where eo."examId" = ${examId}
    order by (o.id = ${exam.offeringId}) desc, c.title, o."groupNumber"
  `);
  const linked = (linkedRes.rows as {
    id: number; title: string; groupNumber: number; mergeKey: string | null; isPrimary: boolean;
  }[]).map(r => ({
    ...r,
    id: Number(r.id),
    groupNumber: Number(r.groupNumber),
    isPrimary: r.isPrimary === true || String(r.isPrimary) === 'true',
  }));
  const linkedIds = new Set(linked.map(l => l.id));
  // اتصال/قطع گروه فقط پیش از انتشار/اجرا مجاز است (هم‌راستا با assertEditable).
  const linkEditable = exam.status === 'DRAFT';
  // مقصدهای کپی: همان فهرستِ اتصال (همان ترم/دانشگاه، فعال، غیر از ارائه‌های همین آزمون)
  const copyGroups = linkGroups;

  return (
    <div className="space-y-4">
      {sp.error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800" dir="rtl">
          {sp.error}
        </div>
      )}
      {sp.msg && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800" dir="rtl">
          {sp.msg}
        </div>
      )}

      {/* ابزارهای گروه‌دهی — هدر فرعی صفحه؛ توضیحات تکراری حذف شده است */}
      <nav dir="rtl" className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2">
        <span className="px-1 text-2xs font-black text-slate-700">ابزارهای گروه‌دهی:</span>
        <a href="#linked-groups"
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-2xs font-bold text-emerald-800 hover:bg-emerald-100">
          <span aria-hidden="true">🧩</span> گروه‌های آزمون ({linked.length})
        </a>
        {linkGroups.length > 0 && (
          <a href="#link-exam"
            className="rounded-lg border border-indigo-300 bg-indigo-50 px-2 py-1 text-2xs font-bold text-indigo-800 hover:bg-indigo-100">
            <span aria-hidden="true">🔗</span> افزودن گروه (آزمون مشترک)
          </a>
        )}
        {!contentLocked && copyGroups.length > 0 && (
          <a href="#copy-exam"
            className="rounded-lg border border-sky-300 bg-sky-50 px-2 py-1 text-2xs font-bold text-sky-800 hover:bg-sky-100">
            <span aria-hidden="true">📋</span> کپی آزمون
          </a>
        )}
        {contentLocked && (
          <span className="px-1 text-2xs text-amber-700">کپی تا پایان امتحان مجاز نیست.</span>
        )}
      </nav>

      <section id="linked-groups" dir="rtl" className="scroll-mt-24 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3">
        <h2 className="text-xs font-black text-emerald-900">
          <span aria-hidden="true">🧩</span> گروه‌های آزمون ({linked.length})
          {linked.length > 1 && <span className="mr-1 font-bold text-emerald-700">— آزمون مشترک</span>}
        </h2>
        {!linkEditable && (
          <p className="mt-1 text-2xs font-bold text-amber-700">پس از انتشار، تغییر گروه‌ها فقط پیش از شروع و توسط مدیر ممکن است.</p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {linked.map(l => (
            <div key={l.id} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-2xs">
              <span className="font-bold">{l.title}</span> · گروه {l.groupNumber}
              {isMergedOfferingKey(l.mergeKey) && <span title="ادغامی">  <span aria-hidden="true">🔗</span></span>}
              {l.isPrimary ? (
                <span className="mr-2 rounded bg-emerald-100 px-1.5 py-0.5 text-2xs font-bold text-emerald-800">ارائهٔ اصلی</span>
              ) : (
                !contentLocked && linkEditable && (
                  <form action={unlinkOfferingFormAction} className="mr-2 inline">
                    <input type="hidden" name="examId" value={examId} />
                    <input type="hidden" name="offeringId" value={l.id} />
                    <button type="submit" className="font-bold text-rose-700 hover:underline">حذف اتصال</button>
                  </form>
                )
              )}
            </div>
          ))}
        </div>
      </section>
      {siblings.length > 0 && (
        <section dir="rtl" className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-3">
          <h2 className="text-xs font-black text-indigo-900"><span aria-hidden="true">🔗</span> دروس ادغامی و گروه‌های همدرس</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {siblings.map(s => (
              <div key={s.id} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-2xs">
                <span className="font-bold">{s.title}</span> · گروه {s.groupNumber}
                {isMergedOfferingKey(s.mergeKey) && <span title="ادغامی (همجلسه)">  <span aria-hidden="true">🔗</span></span>}
                {linkedIds.has(s.id) ? (
                  <span className="mr-2 font-bold text-emerald-700"><span aria-hidden="true">✅</span> متصل به همین آزمون</span>
                ) : (
                  <>
                    {s.examId != null ? (
                      <Link prefetch={false} href={`/admin/online-exams/${s.examId}`} className="mr-2 font-bold text-sky-700 hover:underline">
                        {s.examTitle ?? 'آزمون'} ←
                      </Link>
                    ) : (
                      <span className="mr-2 text-slate-400">آزمونی ندارد</span>
                    )}
                    {/* اتصال یک‌کلیکی: بدون رفتن تا انتهای صفحه و انتخاب از فهرست بلند */}
                    {!contentLocked && linkEditable && (
                      <form action={linkOfferingFormAction} className="mr-1 inline">
                        <input type="hidden" name="examId" value={examId} />
                        <input type="hidden" name="offeringId" value={s.id} />
                        <button type="submit" title="همین گروه هم در این آزمون شرکت کند"
                          className="rounded bg-indigo-600 px-1.5 py-0.5 text-2xs font-bold text-white hover:bg-indigo-700">
                          
                          <span aria-hidden="true">🔗</span> اتصال
                        </button>
                      </form>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <ExamBuilderClient
      canApprove={isPrivileged(user)}
      bankOwnerName={bankOwnerName}
      contentLocked={contentLocked}
      canPreview={!isPrivileged(user)}
      formalTypes={formalTypes}
      planningTypes={planningTypes}
      plannedStart={plannedStart}
      maxDurationMinutes={maxDurationMinutes}
      targetTotalScore={targetTotalScore}
      exam={{
        id: exam.id,
        title: exam.title,
        description: exam.description,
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
        webcamIntervalSeconds: exam.webcamIntervalSeconds ?? 90,
        resultPolicy: exam.resultPolicy,
        reviewPolicy: exam.reviewPolicy,
        reviewMatrix: (exam.reviewMatrix as ReviewMatrix | null) ?? {},
        gradeComponent: exam.gradeComponent,
        gradeSyncMode: exam.gradeSyncMode,
        requireEduApproval: exam.requireEduApproval === 1,
        courseTitle: info ? `${info.courseTitle} — گروه ${info.groupNumber}` : '—',
        termTitle: info?.termTitle ?? '—',
        // نمایشِ صعودی (A1→C2) تا با دکمهٔ «درج نمونه» هم‌تراز باشد؛ ذخیره
        // همچنان با parseLevelCuts نزولی مرتب می‌شود.
        levelCuts: normalizeLevelCuts(exam.levelCuts).slice().sort((a, b) => a.minPercent - b.minPercent),
      }}
      sections={sections.map(s => ({ id: s.id, title: s.title, timeLimitMinutes: s.timeLimitMinutes, order: s.order }))}
      questions={questions.map(q => {
        // اگر snapshot ساخته شده است، متن و گزینه‌ها از snapshot قفل‌شده نمایش داده
        // می‌شوند نه از بانک زنده؛ تا سازنده با متن واقعیِ آزمونِ منتشرشده مواجه باشد.
        const snap = (q.snapshotJson as QuestionSnapshot | null) ?? null;
        return {
          id: q.id,
          questionId: q.questionId,
          sectionId: q.sectionId,
          order: q.order,
          score: Number(q.score ?? 0),
          poolGroupId: q.poolGroupId,
          type: contentLocked ? '🔒' : (snap?.type ?? q.type ?? '—'),
          stem: contentLocked ? '' : (snap?.stem ?? q.stem ?? '—'),
          hasSnapshot: q.snapshotJson != null,
          options: contentLocked
            ? []
            : snap?.options?.length
              ? snap.options.map(o => ({ label: o.label ?? '', body: o.body, isCorrect: o.isCorrect === true }))
              : (q.questionId == null ? [] : (optsByQ.get(q.questionId) ?? []).map(o => ({
                label: o.label ?? '', body: o.body, isCorrect: o.isCorrect === 1,
              }))),
        };
      })}
      pools={pools.map(p => ({
        id: p.id, tagFilter: p.tagFilter, typeFilter: p.typeFilter,
        difficultyMin: p.difficultyMin, difficultyMax: p.difficultyMax,
        drawCount: p.drawCount, scoreEach: Number(p.scoreEach ?? 0), drawMode: p.drawMode,
      }))}
      courses={courseRows}
      bank={bank.map(b => ({
        id: b.id, type: b.type, stem: b.stem, difficulty: b.difficulty,
        topicTags: b.topicTags, defaultScore: Number(b.defaultScore ?? 1), courseId: b.courseId,
      }))}
    />

      {!contentLocked && linkEditable && linkGroups.length > 0 && (
        <form action={linkOfferingFormAction} dir="rtl" id="link-exam"
          className="grid scroll-mt-24 grid-cols-1 items-end gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 md:grid-cols-4">
          <input type="hidden" name="examId" value={examId} />
          <div className="md:col-span-2">
            <div className="text-xs font-black text-slate-800"><span aria-hidden="true">🔗</span> افزودن گروه به این آزمون (مشترک)</div>
            <p className="mt-1 text-2xs leading-5 text-slate-500">گروه انتخاب‌شده در همین آزمون شرکت می‌کند؛ فقط پیش از انتشار.</p>
          </div>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            گروه/درس (همان ترم)
            <select name="offeringId" required className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
              <option value="">انتخاب گروه/درس…</option>
              {linkGroups.map(g => (
                <optgroup key={g.courseTitle} label={g.courseTitle}>
                  {g.offerings.map(o => (
                    <option key={o.id} value={o.id}>
                      {isMergedOfferingKey(o.mergeKey) ? '🔗 ' : ''}{g.courseTitle} — گروه {o.groupNumber}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button type="submit"
            className="mb-0.5 rounded-lg bg-indigo-700 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-800">
            اتصال به آزمون
          </button>
        </form>
      )}

      {/* 📋 کپی آزمون: برای همان درس در زمان دیگر، یا درس دیگر با محتوای یکسان */}
      {!contentLocked && copyGroups.length > 0 && (
        <form action={copyExamFormAction} dir="rtl" id="copy-exam"
          className="grid scroll-mt-24 grid-cols-1 items-end gap-3 rounded-2xl border border-sky-200 bg-sky-50/60 p-4 md:grid-cols-4">
          <input type="hidden" name="examId" value={examId} />
          <div className="md:col-span-1">
            <div className="text-xs font-black text-slate-800"><span aria-hidden="true">📋</span> کپی آزمون به گروه/درس دیگر</div>
            <p className="mt-1 text-2xs leading-5 text-slate-500">کپی پیش‌نویس با همان سؤال‌ها و بارم؛ زمان را بعداً تنظیم کنید.</p>
          </div>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            ارائهٔ مقصد (همان ترم)
            <select name="targetOfferingId" required className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
              <option value="">انتخاب گروه/درس…</option>
              {copyGroups.map(g => (
                <optgroup key={g.courseTitle} label={g.courseTitle}>
                  {g.offerings.map(o => (
                    <option key={o.id} value={o.id}>
                      {isMergedOfferingKey(o.mergeKey) ? '🔗 ' : ''}{g.courseTitle} — گروه {o.groupNumber}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block text-2xs font-bold text-slate-600 md:col-span-1">
            عنوان کپی (اختیاری)
            <input name="title" maxLength={200} placeholder="خالی بماند = همان عنوان آزمون"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <button type="submit"
            className="mb-0.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800">
            ساخت کپی
          </button>
        </form>
      )}
    </div>
  );
}
