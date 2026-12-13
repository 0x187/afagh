import { redirect } from 'next/navigation';
import { and, asc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, course_offerings, courses, online_exam_pool_rules, online_exam_questions,
  online_exam_sections, question_bank_items, question_bank_options,
} from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { ALLOWED, isPrivileged, loadExamForUser } from '@/lib/online-exam-access';
import { formatJalaliInput } from '@/lib/online-exam-builder';
import { normalizeLevelCuts } from '@/lib/online-exam-levels';
import type { ReviewMatrix } from '@/lib/online-exam-types';
import ExamBuilderClient from './ExamBuilderClient';

export const dynamic = 'force-dynamic';

export default async function ExamBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole(ALLOWED);
  const { id: rawId } = await params;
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
      exam.universityId != null
        ? or(eq(question_bank_items.universityId, exam.universityId), isNull(question_bank_items.universityId))
        : undefined,
    ))
    .orderBy(asc(question_bank_items.id))
    .limit(1000);

  return (
    <ExamBuilderClient
      canApprove={isPrivileged(user)}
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
        type: q.type ?? '—',
        stem: q.stem ?? '—',
        hasSnapshot: q.snapshotJson != null,
        options: (q.questionId != null ? optsByQ.get(q.questionId) ?? [] : []).map(o => ({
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
  );
}
