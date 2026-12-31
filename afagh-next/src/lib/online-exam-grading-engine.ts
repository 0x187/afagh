import 'server-only';

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, courses, enrollments, grade_change_log,
  online_exam_attempt_questions, online_exam_attempts, online_exam_defs,
  online_exam_grade_syncs, online_exam_result_publications, students, users,
  user_notification_prefs,
} from '@/db/schema';
import { examContentLockedForPrivileged, isPrivileged, loadExamForUser } from '@/lib/online-exam-access';
import type { SessionUser } from '@/lib/auth';
import { auditChain } from '@/lib/audit-chain';
import { notifyUserMultichannel } from '@/lib/messaging';
import {
  examStudentLabel, examSystemUrl, gradeFinalizedText, resultsPublishedText,
} from '@/lib/exam-notification-templates';
import { createLogger } from '@/lib/logger';
import { formatJalaliDateTime } from '@/lib/calendar';
import { examFileUrl } from '@/lib/exam-file-url';
import { gradeQuestion } from '@/lib/online-exam-grading';
import { analyzeItems, examSummaryOf, scoreDistribution, type AnalysisRow } from '@/lib/online-exam-analysis';
import { asLevelResult, levelDistribution, resolveLevel } from '@/lib/online-exam-levels';
import { resolveMatchAnswer, sanitizeQuestion } from '@/lib/online-exam-attempt';
import { optionLabelFa } from '@/lib/option-labels';
import { pickAttemptScore } from '@/lib/online-exam-core';
import {
  applyExamScoreToEnrollment, componentFieldFor, normalizeGradeSyncMode,
  syncStatusForPublish, type GradeSyncMode,
} from '@/lib/online-exam-grade-sync';
import type { GradingMethod, QuestionSnapshot, StudentAnswer } from '@/lib/online-exam-types';

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error ? e.message : 'عملیات ناموفق بود.',
});

const log = createLogger({ mod: 'online-exam-grading' });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * اعمال یک ردیف هم‌گام‌سازی روی کارنامه در همان تراکنش.
 * نمرهٔ قطعی‌شده (FINALIZED) و جزء نامعتبر با خطای روشن رد می‌شوند؛
 * هر نوشتن با grade_change_log ثبت می‌شود.
 */
async function applySyncRowToTranscript(
  tx: Tx,
  args: { enrollmentId: number; component: string; score20: number | null; actorUserId: number; reason: string },
): Promise<{ ok: true; previousGrade: string | null; newGradeValue: string } | { ok: false; error: string }> {
  if (args.score20 == null || !Number.isFinite(args.score20)) {
    return { ok: false, error: 'نمرهٔ پیشنهادی برای اعمال در کارنامه موجود نیست.' };
  }
  const [en] = await tx.select({
    id: enrollments.id,
    studentId: enrollments.studentId,
    offeringId: enrollments.offeringId,
    gradeValue: enrollments.gradeValue,
    gradeStatus: enrollments.gradeStatus,
    midtermScore: enrollments.midtermScore,
    finalExamScore: enrollments.finalExamScore,
    homeworkScore: enrollments.homeworkScore,
    participationScore: enrollments.participationScore,
    practicalScore: enrollments.practicalScore,
  }).from(enrollments).where(eq(enrollments.id, args.enrollmentId)).for('update').limit(1);
  if (!en) return { ok: false, error: 'ردیف ثبت‌نام پیدا نشد.' };

  const res = applyExamScoreToEnrollment(en, args.component, args.score20);
  if (!res.ok) return { ok: false, error: res.error };

  const patch: Record<string, string> = { gradeValue: res.newGradeValue, gradeStatus: 'DRAFT' };
  patch[res.field] = res.fieldValue;
  await tx.update(enrollments)
    .set(patch as unknown as Partial<typeof enrollments.$inferInsert>)
    .where(eq(enrollments.id, args.enrollmentId));

  await tx.insert(grade_change_log).values({
    enrollmentId: args.enrollmentId,
    studentId: en.studentId,
    offeringId: en.offeringId,
    action: 'ADMIN_OVERRIDE',
    oldGradeValue: res.previousGrade,
    newGradeValue: res.newGradeValue,
    oldGradeStatus: en.gradeStatus,
    newGradeStatus: 'DRAFT',
    reason: args.reason,
    actorUserId: args.actorUserId,
    actorRole: 'ADMIN',
  });

  return { ok: true, previousGrade: res.previousGrade, newGradeValue: res.newGradeValue };
}

/** P1-E3: اعلان «نمره نهایی شد» برای دانشجو — با احترام به ترجیح examEvents.
 *  متن کامل: نام درس، نام/شمارهٔ دانشجو، عنوان آزمون، نمره و نشانی سامانه. */
async function notifyGradePublished(args: {
  userId: number; examTitle: string; courseTitle: string; studentName: string;
  score: number; max: number; attemptId: number;
}): Promise<void> {
  try {
    const [pref] = await db.select({ examEvents: user_notification_prefs.examEvents })
      .from(user_notification_prefs)
      .where(eq(user_notification_prefs.userId, args.userId))
      .limit(1);
    if (pref && pref.examEvents === 0) return;
    const pageUrl = await examSystemUrl('/student/online-exams');
    const text = gradeFinalizedText({
      course: args.courseTitle, exam: args.examTitle, student: args.studentName,
      score: args.score, max: args.max, attemptId: args.attemptId, pageUrl,
    });
    await notifyUserMultichannel({
      userId: args.userId,
      eventCode: 'EXAM_GRADE_PUBLISHED',
      text,
    });
  } catch (e) {
    log.warn('exam_grade_notify_failed', { err: e instanceof Error ? e.message : String(e) });
  }
}

// ─────────────────────────── صف تصحیح ───────────────────────────

export interface GradingQueueRow {
  attemptId: number;
  studentName: string;
  studentCode: string;
  attemptNo: number;
  status: string;
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  submittedAt: string | null;
  pendingManual: number;
  /** برچسب سطح تعیین‌شده (اگر آزمون تعیین سطح باشد و تصحیح کامل شده باشد). */
  level: string | null;
  /** آخرین اعتراض به نمرهٔ همین تلاش (در صفحهٔ تصحیح دیده میشود). */
  objectionId: number | null;
  objectionStatus: string | null;
  objectionReason: string | null;
  objectionCreatedAt: string | null;
}

