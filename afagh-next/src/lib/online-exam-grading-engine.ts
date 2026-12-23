import 'server-only';

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, courses, enrollments,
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
import { examFileUrl } from '@/lib/exam-file-url';
import { gradeQuestion } from '@/lib/online-exam-grading';
import { analyzeItems, examSummaryOf, scoreDistribution, type AnalysisRow } from '@/lib/online-exam-analysis';
import { asLevelResult, levelDistribution, resolveLevel } from '@/lib/online-exam-levels';
import { resolveMatchAnswer } from '@/lib/online-exam-attempt';
import type { QuestionSnapshot, StudentAnswer } from '@/lib/online-exam-types';

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error ? e.message : 'عملیات ناموفق بود.',
});

const log = createLogger({ mod: 'online-exam-grading' });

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
    const base = await getPublicBaseUrl().catch(() => '');
    const pageUrl = base ? `${base}/student/online-exams` : '';
    const text = [
      `نمرهٔ آزمون «${args.examTitle}» نهایی شد: ${args.score} از ${args.max}`,
      `درس: «${args.courseTitle}»`,
      `دانشجو: ${args.studentName}`,
      `کد تلاش: #${args.attemptId}`,
      pageUrl ? `برای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\n${pageUrl}` : '',
    ].filter(Boolean).join('\n');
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