export interface ExamGradeSyncMeta {
  gradeSyncMode: GradeSyncMode;
  gradeComponent: string;
  canApplySyncs: boolean;
  pending: number;
  applied: number;
  failed: number;
  reportOnly: number;
}

export async function listGrading(
  user: SessionUser,
  examId: number,
): Promise<{ ok: true; rows: GradingQueueRow[]; exam: ExamGradeSyncMeta } | { ok: false; error: string }> {
  try {
    const exam = await loadExamForUser(user, examId);
    const syncCounts = await db.select({
      status: online_exam_grade_syncs.status,
      n: sql<number>`count(*)::int`,
    }).from(online_exam_grade_syncs)
      .where(eq(online_exam_grade_syncs.examId, examId))
      .groupBy(online_exam_grade_syncs.status);
    const countOf = (st: string) => Number(syncCounts.find(c => c.status === st)?.n ?? 0);
    const examMeta: ExamGradeSyncMeta = {
      gradeSyncMode: normalizeGradeSyncMode(exam.gradeSyncMode),
      gradeComponent: String(exam.gradeComponent ?? 'NONE'),
      canApplySyncs: isPrivileged(user),
      pending: countOf('PENDING'),
      applied: countOf('APPLIED'),
      failed: countOf('FAILED'),
      reportOnly: countOf('REPORT_ONLY'),
    };
    const res = await db.execute(sql`
      select a.id, a."attemptNo", a.status, a.score, a."maxScore", a."percentage", a."submittedAt", a."levelResult",
             trim(concat(u."firstName", ' ', u."lastName")) as "studentName", s."studentCode",
             (select count(*) from "online_exam_attempt_questions" q
               where q."attemptId" = a.id and q."finalScore" is null)::int as pending,
             ob.id as objection_id, ob.status as objection_status,
             ob."reasonText" as objection_reason, ob."createdAt" as objection_created_at
      from "online_exam_attempts" a
      join "students" s on s.id = a."studentId"
      join "users" u on u.id = s."userId"
      /* آخرین اعتراض به نمرهٔ همین تلاش — تا استاد در صف تصحیح ببیند و
         بتواند نمره را بازبینی/اصلاح کند. */
      left join lateral (
        select r.id, r.status, r."reasonText", r."createdAt"
        from "online_exam_review_requests" r
        where r."attemptId" = a.id and r.kind = 'OBJECTION'
        order by r.id desc limit 1
      ) ob on true
      where a."examId" = ${examId}
        and a.status in ('SUBMITTED','GRADING','GRADED','PUBLISHED')
      order by case when a.status in ('SUBMITTED','GRADING') then 0
                    when ob.status = 'OBJECTION_PENDING' then 1 else 2 end,
               a."submittedAt" desc nulls last
      limit 500
    `);
    const rows = (res.rows as unknown as Record<string, unknown>[]).map(r => ({
      attemptId: Number(r.id),
      studentName: String(r.studentName ?? ''),
      studentCode: String(r.studentCode ?? ''),
      attemptNo: Number(r.attemptNo ?? 1),
      status: String(r.status),
      score: r.score == null ? null : Number(r.score),
      maxScore: r.maxScore == null ? null : Number(r.maxScore),
      percentage: r.percentage == null ? null : Number(r.percentage),
      submittedAt: r.submittedAt ? new Date(r.submittedAt as string).toISOString() : null,
      pendingManual: Number(r.pending ?? 0),
      level: asLevelResult(r.levelResult)?.label ?? null,
      objectionId: r.objection_id == null ? null : Number(r.objection_id),
      objectionStatus: r.objection_status == null ? null : String(r.objection_status),
      objectionReason: r.objection_reason == null ? null : String(r.objection_reason),
      objectionCreatedAt: r.objection_created_at
        ? new Date(r.objection_created_at as string).toISOString() : null,
    }));
    return { ok: true, rows, exam: examMeta };
  } catch (e) {
    return fail(e);
  }
}

export interface GradingQuestionView {
  aqId: number;
  type: string;
  stem: string;
  score: number;
  autoScore: number | null;
  manualScore: number | null;
  finalScore: number | null;
  gradingStatus: string;
  graderComment: string | null;
  studentText: string | null;
  files: { id: string; name: string; url: string }[];
  selected: string | null;
  correctLabels: string[];
  explanation: string | null;
  /** گزینه‌ها به همان ترتیب و برچسب نمایشی که دانشجو دیده است. */
  options: { label: string; body: string; isCorrect: boolean }[];
  /** پاسخ کامل خوانا (شامل متن گزینه، عدد، جفت‌ها، ترتیب). */
  answerView: string | null;
  correctView: string | null;
  /** درستی پاسخ خودکار؛ برای تشریحی/توضیحی null است. */
  isCorrect: boolean | null;
  media: { key: string; name?: string }[];
}

export interface GradingObjectionView {
  id: number;
  status: string;
  reasonText: string;
  createdAt: string;
  professorReply: string | null;
  professorReplyAt: string | null;
}

export async function getAttemptForGrading(
  user: SessionUser,
  examId: number,
  attemptId: number,
): Promise<
  | {
      ok: true;
      attempt: GradingQueueRow;
      questions: GradingQuestionView[];
      objection: GradingObjectionView | null;
    }
  | { ok: false; error: string }