export async function listGrading(
  user: SessionUser,
  examId: number,
): Promise<{ ok: true; rows: GradingQueueRow[] } | { ok: false; error: string }> {
  try {
    await loadExamForUser(user, examId);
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
    return { ok: true, rows };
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
      const render = (aq.renderOptionsJson as { targetKey?: Record<string, string> } | null) ?? {};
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
    await loadExamForUser(user, examId);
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

      await tx.update(online_exam_attempt_questions).set({
        manualScore: String(manualScore),
        finalScore: String(manualScore),
        gradingStatus: 'MANUAL_GRADED',
        graderUserId: user.id,
        graderComment: comment?.trim() || null,
      }).where(eq(online_exam_attempt_questions.id, aqId));

      const all = await tx.select().from(online_exam_attempt_questions)
        .where(eq(online_exam_attempt_questions.attemptId, attemptId));
      const pending = all.filter(q => q.finalScore == null).length;
      const score = all.reduce((s, q) => s + Number(q.finalScore ?? 0), 0);
      const max = all.reduce((s, q) => s + Number(q.score ?? 0), 0);
      const percentage = max > 0 ? Math.round(((score / max) * 100 + Number.EPSILON) * 100) / 100 : 0;

      const [exam] = await tx.select({ passScore: online_exam_defs.passScore, levelCuts: online_exam_defs.levelCuts, title: online_exam_defs.title })
        .from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
      const passed = exam?.passScore == null
        ? null
        : ((percentage / 100) * 20 >= Number(exam.passScore) ? 1 : 0);
      const level = pending > 0 ? null : resolveLevel(exam?.levelCuts, percentage);

      // تصحیح مجدد پس از انتشار نباید وضعیت PUBLISHED را به GRADED برگرداند
      // (وگرنه نتیجه طبق resultPolicy از دید دانشجو پنهان میشود).
      const status = pending > 0 ? 'GRADING' : (attempt.status === 'PUBLISHED' ? 'PUBLISHED' : 'GRADED');
      await tx.update(online_exam_attempts).set({
        status,
        score: String(Math.round((score + Number.EPSILON) * 100) / 100),
        maxScore: String(max),
        percentage: String(percentage),
        passed,
        levelResult: level,
      }).where(eq(online_exam_attempts.id, attemptId));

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
        studentName: stu?.name
          ? (stu.studentCode ? `${stu.name} (${stu.studentCode})` : stu.name)
          : '—',
      };
    });

    // P1-E3: وقتی تصحیح کامل شد (از جمله تصحیح مجدد پس از اعتراض)، نمرهٔ نهایی
    // به دانشجو اعلان می‌شود.
    if (result.pending === 0 && result.studentUserId != null && (result.status === 'GRADED' || result.status === 'PUBLISHED')) {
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
): Promise<{ ok: true; published: number; publicationId: number; synced: number } | { ok: false; error: string }> {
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
      const rows = await tx.update(online_exam_attempts)
        .set({ status: 'PUBLISHED' })
        .where(and(
          eq(online_exam_attempts.examId, examId),
          eq(online_exam_attempts.status, 'GRADED'),
        ))
        .returning({
          id: online_exam_attempts.id,
          enrollmentId: online_exam_attempts.enrollmentId,
          percentage: online_exam_attempts.percentage,
        });

      const [publication] = await tx.insert(online_exam_result_publications).values({
        examId,
        publishedByUserId: user.id,
        scope: 'ALL_GRADED',
        publishedCount: rows.length,
        note: null,
      }).returning({ id: online_exam_result_publications.id });

      // v1 فقط REPORT_ONLY است: نمرهٔ پیشنهادی (مقیاس ۲۰) ثبت می‌شود، ولی هیچ
      // نوشتنی روی enrollments/کارنامه انجام نمی‌شود. کلید یکتا تضمین می‌کند
      // انتشار دوباره ردیف تکراری نسازد و مقدار قبلی را به‌روز کند.
      if (rows.length) {
        await tx.insert(online_exam_grade_syncs).values(rows.map(r => ({
          examId,
          enrollmentId: r.enrollmentId,
          attemptId: r.id,
          component: exam.gradeComponent || 'NONE',
          score: r.percentage == null
            ? null
            : String(Math.round(((Number(r.percentage) / 5) + Number.EPSILON) * 100) / 100),
          previousValue: null,
          status: 'REPORT_ONLY',
          appliedByUserId: null,
          appliedAt: null,
          note: `حالت گزارش (${exam.gradeSyncMode}) — اتصال کارنامه در این نسخه فعال نیست.`,
        }))).onConflictDoUpdate({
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
          },
        });
      }

      // P1-E3: اعلان «نمرات منتشر شد» برای همهٔ تلاش‌های منتشرشده — با فیلتر
      // ترجیح examEvents هر کاربر؛ ارسال چندکاناله (پیام درون‌سامانه + پیامک/
      // پیام‌رسان‌های فعال) پس از commit انجام می‌شود تا تراکنش پشت شبکه نماند.
      const recipients: { userId: number; studentName: string; percentage: number | null }[] = [];
      if (rows.length) {
        const notified = await tx
          .select({
            userId: students.userId,
            studentCode: students.studentCode,
            studentName: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
            percentage: online_exam_attempts.percentage,
          })
          .from(online_exam_attempts)
          .innerJoin(students, eq(students.id, online_exam_attempts.studentId))
          .innerJoin(users, eq(users.id, students.userId))
          .where(inArray(online_exam_attempts.id, rows.map(r => r.id)));
        const prefs = await tx
          .select({ userId: user_notification_prefs.userId, examEvents: user_notification_prefs.examEvents })
          .from(user_notification_prefs)
          .where(inArray(user_notification_prefs.userId, notified.map(n => n.userId)));
        const optedOut = new Set(prefs.filter(p => p.examEvents === 0).map(p => p.userId));
        const seen = new Set<number>();
        for (const n of notified) {
          if (optedOut.has(n.userId) || seen.has(n.userId)) continue;
          seen.add(n.userId);
          const studentLabel = n.studentCode ? `${n.studentName} (${n.studentCode})` : n.studentName;
          recipients.push({
            userId: n.userId,
            studentName: studentLabel,
            percentage: n.percentage == null ? null : Number(n.percentage),
          });
        }
      }

      await auditChain(tx, user.id, 'ONLINE_EXAM_RESULTS_PUBLISH', 'online_exam_defs', examId, {
        published: rows.length,
        publicationId: publication?.id ?? null,
        gradeSyncMode: exam.gradeSyncMode,
      });
      return {
        published: rows.length, publicationId: publication?.id ?? 0, synced: rows.length, recipients,
      };
    });
    // اعلان چندکاناله پس از commit (fire-and-forget؛ شکست اعلان انتشار را باطل نمی‌کند).
    // متن کامل: نام درس، نام/شمارهٔ دانشجو، عنوان آزمون، درصد و نشانی سامانه.
    const base = await getPublicBaseUrl().catch(() => '');
    const pageUrl = base ? `${base}/student/online-exams` : '';
    for (const r of out.recipients) {
      const text = [
        `نمرات آزمون «${exam.title}» منتشر شد${r.percentage != null ? `: ${r.percentage}٪` : ''}`,
        `درس: «${courseTitle}»`,
        `دانشجو: ${r.studentName}`,
        pageUrl ? `برای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\n${pageUrl}` : '',
      ].filter(Boolean).join('\n');
      void notifyUserMultichannel({
        userId: r.userId,
        eventCode: 'EXAM_GRADE_PUBLISHED',
        text,
      }).catch((e) => log.warn('exam_publish_notify_failed', { err: e instanceof Error ? e.message : String(e) }));
    }
    return { ok: true, published: out.published, publicationId: out.publicationId, synced: out.synced };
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
        const render = (aq.renderOptionsJson as { targetKey?: Record<string, string> } | null) ?? {};
        const raw = (aq.answerJson as StudentAnswer | null) ?? null;
        const resolved = resolveMatchAnswer(raw, render);
        const maxScore = Number(aq.score ?? 0);
        const g = gradeQuestion({ snapshot, answer: resolved, maxScore });
        if (!stems.has(aq.id)) {
          stems.set(aq.id, { stem: snapshot.stem, type: snapshot.type, maxScore });
        }
        rows.push({
          questionId: aq.id,
          score: g.score,
          maxScore,
          correct: g.correct,
          attemptTotal: totals.get(aq.attemptId) ?? 0,
          selected: resolved?.kind === 'CHOICE' ? resolved.selected[0] : undefined,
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
    await loadExamForUser(user, examId);
    const res = await db.execute(sql`
      select s."studentCode", trim(concat(u."firstName", ' ', u."lastName")) as "studentName",
             a."attemptNo", a.status, a.score, a."maxScore", a."percentage", a.passed,
             a."levelResult", a."submittedAt"
      from "online_exam_attempts" a
      join "students" s on s.id = a."studentId"
      join "users" u on u.id = s."userId"
      where a."examId" = ${examId}
      order by s."studentCode", a."attemptNo"
    `);
    const header = 'studentCode,studentName,attemptNo,status,score,maxScore,percentage,passed,level,submittedAt';
    const lines = (res.rows as unknown as Record<string, unknown>[]).map(r =>
      [
        r.studentCode, r.studentName, r.attemptNo, r.status,
        r.score ?? '', r.maxScore ?? '', r.percentage ?? '',
        r.passed == null ? '' : (Number(r.passed) === 1 ? 'yes' : 'no'),
        asLevelResult(r.levelResult)?.label ?? '',
        r.submittedAt ? new Date(r.submittedAt as string).toISOString() : '',
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','),
    );
    return { ok: true, csv: '\uFEFF' + header + '\n' + lines.join('\n') };
  } catch (e) {
    return fail(e);
  }
}