> {
  try {
    const exam = await loadExamForUser(user, examId);
    // 🔒 سیاست امنیتی محتوا: مدیر/کارشناس تا پایان پنجرهٔ امتحان متن سؤالها
    // (حتی از snapshot تلاشها) را نمیبیند. استاد صاحب آزمون مستثناست.
    if (isPrivileged(user) && examContentLockedForPrivileged(exam)) {
      return { ok: false, error: '🔒 تا پایان امتحان، دیدن سؤالها برای مدیر/کارشناس مجاز نیست (سیاست امنیتی).' };
    }
    const [attempt] = await db.select().from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.examId, examId)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش برای این آزمون پیدا نشد.' };

    const [stu] = await db
      .select({ name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`, code: students.studentCode })
      .from(students).innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.id, attempt.studentId)).limit(1);

    const aqs = await db.select().from(online_exam_attempt_questions)
      .where(eq(online_exam_attempt_questions.attemptId, attemptId))
      .orderBy(asc(online_exam_attempt_questions.order));

    const questions: GradingQuestionView[] = [];
    for (const aq of aqs) {
      const snapshot = aq.snapshotJson as QuestionSnapshot;
      const render = (aq.renderOptionsJson as { targetKey?: Record<string, string>; optionOrder?: string[] } | null) ?? {};
      const raw = (aq.answerJson as StudentAnswer | null) ?? null;
      const resolved = resolveMatchAnswer(raw, render);

      const files: { id: string; name: string; url: string }[] = [];
      if (resolved?.kind === 'FILE') {
        const list = resolved.files ?? (resolved.fileId ? [{ id: resolved.fileId, name: 'فایل' }] : []);
        for (const f of list) {
          // لینک امن از طریق اپ (نه presign با میزبان داخلی minio:9000)
          files.push({ id: f.id, name: f.name, url: examFileUrl(f.id) });
        }
      }

      // نمایش کامل پاسخ و کلید، مطابق همان ترتیب گزینه‌هایی که دانشجو دیده است
      const key = snapshot.answerKey ?? null;
      const bodyOf = (label: string) => snapshot.options?.find(o => o.label === label)?.body ?? label;
      const optionOrder = render.optionOrder ?? (snapshot.options ?? []).map(o => o.label);
      const displayLabelOf = (canonical: string) => {
        const i = optionOrder.indexOf(canonical);
        return optionLabelFa(i >= 0 ? String.fromCharCode(65 + i) : canonical);
      };
      const shownOptions = sanitizeQuestion(snapshot, render).options.map(o => ({
        label: displayLabelOf(o.label), body: o.body,
        isCorrect: key?.kind === 'CHOICE' ? key.correctLabels.includes(o.label) : false,
      }));
      let correctView: string | null = null;
      if (key) {
        if (key.kind === 'CHOICE') correctView = key.correctLabels.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join('، ');
        else if (key.kind === 'TEXT') correctView = key.accepted.join(' | ');
        else if (key.kind === 'NUMERIC') correctView = `${key.accepted.join(' | ')}${key.tolerance > 0 ? ` (تلورانس ±${key.tolerance})` : ''}`;
        else if (key.kind === 'MATCH') correctView = Object.entries(key.pairs).map(([l, v]) => `${displayLabelOf(l)} → ${v}`).join(' · ');
        else if (key.kind === 'ORDER') correctView = key.order.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join(' → ');
      }
      let answerView: string | null = null;
      if (resolved) {
        if (resolved.kind === 'CHOICE') {
          answerView = resolved.selected.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join('، ') || 'بی‌پاسخ';
          if (resolved.selected.length === 1 && resolved.selected[0] === 'TRUE') answerView = 'درست';
          else if (resolved.selected.length === 1 && resolved.selected[0] === 'FALSE') answerView = 'غلط';
        } else if (resolved.kind === 'TEXT') answerView = resolved.text || 'بی‌پاسخ';
        else if (resolved.kind === 'NUMERIC') answerView = resolved.value;
        else if (resolved.kind === 'MATCH') answerView = Object.entries(resolved.pairs).map(([l, v]) => `${displayLabelOf(l)} → ${v}`).join(' · ') || 'بی‌پاسخ';
        else if (resolved.kind === 'ORDER') answerView = resolved.order.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join(' → ');
        else if (resolved.kind === 'FILE') answerView = [resolved.text, (resolved.files ?? []).length ? `${(resolved.files ?? []).length} فایل پیوست` : ''].filter(Boolean).join(' — ') || 'بی‌پاسخ';
      }
      const graded = gradeQuestion({ snapshot, answer: resolved, maxScore: Number(aq.score ?? 0) });
      const isCorrect = snapshot.type === 'DESCRIPTION' || snapshot.type === 'ESSAY' || graded.needsManual
        ? null : graded.correct;

      questions.push({
        aqId: aq.id,
        type: snapshot.type,
        stem: snapshot.stem,
        score: Number(aq.score ?? 0),
        autoScore: aq.autoScore == null ? null : Number(aq.autoScore),
        manualScore: aq.manualScore == null ? null : Number(aq.manualScore),
        finalScore: aq.finalScore == null ? null : Number(aq.finalScore),
        gradingStatus: aq.gradingStatus,
        graderComment: aq.graderComment,
        studentText: (() => {
          if (!resolved) return null;
          if (resolved.kind === 'TEXT') return resolved.text;
          if (resolved.kind === 'FILE') return resolved.text ?? null;
          return null;
        })(),
        files,
        selected: resolved?.kind === 'CHOICE' ? resolved.selected.join(',') : null,
        correctLabels: snapshot.answerKey?.kind === 'CHOICE' ? snapshot.answerKey.correctLabels : [],
        explanation: snapshot.explanation ?? null,
        options: shownOptions,
        answerView,
        correctView,
        isCorrect,
        media: snapshot.media ?? [],
      });
    }

    // آخرین اعتراض به نمرهٔ همین تلاش (برای نمایش و تصحیح مجدد در صفحهٔ تصحیح)
    const [obRow] = await db.execute(sql`
      select r.id, r.status, r."reasonText", r."createdAt", r."professorReply", r."professorReplyAt"
      from "online_exam_review_requests" r
      where r."attemptId" = ${attemptId} and r.kind = 'OBJECTION'
      order by r.id desc limit 1
    `).then(res => res.rows as unknown as Record<string, unknown>[]);
    const objection: GradingObjectionView | null = obRow ? {
      id: Number(obRow.id),
      status: String(obRow.status),
      reasonText: String(obRow.reasonText ?? ''),
      createdAt: new Date(obRow.createdAt as string).toISOString(),
      professorReply: obRow.professorReply == null ? null : String(obRow.professorReply),
      professorReplyAt: obRow.professorReplyAt
        ? new Date(obRow.professorReplyAt as string).toISOString() : null,
    } : null;

    return {
      ok: true,
      attempt: {
        attemptId: attempt.id,
        studentName: stu?.name ?? '',
        studentCode: stu?.code ?? '',
        attemptNo: attempt.attemptNo,
        status: attempt.status,
        score: attempt.score == null ? null : Number(attempt.score),
        maxScore: attempt.maxScore == null ? null : Number(attempt.maxScore),
        percentage: attempt.percentage == null ? null : Number(attempt.percentage),
        submittedAt: attempt.submittedAt ? attempt.submittedAt.toISOString() : null,
        pendingManual: questions.filter(q => q.finalScore == null).length,
        level: asLevelResult(attempt.levelResult)?.label ?? null,
        objectionId: objection?.id ?? null,
        objectionStatus: objection?.status ?? null,
        objectionReason: objection?.reasonText ?? null,
        objectionCreatedAt: objection?.createdAt ?? null,
      },
      questions,
      objection,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function saveManualGrade(
  user: SessionUser,
  examId: number,
  attemptId: number,
  aqId: number,
  manualScore: number,
  comment: string | null,
): Promise<{ ok: true; status: string; score: number; maxScore: number; pending: number; level: string | null; studentUserId: number | null; examTitle: string } | { ok: false; error: string }> {
  try {
    const exam = await loadExamForUser(user, examId);
    if (isPrivileged(user) && examContentLockedForPrivileged(exam)) {
      throw new Error('🔒 تا پایان امتحان، تصحیح برای مدیر/کارشناس مجاز نیست (سیاست امنیتی).');
    }
    if (!Number.isFinite(manualScore) || manualScore < 0) throw new Error('نمره نامعتبر است.');

    const result = await db.transaction(async (tx) => {
      const [attempt] = await tx.select().from(online_exam_attempts)
        .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.examId, examId)))
        .for('update').limit(1);
      if (!attempt) throw new Error('تلاش پیدا نشد.');
      if (attempt.status === 'IN_PROGRESS') throw new Error('تلاش هنوز ارسال نشده است.');

      const [aq] = await tx.select().from(online_exam_attempt_questions)
        .where(and(
          eq(online_exam_attempt_questions.id, aqId),
          eq(online_exam_attempt_questions.attemptId, attemptId),
        )).limit(1);
      if (!aq) throw new Error('سؤال تلاش پیدا نشد.');
      const maxScore = Number(aq.score ?? 0);
      if (manualScore > maxScore) throw new Error(`نمره نمی‌تواند از بارم سؤال (${maxScore}) بیشتر باشد.`);
      // مدیر/کارشناس فقط سؤالات تشریحی/دستی را می‌تواند تصحیح کند، نه سؤالات عینی با کلید خودکار.
      const objectiveTypes = new Set([
        'MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'RANDOM_MATCHING',
        'NUMERICAL', 'MATCHING', 'ORDERING', 'DESCRIPTION',
      ]);
      if (isPrivileged(user) && objectiveTypes.has((aq.snapshotJson as QuestionSnapshot | null)?.type ?? '')) {
        throw new Error('تصحیح دستی سؤالات عینی فقط توسط استاد/مصحح مجاز است (سیاست امنیتی).');
      }

      await tx.update(online_exam_attempt_questions).set({
        manualScore: String(manualScore),
        finalScore: String(manualScore),
        gradingStatus: 'MANUAL_GRADED',
        graderUserId: user.id,
        graderComment: comment?.trim() || null,
      }).where(eq(online_exam_attempt_questions.id, aqId));

      const all = await tx.select().from(online_exam_attempt_questions)
        .where(eq(online_exam_attempt_questions.attemptId, attemptId));
      // «توضیح» نمره‌دار نیست و در مخرج یا انتظار تصحیح دستی حساب نمی‌شود
      const gradedRows = all.filter(q => (q.snapshotJson as QuestionSnapshot | null)?.type !== 'DESCRIPTION');
      const beforePending = gradedRows.filter(q => q.finalScore == null).length;
      // تعداد سؤالات باقی‌مانده که هنوز نمره ندارند (مستقل از این‌که aqId قبلاً نمره داشته باشد یا نه)
      const pending = gradedRows.filter(q => q.id !== aqId && q.finalScore == null).length;
      // کف صفر حتی وقتی جمع نمره‌های منفی چند سؤال از صفر پایین‌تر برود.
      const score = Math.round((Math.max(0, gradedRows.reduce((s, q) => s + Number(q.finalScore ?? 0), 0)) + Number.EPSILON) * 100) / 100;
      const max = gradedRows.reduce((s, q) => s + Number(q.score ?? 0), 0);
      const percentage = max > 0 ? Math.round(((score / max) * 100 + Number.EPSILON) * 100) / 100 : 0;

      const [exam] = await tx.select({ passScore: online_exam_defs.passScore, levelCuts: online_exam_defs.levelCuts, title: online_exam_defs.title })
        .from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
      const passed = pending > 0 || exam?.passScore == null
        ? null
        : ((percentage / 100) * 20 >= Number(exam.passScore) ? 1 : 0);
      const level = pending > 0 ? null : resolveLevel(exam?.levelCuts, percentage);

      // تصحیح مجدد پس از انتشار نباید وضعیت PUBLISHED را به GRADED برگرداند
      // (وگرنه نتیجه طبق resultPolicy از دید دانشجو پنهان میشود).
      const status = pending > 0 ? 'GRADING' : (attempt.status === 'PUBLISHED' ? 'PUBLISHED' : 'GRADED');
      await tx.update(online_exam_attempts).set({
        status,
        score: String(score),
        maxScore: String(max),
        percentage: String(percentage),
        passed,
        levelResult: level,
      }).where(eq(online_exam_attempts.id, attemptId));

      // وقتی نتایج قبلاً منتشر شده و ردیف هم‌گام‌سازی وجود دارد، تصحیح مجدد
      // نمرهٔ مقیاس ۲۰ و تلاش مرجع آن را به‌روز می‌کند تا گزارش/کارنامه کهنه نماند.
      if (pending === 0) {
        const score20 = Math.round(((percentage / 5) + Number.EPSILON) * 100) / 100;
        const synced = await tx.update(online_exam_grade_syncs)
          .set({
            attemptId,
            score: String(score20),
            note: 'به‌روزرسانی پس از تصحیح دستی/بازبینی نمره',
          })
          .where(and(
            eq(online_exam_grade_syncs.examId, examId),
            eq(online_exam_grade_syncs.enrollmentId, attempt.enrollmentId),
          ))
          .returning({ id: online_exam_grade_syncs.id });
        if (synced.length) {
          await auditChain(tx, user.id, 'ONLINE_EXAM_GRADE_SYNC_UPDATE', 'online_exam_grade_syncs', synced[0]!.id, {
            attemptId, score20,
          });
        }
      }

      await auditChain(tx, user.id, 'ONLINE_EXAM_MANUAL_GRADE', 'online_exam_attempt_questions', aqId, {
        attemptId, score: manualScore, pending, level: level?.label ?? null,
      });

      // P1-E3: شناسهٔ کاربر دانشجو + نام/شمارهٔ دانشجو و نام درس برای اعلان پس از commit
      const [stu] = await tx.select({
        userId: students.userId, studentCode: students.studentCode,
        name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
      }).from(students).innerJoin(users, eq(users.id, students.userId))
        .where(eq(students.id, attempt.studentId)).limit(1);
      const [courseRow] = await tx.select({ title: courses.title })
        .from(enrollments)
        .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
        .innerJoin(courses, eq(courses.id, course_offerings.courseId))
        .where(eq(enrollments.id, attempt.enrollmentId)).limit(1);

      return {
        status, score, maxScore: max, pending, level: level?.label ?? null,
        studentUserId: stu?.userId ?? null, examTitle: exam?.title ?? '',
        courseTitle: courseRow?.title ?? '—',
        studentName: stu?.name ? examStudentLabel(stu.name, stu.studentCode) : '—',
        notifyStudent: beforePending > 0 && pending === 0,
      };
    });

    // P1-E3: فقط نخستین باری که تصحیح به‌طور کامل می‌شود اعلان «نمره نهایی شد»
    // ارسال می‌شود؛ ویرایش مجدد نمره اعلان تکراری ایجاد نمی‌کند.
    if (result.notifyStudent && result.studentUserId != null && (result.status === 'GRADED' || result.status === 'PUBLISHED')) {
      void notifyGradePublished({
        userId: result.studentUserId,
        examTitle: result.examTitle,
        courseTitle: result.courseTitle,
        studentName: result.studentName,
        score: result.score,
        max: result.maxScore,
        attemptId,
      });
    }

    return { ok: true, ...result };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── انتشار نتیجه ───────────────────────────

export async function publishResults(
  user: SessionUser,
  examId: number,
): Promise<
  | { ok: true; published: number; publicationId: number; synced: number; appliedSyncs: number; syncStatus: 'REPORT_ONLY' | 'PENDING' | 'APPLIED' }
  | { ok: false; error: string }
> {
  try {
    const exam = await loadExamForUser(user, examId);
    if (exam.status !== 'PUBLISHED' && exam.status !== 'CLOSED') {
      return { ok: false, error: 'آزمون باید منتشر یا بسته باشد.' };
    }
    const [courseRow] = await db.select({ title: courses.title })
      .from(course_offerings).innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(course_offerings.id, exam.offeringId)).limit(1);
    const courseTitle = courseRow?.title ?? '—';
    const out = await db.transaction(async (tx) => {
      // تلاش‌های منتشرنشدهٔ GRADED را برای مشاهدهٔ دانشجو منتشر می‌کنیم؛ برای نمرهٔ رسمیِ هم‌گام‌سازی
      // (grade_syncs) به ازای هر دانشجو فقط یک نمره طبق «روش نمره‌دهی» (gradingMethod) انتخاب می‌شود.
      const candidates = await tx.select({
        id: online_exam_attempts.id,
        enrollmentId: online_exam_attempts.enrollmentId,
        attemptNo: online_exam_attempts.attemptNo,
        percentage: online_exam_attempts.percentage,
      }).from(online_exam_attempts).where(and(
        eq(online_exam_attempts.examId, examId),
        inArray(online_exam_attempts.status, ['GRADED', 'PUBLISHED']),
      ));
      candidates.sort((a, b) => (Number(a.attemptNo) - Number(b.attemptNo)) || (Number(a.id) - Number(b.id)));
      const method = (exam.gradingMethod || 'HIGHEST') as GradingMethod;
      const byEnrollment = new Map<number, typeof candidates>();
      for (const c of candidates) {
        const list = byEnrollment.get(c.enrollmentId) ?? [];
        list.push(c);
        byEnrollment.set(c.enrollmentId, list);
      }
      type ChosenRow = { enrollmentId: number; attemptId: number; score20: number | null; pct: number | null };
      const chosenByEnrollment = new Map<number, ChosenRow>();
      for (const [enrollmentId, list] of byEnrollment) {
        const score20 = pickAttemptScore(method, list.map(c => c.percentage == null ? null : Number(c.percentage) / 5));
        let rep = list[list.length - 1]!;
        if (method === 'FIRST') rep = list[0]!;
        else if (method === 'HIGHEST') {
          for (const c of list) {
            const best = rep.percentage == null ? -Infinity : Number(rep.percentage);
            const cur = c.percentage == null ? -Infinity : Number(c.percentage);
            if (cur >= best) rep = c;
          }
        }
        const pct = method === 'AVERAGE'
          ? (score20 == null ? null : Math.round(score20 * 5 * 100) / 100)
          : (rep.percentage == null ? null : Number(rep.percentage));
        chosenByEnrollment.set(enrollmentId, { enrollmentId, attemptId: rep.id, score20, pct });
      }
      const chosenRows = [...chosenByEnrollment.values()];
      const pctByAttemptId = new Map(chosenRows.map(c => [c.attemptId, c.pct]));

      const rows = await tx.update(online_exam_attempts)
        .set({ status: 'PUBLISHED' })
        .where(and(
          eq(online_exam_attempts.examId, examId),
          eq(online_exam_attempts.status, 'GRADED'),
        ))
        .returning({ id: online_exam_attempts.id });

      const [publication] = await tx.insert(online_exam_result_publications).values({
        examId,
        publishedByUserId: user.id,
        scope: 'ALL_GRADED',
        publishedCount: rows.length,
        note: null,
      }).returning({ id: online_exam_result_publications.id });

      // هم‌گام‌سازی با کارنامه بر اساس gradeSyncMode:
      //   REPORT_ONLY  → فقط گزارش؛ هیچ نوشتنی روی enrollments/کارنامه
      //   MANUAL_APPLY → ردیف PENDING؛ اعمال با دکمهٔ مجاز مدیریتی
      //   AUTO         → اعمال مستقیم جزء نمره و بازمحاسبهٔ gradeValue (APPLIED)
      const syncMode = normalizeGradeSyncMode(exam.gradeSyncMode);
      const syncComponent = exam.gradeComponent || 'NONE';
      const publishStatus = syncStatusForPublish(syncMode, syncComponent);
      let appliedSyncs = 0;
      if (chosenRows.length) {
        const prepared: Array<{
          enrollmentId: number; attemptId: number; component: string; score: string | null;
          previousValue: string | null; status: string; appliedByUserId: number | null;
          appliedAt: Date | null; note: string;
        }> = [];
        for (const r of chosenRows) {
          const scoreStr = r.score20 == null ? null : String(r.score20);
          const base = {
            enrollmentId: r.enrollmentId, attemptId: r.attemptId, component: syncComponent,
            score: scoreStr,
          };
          if (publishStatus === 'APPLIED') {
            const applied = await applySyncRowToTranscript(tx, {
              enrollmentId: r.enrollmentId, component: syncComponent, score20: r.score20,
              actorUserId: user.id, reason: `اعمال خودکار نمرهٔ آزمون «${exam.title}» در کارنامه`,
            });
            if (applied.ok) {
              appliedSyncs++;
              prepared.push({
                ...base, previousValue: applied.previousGrade, status: 'APPLIED',
                appliedByUserId: user.id, appliedAt: new Date(),
                note: `اعمال خودکار در کارنامه — جزء ${syncComponent}`,
              });
            } else {
              prepared.push({
                ...base, previousValue: null, status: 'FAILED',
                appliedByUserId: null, appliedAt: null,
                note: `اعمال خودکار ناموفق: ${applied.error}`,
              });
            }
          } else if (publishStatus === 'PENDING') {
            prepared.push({
              ...base, previousValue: null, status: 'PENDING',
              appliedByUserId: null, appliedAt: null,
              note: `در انتظار اعمال دستی در کارنامه — جزء ${syncComponent}`,
            });
          } else {
            const note = componentFieldFor(syncComponent)
              ? `حالت گزارش (${syncMode}) — اتصال کارنامه در این حالت فعال نیست.`
              : `حالت گزارش (${syncMode}) — جزء کارنامه تعیین نشده است (gradeComponent=NONE).`;
            prepared.push({
              ...base, previousValue: null, status: 'REPORT_ONLY',
              appliedByUserId: null, appliedAt: null, note,
            });
          }
        }
        await tx.insert(online_exam_grade_syncs).values(prepared.map(p => ({ examId, ...p })))
          .onConflictDoUpdate({
            target: [
              online_exam_grade_syncs.examId,
              online_exam_grade_syncs.enrollmentId,
              online_exam_grade_syncs.component,
            ],
            set: {
              attemptId: sql`excluded."attemptId"`,
              score: sql`excluded."score"`,
              status: sql`excluded."status"`,
              note: sql`excluded."note"`,
              previousValue: sql`excluded."previousValue"`,
              appliedByUserId: sql`excluded."appliedByUserId"`,
              appliedAt: sql`excluded."appliedAt"`,
            },
          });
      }

      // اعلان «نمرات منتشر شد» به ازای هر دانشجو فقط یک‌بار و با نمرهٔ انتخاب‌شده طبق gradingMethod
      const recipients: { userId: number; studentName: string; percentage: number | null }[] = [];
      const chosenAttemptIds = chosenRows.map(c => c.attemptId);
      if (chosenAttemptIds.length) {
        const notified = await tx
          .select({
            userId: students.userId,
            studentCode: students.studentCode,
            studentName: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
            attemptId: online_exam_attempts.id,
          })
          .from(online_exam_attempts)
          .innerJoin(students, eq(students.id, online_exam_attempts.studentId))
          .innerJoin(users, eq(users.id, students.userId))
          .where(inArray(online_exam_attempts.id, chosenAttemptIds));
        const prefs = await tx
          .select({ userId: user_notification_prefs.userId, examEvents: user_notification_prefs.examEvents })
          .from(user_notification_prefs)
          .where(inArray(user_notification_prefs.userId, notified.map(n => n.userId)));
        const optedOut = new Set(prefs.filter(p => p.examEvents === 0).map(p => p.userId));
        const seen = new Set<number>();
        for (const n of notified) {
          if (optedOut.has(n.userId) || seen.has(n.userId)) continue;
          seen.add(n.userId);
          recipients.push({
            userId: n.userId,
            studentName: examStudentLabel(n.studentName, n.studentCode),
            percentage: pctByAttemptId.get(n.attemptId) ?? null,
          });
        }
      }

      await auditChain(tx, user.id, 'ONLINE_EXAM_RESULTS_PUBLISH', 'online_exam_defs', examId, {
        published: rows.length,
        publicationId: publication?.id ?? null,
        gradeSyncMode: syncMode,
        gradeComponent: syncComponent,
        syncStatus: publishStatus,
        appliedSyncs,
      });
      return {
        published: rows.length, publicationId: publication?.id ?? 0, synced: chosenRows.length,
        appliedSyncs, syncStatus: publishStatus, recipients,
      };
    });
    // اعلان چندکاناله پس از commit (fire-and-forget؛ شکست اعلان انتشار را باطل نمی‌کند).
    // متن کامل: نام درس، نام/شمارهٔ دانشجو، عنوان آزمون، درصد و نشانی سامانه.
    const pageUrl = await examSystemUrl('/student/online-exams');
    for (const r of out.recipients) {
      const text = resultsPublishedText({
        course: courseTitle, exam: exam.title, student: r.studentName,
        percentage: r.percentage, pageUrl,
      });
      void notifyUserMultichannel({
        userId: r.userId,
        eventCode: 'EXAM_GRADE_PUBLISHED',
        text,
      }).catch((e) => log.warn('exam_publish_notify_failed', { err: e instanceof Error ? e.message : String(e) }));
    }
    return {
      ok: true, published: out.published, publicationId: out.publicationId,
      synced: out.synced, appliedSyncs: out.appliedSyncs, syncStatus: out.syncStatus,
    };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── اعمال دستی هم‌گام‌سازی (MANUAL_APPLY) ───────────────────────────

export interface ApplyGradeSyncsResult {
  total: number;
  applied: number;
  failed: number;
  errors: { enrollmentId: number; error: string }[];
}

/**
 * اعمال دستی ردیف‌های PENDING/FAILED آزمون در کارنامه — فقط نقش‌های مدیریتی.
 *
 * هر ردیف در تراکنش جداگانه اعمال می‌شود تا خطای یک دانشجو (مثلاً نمرهٔ
 * قطعی‌شده) بقیه را متوقف نکند؛ نتیجهٔ هر ردیف در همان جدول ثبت و کل
 * عملیات در auditChain حسابرسی می‌شود.
 */
export async function applyPendingGradeSyncs(
  user: SessionUser,
  examId: number,
): Promise<({ ok: true } & ApplyGradeSyncsResult) | { ok: false; error: string }> {
  try {
    if (!isPrivileged(user)) {
      return { ok: false, error: 'اعمال نمره در کارنامه فقط برای مدیر/کارشناس آموزش مجاز است.' };
    }
    const exam = await loadExamForUser(user, examId);
    if (exam.status !== 'PUBLISHED' && exam.status !== 'CLOSED') {
      return { ok: false, error: 'آزمون باید منتشر یا بسته باشد.' };
    }
    const component = String(exam.gradeComponent ?? 'NONE');
    if (!componentFieldFor(component)) {
      return { ok: false, error: 'جزء کارنامه برای این آزمون تعیین نشده است (gradeComponent=NONE).' };
    }
    const mode = normalizeGradeSyncMode(exam.gradeSyncMode);
    if (mode === 'REPORT_ONLY') {
      return { ok: false, error: 'حالت این آزمون «فقط گزارش» است؛ برای اعمال در کارنامه ابتدا حالت هم‌گام‌سازی را تغییر دهید.' };
    }

    const rows = await db.select({
      id: online_exam_grade_syncs.id,
      enrollmentId: online_exam_grade_syncs.enrollmentId,
      attemptId: online_exam_grade_syncs.attemptId,
      score: online_exam_grade_syncs.score,
    }).from(online_exam_grade_syncs).where(and(
      eq(online_exam_grade_syncs.examId, examId),
      eq(online_exam_grade_syncs.component, component),
      inArray(online_exam_grade_syncs.status, ['PENDING', 'FAILED']),
    ));

    let applied = 0;
    const errors: { enrollmentId: number; error: string }[] = [];

    for (const row of rows) {
      const score20 = row.score == null ? null : Number(row.score);
      try {
        const res = await db.transaction(async (tx) => {
          const out = await applySyncRowToTranscript(tx, {
            enrollmentId: row.enrollmentId, component, score20,
            actorUserId: user.id, reason: `اعمال دستی نمرهٔ آزمون «${exam.title}» در کارنامه`,
          });
          if (out.ok) {
            await tx.update(online_exam_grade_syncs).set({
              status: 'APPLIED',
              previousValue: out.previousGrade,
              appliedByUserId: user.id,
              appliedAt: new Date(),
              note: `اعمال دستی در کارنامه — جزء ${component}`,
            }).where(eq(online_exam_grade_syncs.id, row.id));
          } else {
            await tx.update(online_exam_grade_syncs).set({
              status: 'FAILED',
              note: `اعمال دستی ناموفق: ${out.error}`,
            }).where(eq(online_exam_grade_syncs.id, row.id));
          }
          return out;
        });
        if (res.ok) applied++;
        else errors.push({ enrollmentId: row.enrollmentId, error: res.error });
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'خطای نامشخص';
        errors.push({ enrollmentId: row.enrollmentId, error: msg });
      }
    }

    if (rows.length) {
      await db.transaction(async (tx) => {
        await auditChain(tx, user.id, 'ONLINE_EXAM_GRADE_SYNC_APPLY', 'online_exam_defs', examId, {
          component,
          total: rows.length,
          applied,
          failed: rows.length - applied,
        });
      });
    }

    return { ok: true, total: rows.length, applied, failed: rows.length - applied, errors };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── تحلیل و خروجی ───────────────────────────

export async function getExamAnalysis(
  user: SessionUser,
  examId: number,
): Promise<
  | {
      ok: true;
      summary: ReturnType<typeof examSummaryOf>;
      distribution: { bucket: string; count: number }[];
      levels: { label: string; count: number; minPercent: number | null }[];
      items: { questionId: number; stem: string; type: string; maxScore: number }[];
      stats: ReturnType<typeof analyzeItems>;
    }
  | { ok: false; error: string }
> {
  try {
    await loadExamForUser(user, examId);
    const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
    if (!exam) return { ok: false, error: 'آزمون پیدا نشد.' };
    // 🔒 قفل محتوا در گزارش/تحلیل هم اعمال می‌شود: تا پایان پنجره متن سؤال‌ها (از snapshot هم که شده) برای مدیر/کارشناس پنهان است.
    const contentLocked = isPrivileged(user) && examContentLockedForPrivileged(exam);

    const attempts = await db.select({
      id: online_exam_attempts.id,
      status: online_exam_attempts.status,
      score: online_exam_attempts.score,
      maxScore: online_exam_attempts.maxScore,
      percentage: online_exam_attempts.percentage,
      passed: online_exam_attempts.passed,
      levelResult: online_exam_attempts.levelResult,
    }).from(online_exam_attempts).where(eq(online_exam_attempts.examId, examId));

    const gradedAttempts = attempts.filter(a => a.status === 'GRADED' || a.status === 'PUBLISHED');
    const totals = new Map(gradedAttempts.map(a => [a.id, Number(a.score ?? 0)]));

    const rows: AnalysisRow[] = [];
    const stems = new Map<number, { stem: string; type: string; maxScore: number }>();

    if (gradedAttempts.length) {
      const aqs = await db.select().from(online_exam_attempt_questions)
        .where(inArray(online_exam_attempt_questions.attemptId, gradedAttempts.map(a => a.id)));

      for (const aq of aqs) {
        const snapshot = aq.snapshotJson as QuestionSnapshot;
        const render = (aq.renderOptionsJson as { targetKey?: Record<string, string>; optionOrder?: string[] } | null) ?? {};
        const raw = (aq.answerJson as StudentAnswer | null) ?? null;
        const resolved = resolveMatchAnswer(raw, render);
        const maxScore = Number(aq.score ?? 0);
        const g = gradeQuestion({ snapshot, answer: resolved, maxScore });
        // کلید تحلیل باید شناسهٔ سؤالِ آزمون باشد نه ردیف تلاش (وگرنه هر دانشجو یک آیتم جدا می‌شود
        // و pValue/تمیزکنندگی هرگز درست حساب نمی‌شود)؛ نمره هم از finalScore (شامل تصحیح دستی) خوانده می‌شود.
        const qKey = aq.examQuestionId ?? aq.questionId ?? aq.id;
        const itemScore = aq.finalScore != null ? Number(aq.finalScore) : g.score;
        if (!stems.has(qKey)) {
          stems.set(qKey, {
            stem: contentLocked ? 'متن سؤال تا پایان پنجرهٔ آزمون پنهان است (قفل محتوا)' : snapshot.stem,
            type: snapshot.type,
            maxScore,
          });
        }
        rows.push({
          questionId: qKey,
          score: itemScore,
          maxScore,
          correct: g.correct,
          attemptTotal: totals.get(aq.attemptId) ?? 0,
          selected: resolved?.kind === 'CHOICE' ? resolved.selected : undefined,
        });
      }
    }

    const stats = analyzeItems(rows);
    const items = [...stems.entries()].map(([questionId, v]) => ({ questionId, ...v }));

    return {
      ok: true,
      summary: examSummaryOf(attempts.map(a => ({
        status: String(a.status),
        score: a.score == null ? null : Number(a.score),
        maxScore: a.maxScore == null ? null : Number(a.maxScore),
        percentage: a.percentage == null ? null : Number(a.percentage),
        passed: a.passed == null ? null : Number(a.passed) === 1,
      })), exam.passScore != null),
      distribution: scoreDistribution(
        gradedAttempts.map(a => ({ score: Number(a.score ?? 0), maxScore: Number(a.maxScore ?? 0) })),
      ),
      levels: levelDistribution(gradedAttempts.map(a => asLevelResult(a.levelResult)), exam.levelCuts),
      items,
      stats,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function exportResultsCsv(
  user: SessionUser,
  examId: number,
): Promise<{ ok: true; csv: string } | { ok: false; error: string }> {
  try {
    const exam = await loadExamForUser(user, examId);
    const res = await db.execute(sql`
      select a.id, a."enrollmentId", s."studentCode",
             trim(concat(u."firstName", ' ', u."lastName")) as "studentName",
             a."attemptNo", a.status, a.score, a."maxScore", a."percentage", a.passed,
             a."levelResult", a."submittedAt"
      from "online_exam_attempts" a
      join "students" s on s.id = a."studentId"
      join "users" u on u.id = s."userId"
      where a."examId" = ${examId}
        and a.status in ('GRADED', 'PUBLISHED')
      order by s."studentCode", a."attemptNo", a.id
    `);
    type CsvRow = Record<string, unknown> & { enrollmentId: number; percentage: unknown };
    const rawRows = res.rows as unknown as CsvRow[];
    const method = (exam.gradingMethod || 'HIGHEST') as GradingMethod;
    const byEnrollment = new Map<number, CsvRow[]>();
    for (const r of rawRows) {
      const key = Number(r.enrollmentId);
      const list = byEnrollment.get(key) ?? [];
      list.push(r);
      byEnrollment.set(key, list);
    }
    const statusFa: Record<string, string> = {
      GRADED: 'تصحیح‌شده', PUBLISHED: 'منتشرشده', SUBMITTED: 'در انتظار تصحیح',
      IN_PROGRESS: 'در جریان', VOIDED: 'باطل‌شده',
    };
    const header = 'شماره دانشجویی,نام دانشجو,شماره تلاش,وضعیت,نمره,حداکثر نمره,درصد,قبولی,سطح,زمان ارسال';
    const lines: string[] = [];
    for (const list of byEnrollment.values()) {
      const score20 = pickAttemptScore(method, list.map(r => r.percentage == null ? null : Number(r.percentage) / 5));
      let chosen = list[list.length - 1]!;
      if (method === 'FIRST') chosen = list[0]!;
      else if (method === 'HIGHEST') {
        for (const r of list) {
          const best = chosen.percentage == null ? -Infinity : Number(chosen.percentage);
          const cur = r.percentage == null ? -Infinity : Number(r.percentage);
          if (cur >= best) chosen = r;
        }
      }
      const pct = method === 'AVERAGE'
        ? (score20 == null ? '' : String(Math.round(score20 * 5 * 100) / 100))
        : (chosen.percentage == null ? '' : String(chosen.percentage));
      const attemptNo = method === 'AVERAGE' ? 'میانگین' : chosen.attemptNo;
      lines.push([
        chosen.studentCode, chosen.studentName, attemptNo, statusFa[String(chosen.status)] ?? chosen.status,
        chosen.score ?? '', chosen.maxScore ?? '', pct,
        chosen.passed == null ? '' : (Number(chosen.passed) === 1 ? 'قبول' : 'رد'),
        asLevelResult(chosen.levelResult)?.label ?? '',
        chosen.submittedAt ? formatJalaliDateTime(new Date(chosen.submittedAt as string)) : '',
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
    }
    return { ok: true, csv: '\uFEFF' + header + '\n' + lines.join('\n') };
  } catch (e) {
    return fail(e);
  }
}
