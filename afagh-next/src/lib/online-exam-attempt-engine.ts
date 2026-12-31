import 'server-only';

import { randomUUID, createHash } from 'node:crypto';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, courses,
  online_exam_accommodations, online_exam_attempt_questions, online_exam_attempts, online_exam_defs,
  online_exam_events, online_exam_pool_rules, online_exam_questions,
  question_bank_items, question_bank_options, students, users, user_notification_prefs,
} from '@/db/schema';
import { getStudentByUser } from '@/lib/auth';
import {
  examStudentLabel, examSubmittedText, examSystemUrl, gradeFinalizedText,
} from '@/lib/exam-notification-templates';
import { resolveExamBankOwnerStaffId, resolveExamUniversityId, universityMismatch } from '@/lib/online-exam-access';
import {
  clampExtraTimePercent, computeExamWindow, remainingMs, shuffleWithSeed, isReviewVisible, reviewPhaseOf,
} from '@/lib/online-exam-core';
import { gradeAttempt, gradeQuestion } from '@/lib/online-exam-grading';
import { asLevelResult, resolveLevel } from '@/lib/online-exam-levels';
import {
  buildQuestionSnapshot, parseFrozenPoolItems, pickPoolCandidates, type PoolCandidate,
} from '@/lib/online-exam-builder';
import {
  buildRenderMap, isResultVisible, isValidAnswerShape, resolveMatchAnswer, sanitizeQuestion,
  type RenderMap, type StudentQuestion,
} from '@/lib/online-exam-attempt';
import {
  deriveExamKeys, generateQuitPassword, hashKey, looksLikeSeb, quitPasswordHash,
} from '@/lib/online-exam-seb';
import {
  integrityScore, prepareClientEventBatch, resolveRunPolicy, severityFor, type RunPolicy,
} from '@/lib/online-exam-integrity';
import {
  EXAM_ENROLL_STATUSES, isEarlyStudentTimeout, normalizeAnswerSeq,
} from '@/lib/online-exam-wave1-policy';
import { auditChain } from '@/lib/audit-chain';
import { notifyUserMultichannel } from '@/lib/messaging';
import { isExamAcceptingAttempts } from '@/lib/online-exam-status';
import { getSetting } from '@/lib/settings';
import { DEFAULT_REVIEW_MATRIX } from '@/lib/online-exam-labels';
import { optionLabelFa } from '@/lib/option-labels';
import type { ReviewMatrix } from '@/lib/online-exam-types';
import { createLogger } from '@/lib/logger';
import type { LevelResult, QuestionSnapshot, StudentAnswer } from '@/lib/online-exam-types';

const uaHashOf = (ua: string | null | undefined) =>
  ua ? createHash('sha256').update(ua).digest('hex').slice(0, 64) : null;

const log = createLogger({ mod: 'online-exam-attempt' });

/**
 * صفِ ممیزیِ درون‌فرایندی (FIFO، هم‌زمانی ۱).
 *
 * چرا: `auditChain` برای حفظِ زنجیرهٔ هش، یک قفلِ advisory **سراسری** می‌گیرد.
 * اگر ثبتِ ممیزی داخل تراکنشِ شروع/ارسال بماند، موجِ ۲۰۰۰ نفرهٔ شروع آزمون
 * همه را پشتِ همان قفل سریال می‌کند و استخر اتصال (۲۰) را اشغال می‌کند؛
 * نتیجه: p95 چند ده ثانیه و health «db down».
 *
 * این‌جا ممیزی پس از commit و خارج از مسیر پاسخ ثبت می‌شود؛ صف تضمین می‌کند
 * حداکثر یک تراکنشِ ممیزی هم‌زمان باشد (بدون گرسنگیِ استخر) و ترتیب حفظ شود.
 * خطای ممیزی فقط لاگ می‌شود و مسیر دانشجو را نمی‌شکند (رخداد اصلی در DB هست).
 */
let auditQueue: Promise<void> = Promise.resolve();
function auditSoon(
  actorUserId: number | null,
  action: string,
  entityType: string,
  entityId: number | null,
  details: Record<string, unknown>,
): void {
  auditQueue = auditQueue
    .then(async () => {
      await db.transaction((tx) =>
        auditChain(tx, actorUserId, action, entityType, entityId, details));
    })
    .catch((e) => {
      log.error('audit_async_failed', {
        action, entityId, error: e instanceof Error ? e.message : String(e),
      });
    });
}

// ─────────────────────────── شروع تلاش ───────────────────────────

export async function startAttempt(
  userId: number,
  examId: number,
  meta: { ip?: string | null; ua?: string | null } = {},
): Promise<{ ok: true; attemptId: number } | { ok: false; error: string }> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

    const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
    if (!exam) return { ok: false, error: 'آزمون پیدا نشد.' };
    if (!isExamAcceptingAttempts(exam.status)) return { ok: false, error: 'این آزمون در دسترس نیست.' };

    const now = new Date();
    if (exam.startAt && now.getTime() < exam.startAt.getTime()) return { ok: false, error: 'زمان شروع آزمون نرسیده است.' };
    if (exam.endAt && now.getTime() > exam.endAt.getTime()) return { ok: false, error: 'پنجرهٔ زمانی آزمون تمام شده است.' };

    // 🔒 مرز دانشگاه: دانشجو نباید آزمونِ دانشگاه دیگر را شروع کند — حتی اگر
    // (به‌دلیل دادهٔ ادغامی/قدیمی) ثبت‌نامِ متقاطع وجود داشته باشد.
    const examUniversityId = await resolveExamUniversityId(exam);
    if (universityMismatch(student.universityId, examUniversityId)) {
      return { ok: false, error: 'این آزمون به دانشگاه دیگری تعلق دارد.' };
    }

    // 🧩 آزمون مشترک: دانشجو می‌تواند از هر ارائه‌ای که به این آزمون متصل است
    // شرکت کند (گروه‌های ادغامی/هم‌جلسه). enrollmentId روی تلاش می‌ماند تا
    // هویتِ ارائهٔ همان دانشجو حفظ شود.
    const enrRes = await db.execute(sql`
      select en.id::int as id
      from "enrollments" en
      join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
      where eo."examId" = ${examId} and en."studentId" = ${student.id}
        and en."status" in (${sql.join(EXAM_ENROLL_STATUSES.map(s => sql`${s}`), sql`, `)})
      order by en.id
      limit 1
    `);
  const enr = (enrRes.rows as { id: number }[])[0];
  if (!enr) return { ok: false, error: 'ثبت‌نام فعالی برای شما در این درس یافت نشد (حذف‌شده یا لیست انتظار مجاز نیست).' };

  // ⏰ خاتمهٔ تنبل تلاش‌های سررسیدشدهٔ خود دانشجو پیش از شمارش سهمیه/ایجاد تلاش نو
  await finalizeExpiredAttempts({ studentId: student.id, limit: 20 }).catch(() => { /* شروع نباید به‌خاطر خاتمه بشکند */ });

  const created = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`exam_start:${examId}:${student.id}`}))`);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(online_exam_attempts)
        .where(and(eq(online_exam_attempts.examId, examId), eq(online_exam_attempts.studentId, student.id)));
      const attemptNo = Number(count ?? 0) + 1;
      if (attemptNo > exam.attemptsAllowed) throw new Error('تعداد تلاش‌های مجاز این آزمون تمام شده است.');

      const seed = randomUUID();
      // 🕒 تسهیلات زمان (درصد): اگر برای این دانشجو در این آزمون ثبت شده باشد،
      // همان درصد در پنجرهٔ همین تلاش اعمال و روی تلاش snapshot می‌شود؛
      // سقف پنجره همچنان endAt آزمون است (computeExamWindow).
      const [acc] = await tx.select({ extraTimePercent: online_exam_accommodations.extraTimePercent })
        .from(online_exam_accommodations)
        .where(and(
          eq(online_exam_accommodations.examId, examId),
          eq(online_exam_accommodations.studentId, student.id),
        ))
        .limit(1);
      const extraTimePercent = clampExtraTimePercent(acc?.extraTimePercent);
      const win = computeExamWindow({
        startedAt: now,
        durationMinutes: exam.durationMinutes,
        endAt: exam.endAt,
        extraTimePercent,
        graceSeconds: exam.graceSeconds,
      });

      // ── نظارت سخت: قرارداد همین تلاش snapshot می‌شود ──
      // اگر استاد وسط اجرا سطح قفل را عوض کند، تلاش جاری با همان قراردادی که
      // دانشجو پذیرفته ادامه می‌یابد (همان اصل snapshot سند §۳٫۱).
      const isStrict = exam.lockdownLevel === 'STRICT';
      const quitPassword = isStrict ? generateQuitPassword() : null;

      if (isStrict && (!exam.sebConfigKeyHash || !exam.sebExamKeyHash)) {
        // کلیدها مشتق می‌شوند؛ در DB فقط هش می‌نشیند (سند §۷ «افشای کلید»).
        const keys = deriveExamKeys(examId);
        await tx.update(online_exam_defs).set({
          sebConfigKeyHash: hashKey(keys.configKey),
          sebExamKeyHash: hashKey(keys.examKey),
        }).where(eq(online_exam_defs.id, examId));
      }

      const [attempt] = await tx.insert(online_exam_attempts).values({
        examId,
        studentId: student.id,
        enrollmentId: enr.id,
        attemptNo,
        status: 'IN_PROGRESS',
        seed,
        startedAt: now,
        expiresAt: win.expiresAt,
        extraTimePercent,
        lastHeartbeatAt: now,
        ipFirst: meta.ip ?? null,
        ipLast: meta.ip ?? null,
        uaHash: uaHashOf(meta.ua),
        lockdownLevelAtStart: exam.lockdownLevel,
        webcamRequiredAtStart: exam.webcamRequired,
        sebQuitPasswordHash: quitPassword ? quitPasswordHash(quitPassword) : null,
      }).returning({ id: online_exam_attempts.id });
      if (!attempt) throw new Error('شروع آزمون ناموفق بود.');

      // سؤال‌های ثابت (شامل استخرهای FIXED که در انتشار ماده‌سازی شده‌اند)
      const fixed = await tx.select().from(online_exam_questions)
        .where(eq(online_exam_questions.examId, examId))
        .orderBy(asc(online_exam_questions.order));

      const usedBankIds = new Set<number>(
        fixed.map(f => f.questionId).filter((x): x is number => x != null),
      );

      type Built = {
        examQuestionId: number | null;
        questionId: number | null;
        score: number;
        snapshot: QuestionSnapshot;
      };
      const built: Built[] = [];

      for (const f of fixed) {
        if (!f.snapshotJson) throw new Error('این آزمون snapshot ندارد؛ لطفاً دوباره منتشر شود.');
        built.push({
          examQuestionId: f.id,
          questionId: f.questionId,
          score: Number(f.score ?? 0),
          snapshot: f.snapshotJson as QuestionSnapshot,
        });
      }

      // استخرهای per-student
      const poolRules = await tx.select().from(online_exam_pool_rules)
        .where(and(eq(online_exam_pool_rules.examId, examId), eq(online_exam_pool_rules.drawMode, 'PER_STUDENT')));

      if (poolRules.length) {
        // استخرهایی که در انتشار منجمد شده‌اند فقط از مجموعه و snapshot همان لحظه
        // قرعه‌کشی می‌شوند. برای آزمون‌های منتشرشده پیش از این اصلاح (fallback)،
        // فقط بانکِ استادِ مالکِ ارائه (نه کل بانک) کوئری می‌شود.
        const poolOwnerStaffId = await resolveExamBankOwnerStaffId(exam).catch(() => null);
        let legacyCandidates: PoolCandidate[] | null = null;

        for (const p of poolRules) {
          const rule = {
            tagFilter: p.tagFilter, typeFilter: p.typeFilter,
            difficultyMin: p.difficultyMin, difficultyMax: p.difficultyMax,
            drawCount: p.drawCount,
          };
          const drawSeed = `${seed}:pool:${p.id}`;
          const frozenItems = parseFrozenPoolItems(p.frozenPoolJson);
          if (frozenItems.length > 0) {
            const picked = pickPoolCandidates(frozenItems, rule, drawSeed, usedBankIds);
            if (picked.length < p.drawCount) {
              throw new Error(`استخر منجمد آزمون به اندازهٔ کافی سؤال واجد شرایط ندارد (${picked.length}/${p.drawCount}).`);
            }
            picked.forEach(q => usedBankIds.add(q.id));
            const frozenById = new Map(frozenItems.map(f => [f.id, f]));
            for (const q of picked) {
              const item = frozenById.get(q.id);
              if (!item) continue;
              built.push({
                examQuestionId: null,
                questionId: item.id,
                score: Number(p.scoreEach ?? 0),
                snapshot: item.snapshot,
              });
            }
            continue;
          }

          if (!legacyCandidates) {
            legacyCandidates = await tx.select({
              id: question_bank_items.id,
              type: question_bank_items.type,
              difficulty: question_bank_items.difficulty,
              topicTags: question_bank_items.topicTags,
              courseId: question_bank_items.courseId,
            }).from(question_bank_items).where(
              and(
                eq(question_bank_items.ownerStaffId, poolOwnerStaffId ?? -1),
                ne(question_bank_items.status, 'RETIRED'),
                examUniversityId != null
                  ? sql`(${question_bank_items.universityId} = ${examUniversityId} or ${question_bank_items.universityId} is null)`
                  : undefined,
              ),
            );
          }

          const picked = pickPoolCandidates(legacyCandidates, rule, drawSeed, usedBankIds);
          if (picked.length < p.drawCount) {
            throw new Error(`استخر آزمون به اندازهٔ کافی سؤال واجد شرایط در بانک استاد ندارد (${picked.length}/${p.drawCount}).`);
          }
          picked.forEach(q => usedBankIds.add(q.id));

          const ids = picked.map(q => q.id);
          const items = await tx.select().from(question_bank_items).where(inArray(question_bank_items.id, ids));
          const opts = await tx.select().from(question_bank_options)
            .where(inArray(question_bank_options.questionId, ids)).orderBy(asc(question_bank_options.order));
          const optsByQ = new Map<number, typeof opts>();
          for (const o of opts) {
            const list = optsByQ.get(o.questionId) ?? [];
            list.push(o);
            optsByQ.set(o.questionId, list);
          }
          const itemById = new Map(items.map(i => [i.id, i]));

          for (const q of picked) {
            const item = itemById.get(q.id);
            if (!item || item.ownerStaffId !== poolOwnerStaffId) continue;
            built.push({
              examQuestionId: null,
              questionId: item.id,
              score: Number(p.scoreEach ?? 0),
              snapshot: buildQuestionSnapshot(item, optsByQ.get(item.id) ?? []),
            });
          }
        }
      }

      if (built.length === 0) throw new Error('این آزمون سؤالی ندارد.');

      const ordered = exam.shuffleQuestions === 1
        ? shuffleWithSeed(built, `${seed}:questions`)
        : built;

      let order = 0;
      for (const b of ordered) {
        const render = buildRenderMap(b.snapshot, {
          shuffleOptions: exam.shuffleOptions === 1,
          seed: `${seed}:q:${order}`,
        });
        await tx.insert(online_exam_attempt_questions).values({
          attemptId: attempt.id,
          examQuestionId: b.examQuestionId,
          questionId: b.questionId,
          order,
          score: String(b.score),
          snapshotJson: b.snapshot,
          renderOptionsJson: render,
        });
        order++;
      }

      await tx.insert(online_exam_events).values({
        attemptId: attempt.id, type: 'JOIN', severity: 'INFO',
        payloadJson: { questions: built.length, attemptNo },
        ip: meta.ip ?? null, uaHash: uaHashOf(meta.ua),
      });

      return { id: attempt.id, attemptNo, questions: built.length };
    });

    // خارج از تراکنشِ شروع — قفلِ سراسریِ زنجیرهٔ ممیزی نباید شروعِ ۲۰۰۰ نفره را سریال کند.
    auditSoon(userId, 'ONLINE_EXAM_ATTEMPT_START', 'online_exam_attempts', created.id, {
      examId, attemptNo: created.attemptNo, questions: created.questions,
    });

    return { ok: true, attemptId: created.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'شروع آزمون ناموفق بود.' };
  }
}

// ─────────────────────────── وضعیت تلاش ───────────────────────────

export interface AttemptState {
  attempt: {
    id: number; status: string; attemptNo: number; startedAt: string; expiresAt: string;
    submittedAt: string | null; score: number | null; maxScore: number | null; percentage: number | null;
    passed: boolean | null;
    /** نتیجهٔ تعیین سطح — فقط وقتی نتیجه برای دانشجو قابل نمایش است. */
    level: LevelResult | null;
  };
  exam: {
    id: number; title: string; description: string | null; examType: string; durationMinutes: number; graceSeconds: number;
    allowBackwardNav: boolean; allowReviewBeforeSubmit: boolean; resultPolicy: string; reviewPolicy: string;
  };
  /**
   * قرارداد نظارتی همین تلاش (snapshot شروع) + وضعیت واقعی درخواست.
   * `sebRequest` فقط از User-Agent می‌آید و **ملاک امنیتی نیست**؛ ملاک،
   * هدرهای SEB است که در مسیرهای اجرا سنجیده می‌شود. این‌جا فقط برای UI است
   * تا بدانیم «همین صفحه داخل SEB باز شده یا مرورگر عادی».
   */
  lockdown: {
    policy: RunPolicy;
    webcamConsent: boolean;
    sebRequest: boolean;
    extendedMinutes: number;
    integrity: number;
    /** مهلت نگهداشت تصاویر وب‌کم (روز) — برای نمایش شفاف در رضایت‌نامه. */
    webcamRetentionDays: number;
  };
  serverNow: string;
  remainingMs: number;
  graceEndsMs: number;
  questions: StudentQuestion[];
  answers: Record<number, StudentAnswer>;
  /** P1-E2: زمان آخرین ذخیرهٔ سرور و seq ذخیره‌شده برای هر سؤال. */
  answerMeta: Record<number, { updatedAt: string | null; seq: number }>;
  resultVisible: boolean;
}

/**
 * ضربان حضور — تلاش در حال اجرا را «زنده» نگه می‌دارد.
 *
 * چرا مسیر جدا: پیش‌تر `lastHeartbeatAt` فقط هنگام ذخیرهٔ پاسخ/رخداد به‌روز
 * می‌شد؛ دانشجویی که ۵ دقیقه یک سؤال را می‌خواند در داشبورد «آفلاین» دیده
 * می‌شد و مراقب فکر می‌کرد ارتباطش قطع شده. این تابع فقط یک ستون را
 * به‌روز می‌کند (سبک‌ترین نوشتن ممکن) و تنها برای تلاشِ در حال اجرا عمل می‌کند.
 */
export async function touchAttemptHeartbeat(
  userId: number,
  attemptId: number,
): Promise<
  | { ok: true; serverNow: string; expiresAt: string; remainingMs: number }
  | { ok: false; error: string }
> {
  const student = await getStudentByUser(userId);
  if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

  const now = new Date();
  const r = await db.update(online_exam_attempts)
    .set({ lastHeartbeatAt: now })
    .where(and(
      eq(online_exam_attempts.id, attemptId),
      eq(online_exam_attempts.studentId, student.id),
      eq(online_exam_attempts.status, 'IN_PROGRESS'),
    ))
    .returning({ id: online_exam_attempts.id, expiresAt: online_exam_attempts.expiresAt });

  const row = r[0];
  if (!row) return { ok: false, error: 'این تلاش در حال اجرا نیست.' };
  // بازگرداندن زمان پایان به کلاینت تا تمدید زمانی مراقب بی‌درنگ روی تایمر دانشجو اثر بگذارد
  return {
    ok: true,
    serverNow: now.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    remainingMs: Math.max(0, row.expiresAt.getTime() - now.getTime()),
  };
}

export async function getAttemptState(
  userId: number,
  attemptId: number,
  meta: { ua?: string | null } = {},
): Promise<AttemptState> {
  const student = await getStudentByUser(userId);
  if (!student) throw new Error('پروندهٔ دانشجو پیدا نشد.');

  const [attempt] = await db.select().from(online_exam_attempts)
    .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
    .limit(1);
  if (!attempt) throw new Error('تلاش پیدا نشد.');

  const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, attempt.examId)).limit(1);
  if (!exam) throw new Error('آزمون پیدا نشد.');

  // 🔒 دفاع در عمق: تلاشِ بازمانده از دادهٔ متقاطع هم نباید وضعیت/سؤال بدهد.
  const examUniversityId = await resolveExamUniversityId(exam);
  if (universityMismatch(student.universityId, examUniversityId)) {
    throw new Error('این آزمون به دانشگاه دیگری تعلق دارد.');
  }

  // ⏰ خاتمهٔ تنبل: اگر تلاشِ خود دانشجو از مهلتش (با مهلت شبکه) گذشته باشد،
  // پیش از ساختن وضعیت نهایی و نمره‌دهی می‌شود تا دانشجو «ادامهٔ آزمون» مرده نبیند.
  if (attempt.status === 'IN_PROGRESS'
    && Date.now() > attempt.expiresAt.getTime() + (exam.graceSeconds ?? 0) * 1000) {
    await submitCore(attemptId, 'TIMEOUT', { userId, studentId: student.id }).catch(() => { /* خاتمهٔ تنبل نباید خواندن وضعیت را بشکند */ });
    const [fresh] = await db.select().from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (fresh) Object.assign(attempt, fresh);
  }

  const aqs = await db.select().from(online_exam_attempt_questions)
    .where(eq(online_exam_attempt_questions.attemptId, attemptId))
    .orderBy(asc(online_exam_attempt_questions.order));

  const questions: StudentQuestion[] = aqs.map(aq => {
    const snapshot = aq.snapshotJson as QuestionSnapshot;
    const render = (aq.renderOptionsJson as RenderMap | null) ?? {};
    return {
      id: aq.id,
      order: aq.order,
      score: Number(aq.score ?? 0),
      ...sanitizeQuestion(snapshot, render),
    };
  });

  const answers: Record<number, StudentAnswer> = {};
  const answerMeta: Record<number, { updatedAt: string | null; seq: number }> = {};
  for (const aq of aqs) {
    if (aq.answerJson) answers[aq.id] = aq.answerJson as StudentAnswer;
    answerMeta[aq.id] = {
      updatedAt: aq.answerUpdatedAt ? aq.answerUpdatedAt.toISOString() : null,
      seq: Number(aq.answerSeq ?? 0),
    };
  }

  const now = new Date();
  const graceEnds = new Date(attempt.expiresAt.getTime() + (exam.graceSeconds ?? 0) * 1000);
  const resultVisible = isResultVisible(
    exam.resultPolicy, exam.status, attempt.status, attempt.submittedAt,
  );

  const policy = resolveRunPolicy({
    lockdownLevel: attempt.lockdownLevelAtStart,
    webcamRequired: attempt.webcamRequiredAtStart,
    webcamIntervalSeconds: exam.webcamIntervalSeconds,
  });
  const webcamRetentionDaysRaw = await getSetting('ONLINE_EXAM_WEBCAM_RETENTION_DAYS').catch(() => '');
  const webcamRetentionDaysNum = Number(webcamRetentionDaysRaw);
  const webcamRetentionDays = Number.isFinite(webcamRetentionDaysNum) && webcamRetentionDaysNum >= 1 && webcamRetentionDaysNum <= 365
    ? Math.floor(webcamRetentionDaysNum)
    : 30;

  return {
    attempt: {
      id: attempt.id,
      status: attempt.status,
      attemptNo: attempt.attemptNo,
      startedAt: attempt.startedAt.toISOString(),
      expiresAt: attempt.expiresAt.toISOString(),
      submittedAt: attempt.submittedAt ? attempt.submittedAt.toISOString() : null,
      score: resultVisible && attempt.score != null ? Number(attempt.score) : null,
      maxScore: resultVisible && attempt.maxScore != null ? Number(attempt.maxScore) : null,
      percentage: resultVisible && attempt.percentage != null ? Number(attempt.percentage) : null,
      passed: resultVisible && attempt.passed != null ? attempt.passed === 1 : null,
      level: resultVisible ? asLevelResult(attempt.levelResult) : null,
    },
    exam: {
      id: exam.id,
      title: exam.title,
      description: exam.description ?? null,
      examType: exam.examType,
      durationMinutes: exam.durationMinutes,
      graceSeconds: exam.graceSeconds,
      allowBackwardNav: exam.allowBackwardNav === 1,
      allowReviewBeforeSubmit: exam.allowReviewBeforeSubmit === 1,
      resultPolicy: exam.resultPolicy,
      reviewPolicy: exam.reviewPolicy,
    },
    lockdown: {
      policy,
      webcamConsent: attempt.webcamConsentAt != null,
      sebRequest: looksLikeSeb(meta.ua),
      extendedMinutes: attempt.extendedMinutes,
      integrity: Number(attempt.integrityScore ?? 100),
      webcamRetentionDays,
    },
    serverNow: now.toISOString(),
    remainingMs: remainingMs(now, { expiresAt: attempt.expiresAt }),
    graceEndsMs: Math.max(0, graceEnds.getTime() - now.getTime()),
    questions,
    answers,
    answerMeta,
    resultVisible,
  };
}

// ─────────────────────────── ذخیرهٔ پاسخ ───────────────────────────

/** 🚀 فاز ۶ (بار ۲۰۰۰): graceSeconds آزمون غیرتغییرپذیر است — کش ۱۰ دقیقه‌ای
 *    per-worker تا کوئری defs از مسیر داغِ autosave حذف شود. */
const graceCache = new Map<number, { at: number; seconds: number }>();
const GRACE_TTL_MS = 10 * 60_000;
async function examGraceSeconds(examId: number): Promise<number> {
  const hit = graceCache.get(examId);
  if (hit && Date.now() - hit.at < GRACE_TTL_MS) return hit.seconds;
  const [exam] = await db.select({ graceSeconds: online_exam_defs.graceSeconds })
    .from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
  const seconds = exam?.graceSeconds ?? 0;
  graceCache.set(examId, { at: Date.now(), seconds });
  return seconds;
}

export async function saveAnswer(
  userId: number,
  attemptId: number,
  attemptQuestionId: number,
  answer: unknown,
  /** 🚀 فاز ۶: وقتی checkRunAccess تلاش را پیشخوانده (مالکیت+انقضا)، دوباره
   *  select نکن — یک رفت‌وبرگشت کمتر برای پرتقاضاترین مسیر autosave. */
  prefetched?: { studentId: number; examId: number; expiresAt: Date },
  /** P1-E2 گزارش UX: حل تعارض سؤالبهسؤال — seq افزایشی کلاینت برای هر سؤال و
   *  زمان اقدام کلاینت (اصلاحشده با انحراف ساعت سرور). اگر سرور برای همین سؤال
   *  نسخهٔ جدیدتری داشته باشد (بیش از ۱۰ ثانیه جلوتر از actionAt)، نوشتن کهنه
   *  رد میشود تا پخش مجدد بافر محلی پاسخ تازهٔ سرور را بازنویسی نکند. */
  clientMeta?: { seq?: number; actionAt?: string },
): Promise<
  | { ok: true; savedAt: string; serverNow: string; expiresAt: string; remainingMs: number; acceptedSeq: number | null }
  | {
    ok: false; error: string; code?: string;
    serverSeq?: number; serverAnswer?: unknown;
  }
> {
  try {
    let studentId: number;
    let examId: number;
    let expiresAt: Date;
    let webcamRequiredAtStart = 0;
    let webcamConsentAt: Date | null = null;
    if (prefetched && prefetched.expiresAt) {
      // مسیر سریع — checkRunAccess همین‌جا مالکیت/انقضا را با یک select گرفته است
      studentId = prefetched.studentId;
      examId = prefetched.examId;
      expiresAt = prefetched.expiresAt;
      // گیت وب‌کم: فقط دو ستون سبک (PK) — برای جلوگیری از ذخیرهٔ پاسخ بدون رضایت.
      const [w] = await db.select({
        webcamRequiredAtStart: online_exam_attempts.webcamRequiredAtStart,
        webcamConsentAt: online_exam_attempts.webcamConsentAt,
      }).from(online_exam_attempts).where(eq(online_exam_attempts.id, attemptId)).limit(1);
      webcamRequiredAtStart = w?.webcamRequiredAtStart ?? 0;
      webcamConsentAt = w?.webcamConsentAt ?? null;
    } else {
      const [row] = await db.select({
        studentId: online_exam_attempts.studentId,
        status: online_exam_attempts.status,
        expiresAt: online_exam_attempts.expiresAt,
        examId: online_exam_attempts.examId,
        webcamRequiredAtStart: online_exam_attempts.webcamRequiredAtStart,
        webcamConsentAt: online_exam_attempts.webcamConsentAt,
      })
        .from(online_exam_attempts)
        .where(and(
          eq(online_exam_attempts.id, attemptId),
          eq(online_exam_attempts.studentId, (await getStudentByUser(userId))?.id ?? -1),
        ))
        .limit(1);
      if (!row) return { ok: false, error: 'تلاش پیدا نشد.' };
      if (row.status !== 'IN_PROGRESS') return { ok: false, error: 'این تلاش بسته شده است.' };
      studentId = row.studentId;
      examId = row.examId;
      expiresAt = row.expiresAt;
      webcamRequiredAtStart = row.webcamRequiredAtStart ?? 0;
      webcamConsentAt = row.webcamConsentAt ?? null;
    }
    const graceSeconds = await examGraceSeconds(examId);
    const graceEnds = expiresAt.getTime() + graceSeconds * 1000;
    if (Date.now() > graceEnds) return { ok: false, error: 'زمان پاسخ‌دهی تمام شده است.' };

    // گیت وب‌کم: ذخیرهٔ پاسخ هم قبل از ثبت رضایت در آزمون‌های وب‌کم‌الزامی پذیرفته نمی‌شود.
    // (مسیر prefetched گیت اصلی را در submitCore دارد؛ اینجا برای مسیر غیر-prefetched هم می‌بندد.)
    if (webcamRequiredAtStart === 1 && !webcamConsentAt) {
      return { ok: false, error: 'برای این آزمون ثبت رضایت‌نامهٔ وب‌کم الزامی است. ابتدا رضایت را ثبت کنید.' };
    }

    if (!isValidAnswerShape(answer)) return { ok: false, error: 'ساختار پاسخ نامعتبر است.' };
    const answerText = JSON.stringify(answer);
    if (answerText.length > 20_000) return { ok: false, error: 'پاسخ بیش از حد بزرگ است.' };

    const now = new Date();
    const seqVal = normalizeAnswerSeq(clientMeta?.seq);
    const actionAtTs = clientMeta?.actionAt ?? null;
    // یک رفت‌وبرگشت: CTE دو UPDATE را در یک statement پارامتری اجرا میکند —
    // سؤالِ خارج از این تلاش هرگز تغییر نمیکند (شرط attemptId در هر دو).
    // گارد نسخهٔ کهنه در سطح DB: وقتی کلاینت seq بفرستد، فقط نوشتاری که seq آن
    // کمتر از answerSeq ذخیره‌شده نیست پذیرفته می‌شود (seq یکنواخت). اگر seq نباشد
    // (کلاینت قدیمی)، گارد زمانی actionAt جایگزین می‌شود.
    // قفل سری‌سازی روی ردیف تلاش (همان ردیفی که submitCore با .for('update') قفل می‌کند) +
    // شرط IN_PROGRESS داخل خودِ CTE: در PostgreSQL آپدیت CTE حتی وقتی UPDATE بیرونی ۰ ردیف دارد commit می‌شود،
    // پس بدون این قفل، تغییر پاسخ پس از submit (یا در رقابت هم‌زمان با submit) ممکن بود.
    const upd = await db.execute(sql`
      with att_lock as (
        select "id" from "online_exam_attempts"
        where "id" = ${attemptId}
          and "studentId" = ${studentId}
          and "status" = 'IN_PROGRESS'
        for update
      ),
      aq_upd as (
        update "online_exam_attempt_questions" aq
          set "answerJson" = ${answerText}::jsonb, "answerUpdatedAt" = ${now}::timestamptz,
              "answerSeq" = coalesce(${seqVal}::int, aq."answerSeq", 0)
          where aq."id" = ${attemptQuestionId} and aq."attemptId" = ${attemptId}
            and exists (select 1 from att_lock)
            and (
              (
                ${seqVal}::int is not null
                and coalesce(aq."answerSeq", 0) <= ${seqVal}::int
              )
              or
              (
                ${seqVal}::int is null
                and (
                  ${actionAtTs}::timestamptz is null
                  or aq."answerUpdatedAt" is null
                  or aq."answerUpdatedAt" <= ${actionAtTs}::timestamptz + interval '10 seconds'
                )
              )
            )
        returning 1 as ok
      )
      update "online_exam_attempts" a
        set "lastHeartbeatAt" = ${now}::timestamptz
        where a."id" = ${attemptId}
          and a."studentId" = ${studentId}
          and a."status" = 'IN_PROGRESS'
          and exists (select 1 from aq_upd)
        returning a."id"
    `);
    const updated = (upd as unknown as { rows: unknown[] }).rows?.length ?? 0;
    if (updated === 0) {
      // تشخیص «تلاش بسته‌شده» از «نسخهٔ کهنه» و «سؤال ناموجود»
      const probeRes = await db.execute(sql`
        select a."status" as "attemptStatus", aq."id" as "aqId",
               aq."answerSeq" as "answerSeq", aq."answerJson" as "answerJson"
        from "online_exam_attempts" a
        left join "online_exam_attempt_questions" aq
          on aq."id" = ${attemptQuestionId} and aq."attemptId" = a."id"
        where a."id" = ${attemptId} and a."studentId" = ${studentId}
        limit 1
      `);
      const probe = (probeRes.rows ?? [])[0] as {
        attemptStatus?: string; aqId?: number | null; answerSeq?: number | null; answerJson?: unknown;
      } | undefined;
      if (probe?.attemptStatus && probe.attemptStatus !== 'IN_PROGRESS') {
        return { ok: false, error: 'این تلاش بسته شده است و دیگر قابل تغییر نیست.', code: 'ATTEMPT_CLOSED' };
      }
      if (probe?.aqId != null) {
        return {
          ok: false,
          error: 'این پاسخ قدیمی‌تر از نسخهٔ ذخیره‌شدهٔ سرور است و نادیده گرفته شد.',
          code: 'STALE_ANSWER',
          serverSeq: Number(probe.answerSeq ?? 0),
          serverAnswer: probe.answerJson ?? null,
        };
      }
      return { ok: false, error: 'سؤال تلاش پیدا نشد.' };
    }

    return {
      ok: true,
      savedAt: now.toISOString(),
      serverNow: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      remainingMs: Math.max(0, expiresAt.getTime() - now.getTime()),
      acceptedSeq: seqVal ?? clientMeta?.seq ?? null,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'ذخیرهٔ پاسخ ناموفق بود.' };
  }
}

// ─────────────────────────── ارسال و تصحیح ───────────────────────────

export interface SubmitResult {
  ok: true;
  status: string;
  resultVisible: boolean;
  score: number | null;
  maxScore: number | null;
  percentage: number | null;
  passed: boolean | null;
  level: LevelResult | null;
  needsManual: boolean;
}

/** دادهٔ ممیزی/اعلان ارسال — در سطح ماژول تا هم submitCore و هم notifyExamSubmit ببینند. */
type SubmitAudit = {
  examId: number; attemptId: number; examTitle: string;
  score: number; maxScore: number; needsManual: boolean; level: string | null; byProctor: boolean;
  resultVisible: boolean;
};

/**
 * هستهٔ ارسال — مشترک بین «ارسال خود دانشجو» و «ارسال اجباری مراقب».
 *
 * چرا یک هسته: منطق تصحیح/نمره‌گذاری نباید دو نسخه شود؛ تفاوت فقط در
 * مالکیت است. `actor.studentId = null` یعنی مراقب/آموزش (بررسی مالکیت حذف
 * می‌شود، ولی نقش در لایهٔ اکشن گارد دارد و در audit ثبت می‌شود).
 */
async function submitCore(
  attemptId: number,
  reason: 'MANUAL' | 'TIMEOUT' | 'FORCED' | 'PROCTOR' | 'NETWORK',
  actor: { userId: number; studentId: number | null },
): Promise<SubmitResult | { ok: false; error: string }> {
  try {
    let submitAudit: SubmitAudit | null = null;
    const result = await db.transaction(async (tx) => {
      const [attempt] = await tx.select().from(online_exam_attempts)
        .where(actor.studentId == null
          ? eq(online_exam_attempts.id, attemptId)
          : and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, actor.studentId)))
        .for('update')
        .limit(1);
      if (!attempt) throw new Error('تلاش پیدا نشد.');
      if (attempt.status === 'VOIDED') throw new Error('این تلاش ابطال شده است.');

      const [exam] = await tx.select().from(online_exam_defs).where(eq(online_exam_defs.id, attempt.examId)).limit(1);
      if (!exam) throw new Error('آزمون پیدا نشد.');

      // ⏰ پس از سررسید + مهلت شبکه، «ارسال دستی» دیگر معنا ندارد؛ همان هسته با دلیل TIMEOUT ثبت می‌شود
      // تا پاسخ‌های ذخیره‌شده (از جمله ذخیرهٔ خودکار تا پایان مهلت) نمره‌دهی شوند و رخداد FORCE_SUBMIT ثبت شود.
      if (reason === 'MANUAL'
        && Date.now() > attempt.expiresAt.getTime() + (exam.graceSeconds ?? 0) * 1000) {
        reason = 'TIMEOUT';
      }

      if (attempt.status !== 'IN_PROGRESS') {
        const visibleNow = isResultVisible(exam.resultPolicy, exam.status, attempt.status, attempt.submittedAt);
        return {
          ok: true as const,
          status: attempt.status,
          resultVisible: visibleNow,
          score: visibleNow && attempt.score != null ? Number(attempt.score) : null,
          maxScore: visibleNow && attempt.maxScore != null ? Number(attempt.maxScore) : null,
          percentage: visibleNow && attempt.percentage != null ? Number(attempt.percentage) : null,
          passed: visibleNow && attempt.passed != null ? attempt.passed === 1 : null,
          level: visibleNow ? asLevelResult(attempt.levelResult) : null,
          needsManual: attempt.status === 'SUBMITTED',
        };
      }

      // قفل سمت سرور: دانشجو نمی‌تواند با ادعای TIMEOUT، آزمون را ساعت‌ها زودتر ببندد.
      if (isEarlyStudentTimeout(reason, actor.studentId, Date.now(), attempt.expiresAt.getTime())) {
        return { ok: false as const, error: 'زمان آزمون هنوز به پایان نرسیده است؛ تا پایان تایمر می‌توانید به پاسخ‌دهی ادامه دهید.' };
      }

      // وب‌کم اجباری: ارسال دستی دانشجو بدون ثبت رضایت‌نامه/گیت وب‌کم پذیرفته نمی‌شود.
      // (ارسال TIMEOUT/اجباریِ سیستم و ارسال پروکتور برای جلوگیری از گیرکردن تلاش مسدود نمی‌شود.)
      if (attempt.webcamRequiredAtStart === 1 && !attempt.webcamConsentAt && actor.studentId != null && reason === 'MANUAL') {
        return { ok: false as const, error: 'برای این آزمون ثبت رضایت‌نامهٔ وب‌کم الزامی است. ابتدا رضایت را ثبت کنید و سپس ارسال را انجام دهید.' };
      }

      const aqs = await tx.select().from(online_exam_attempt_questions)
        .where(eq(online_exam_attempt_questions.attemptId, attemptId))
        .orderBy(asc(online_exam_attempt_questions.order));

      const answers = new Map<number, StudentAnswer | null>();
      for (const aq of aqs) {
        const render = (aq.renderOptionsJson as RenderMap | null) ?? {};
        const raw = (aq.answerJson as StudentAnswer | null) ?? null;
        answers.set(aq.id, resolveMatchAnswer(raw, render));
      }

      const graded = gradeAttempt(
        aqs.map(aq => ({
          questionId: aq.id,
          snapshot: aq.snapshotJson as QuestionSnapshot,
          maxScore: Number(aq.score ?? 0),
        })),
        answers,
      );

      for (const item of graded.items) {
        const g = item;
        await tx.update(online_exam_attempt_questions).set({
          autoScore: g.score == null ? null : String(g.score),
          finalScore: g.score == null ? null : String(g.score),
          gradingStatus: g.score == null ? 'UNGRADED' : 'AUTO_GRADED',
        }).where(eq(online_exam_attempt_questions.id, g.questionId));
      }

      // با سؤال تشریحیِ در انتظار تصحیح، «قبول/مردود» نهایی معنا ندارد (null می‌ماند تا تکمیل تصحیح)
      const passed = graded.needsManual || exam.passScore == null
        ? null
        : (graded.percentage / 100) * 20 >= Number(exam.passScore);
      // سطح فقط با تصحیح کامل معنا دارد؛ با سؤال تشریحیِ در انتظار، null می‌ماند
      // تا گزارش عدد نیمه‌کاره را به‌عنوان سطح نهایی نشان ندهد.
      const level = graded.needsManual ? null : resolveLevel(exam.levelCuts, graded.percentage);
      const status = graded.needsManual ? 'SUBMITTED' : 'GRADED';
      const now = new Date();

      // امتیاز یکپارچگی از رخدادهای ثبت‌شده — سرور، نه ادعای کلاینت.
      const evRows = await tx.select({ type: online_exam_events.type })
        .from(online_exam_events).where(eq(online_exam_events.attemptId, attemptId));
      const integrity = integrityScore(evRows);

      await tx.update(online_exam_attempts).set({
        status,
        submittedAt: now,
        submitReason: reason,
        score: String(graded.score),
        maxScore: String(graded.max),
        percentage: String(graded.percentage),
        passed: passed == null ? null : (passed ? 1 : 0),
        levelResult: level,
        integrityScore: integrity,
      }).where(eq(online_exam_attempts.id, attemptId));

      await tx.insert(online_exam_events).values({
        attemptId,
        type: actor.studentId == null && reason !== 'MANUAL' ? 'FORCE_SUBMIT' : 'SUBMIT',
        severity: 'INFO',
        payloadJson: {
          reason, score: graded.score, max: graded.max, needsManual: graded.needsManual,
          level: level?.label ?? null, byProctor: actor.studentId == null,
        },
      });

      const visibleNow = isResultVisible(exam.resultPolicy, exam.status, status, now);
      submitAudit = {
        examId: attempt.examId, attemptId, examTitle: exam.title,
        score: graded.score, maxScore: graded.max, needsManual: graded.needsManual,
        level: level?.label ?? null, byProctor: actor.studentId == null,
        resultVisible: visibleNow,
      };

      return {
        ok: true as const,
        status,
        resultVisible: visibleNow,
        score: visibleNow ? graded.score : null,
        maxScore: visibleNow ? graded.max : null,
        percentage: visibleNow ? graded.percentage : null,
        passed: visibleNow ? passed : null,
        level: visibleNow ? level : null,
        needsManual: graded.needsManual,
      };
    });

    // ممیزیِ ارسال هم پس از commit؛ مسیر تصحیح نباید پشت قفل سراسری بماند.
    if (submitAudit) {
      // TS تخصیص داخل کال‌بک تراکنش را ردیابی نمی‌کند؛ cast امن است.
      const payload = submitAudit as SubmitAudit;
      auditSoon(actor.userId, 'ONLINE_EXAM_ATTEMPT_SUBMIT', 'online_exam_attempts', attemptId, {
        ...payload, reason,
      });
      // P1-E3: اعلان رویداد آزمون فقط برای ارسالِ خود دانشجو (نه مراقب)،
      // پس از commit و fire-and-forget — شکست اعلان هرگز ارسال را شکست نمیدهد.
      if (actor.studentId != null) {
        void notifyExamSubmit(actor.userId, payload, reason);
      }
    }

    return result;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'ارسال آزمون ناموفق بود.' };
  }
}

/** P1-E3: اعلان رویدادهای آزمون به دانشجو — با احترام به ترجیح کاربر
 *  (user_notification_prefs.examEvents) و کانالهای فعال NOTIFY_CHANNELS. */
async function notifyExamSubmit(userId: number, a: SubmitAudit, reason: string): Promise<void> {
  try {
    const [pref] = await db.select({ examEvents: user_notification_prefs.examEvents })
      .from(user_notification_prefs)
      .where(eq(user_notification_prefs.userId, userId))
      .limit(1);
    if (pref && pref.examEvents === 0) return;
    const how = reason === 'TIMEOUT'
      ? 'زمان آزمون به پایان رسید و پاسخ‌ها به‌صورت خودکار ثبت شد.'
      : reason === 'NETWORK'
        ? 'پاسخ‌های شما پس از قطعی شبکه ثبت شد.'
        : 'پاسخ‌های شما با موفقیت ثبت شد.';
    // متن کامل اعلان: نام درس، نام/شمارهٔ دانشجو، عنوان آزمون و نشانی سامانه
    const [courseRow] = await db.select({ title: courses.title })
      .from(online_exam_defs)
      .innerJoin(course_offerings, eq(course_offerings.id, online_exam_defs.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(online_exam_defs.id, a.examId)).limit(1);
    const [stuRow] = await db.select({
      name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
      code: students.studentCode,
    }).from(students).innerJoin(users, eq(users.id, students.userId))
      .where(eq(students.userId, userId)).limit(1);
    const pageUrl = await examSystemUrl('/student/online-exams');
    const studentLabel = stuRow?.name ? examStudentLabel(stuRow.name, stuRow.code) : '';
    const courseTitle = courseRow?.title ?? '—';
    await notifyUserMultichannel({
      userId,
      eventCode: 'EXAM_SUBMITTED',
      text: examSubmittedText({
        course: courseTitle, exam: a.examTitle, student: studentLabel,
        how, attemptId: a.attemptId, pageUrl,
      }),
    });
    if (a.resultVisible && a.score != null && a.maxScore > 0) {
      await notifyUserMultichannel({
        userId,
        eventCode: 'EXAM_GRADE_PUBLISHED',
        text: gradeFinalizedText({
          course: courseTitle, exam: a.examTitle, student: studentLabel,
          score: a.score, max: a.maxScore, attemptId: a.attemptId, pageUrl,
        }),
      });
    }
  } catch (e) {
    log.warn('exam_notify_failed', { err: e instanceof Error ? e.message : String(e) });
  }
}

export async function submitAttempt(
  userId: number,
  attemptId: number,
  reason: 'MANUAL' | 'TIMEOUT' | 'FORCED' | 'PROCTOR' | 'NETWORK' = 'MANUAL',
): Promise<SubmitResult | { ok: false; error: string }> {
  const student = await getStudentByUser(userId);
  if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };
  // دفاع در عمق: دانشجو هرگز نمی‌تواند دلیل ارسال مراقب (FORCED/PROCTOR) ثبت کند.
  const safeReason: 'MANUAL' | 'TIMEOUT' = reason === 'TIMEOUT' ? 'TIMEOUT' : 'MANUAL';
  return submitCore(attemptId, safeReason, { userId, studentId: student.id });
}

/**
 * ارسال اجباری توسط مراقب/آموزش — بدون نیاز به نشست دانشجو.
 * ⚠ گارد نقش در لایهٔ اکشن/روت است؛ این تابع فقط اجرا می‌کند.
 */
export async function forceSubmitAsProctor(
  attemptId: number,
  actorUserId: number,
  reason: 'FORCED' | 'PROCTOR' | 'TIMEOUT' = 'PROCTOR',
): Promise<SubmitResult | { ok: false; error: string }> {
  return submitCore(attemptId, reason, { userId: actorUserId, studentId: null });
}

/**
 * ⏰ خاتمهٔ خودکار تلاش‌های سررسیدشده — تلاشِ IN_PROGRESS که
 * `expiresAt + مهلت شبکهٔ آزمون` گذشته باشد، با دلیل TIMEOUT نهایی و تصحیح می‌شود.
 *
 * چرا این تابع: پیش‌تر تلاشِ رهاشده (مرورگر بسته/قطعی/بی‌خیالی) برای همیشه
 * IN_PROGRESS می‌ماند — نمره‌دهی نمی‌شد، در داشبورد «ادامهٔ آزمون» مرده نشان
 * داده می‌شد و ارسال دیرهنگام هم به‌عنوان ارسال عادی پذیرفته می‌شد.
 *
 * دو مسیر مصرف:
 *   • تنبل: `listStudentExams` / `startAttempt` / `getAttemptState` تلاش‌های *خودِ همان دانشجو* را نهایی می‌کنند؛
 *   • کرون: `POST /api/cron/online-exam-finalize` همه را دسته‌ای (سقف per-run) نهایی می‌کند.
 *
 * کیستمِ بازیگر برای ممیزی: `userId` همان دانشجوی مالک تلاش است (نه کاربر سیستمی) —
 * هم FK معتبر دارد و هم رخداد «خاتمهٔ خودکار تلاش خودش» صادقانه ثبت می‌شود.
 */
export async function finalizeExpiredAttempts(
  opts: { studentId?: number; limit?: number } = {},
): Promise<{ finalized: number; checked: number }> {
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const res = await db.execute(sql`
    select a."id" as "attemptId", s."userId" as "studentUserId"
    from "online_exam_attempts" a
    join "online_exam_defs" e on e."id" = a."examId"
    join "students" s on s."id" = a."studentId"
    where a."status" = 'IN_PROGRESS'
      ${opts.studentId != null ? sql`and a."studentId" = ${opts.studentId}` : sql``}
      and a."expiresAt" + (coalesce(e."graceSeconds", 0) || ' seconds')::interval < now()
    order by a."expiresAt"
    limit ${limit}
  `);
  const rows = ((res.rows ?? []) as { attemptId: number | string; studentUserId: number | string }[]);
  let finalized = 0;
  for (const r of rows) {
    const out = await submitCore(Number(r.attemptId), 'TIMEOUT', { userId: Number(r.studentUserId), studentId: null });
    if ('ok' in out && out.ok) finalized++;
  }
  return { finalized, checked: rows.length };
}

/**
 * نهایی‌سازی همهٔ تلاش‌های بازِ «یک آزمون مشخص» — با دلیل FORCED.
 *
 * کی استفاده می‌شود: استاد/مدیر آزمون را می‌بندد یا لغو انتشار می‌کند؛ تلاش‌های
 * IN_PROGRESS نباید پشت آزمونِ بسته ادامه پیدا کنند. دسته‌ای تا اتمام (با سقف
 * امنیتی دسته‌ها) اجرا می‌شود و پس از commitِ تغییر وضعیت آزمون فراخوانی می‌گردد.
 */
export async function finalizeExamOpenAttempts(
  examId: number,
  reason: 'FORCED' | 'TIMEOUT' = 'FORCED',
): Promise<{ finalized: number }> {
  const BATCH = 100;
  const MAX_BATCHES = 10;
  let finalized = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const res = await db.execute(sql`
      select a."id" as "attemptId", s."userId" as "studentUserId"
      from "online_exam_attempts" a
      join "students" s on s."id" = a."studentId"
      where a."examId" = ${examId} and a."status" = 'IN_PROGRESS'
      order by a."id"
      limit ${BATCH}
    `);
    const rows = ((res.rows ?? []) as { attemptId: number | string; studentUserId: number | string }[]);
    if (rows.length === 0) break;
    for (const r of rows) {
      const out = await submitCore(Number(r.attemptId), reason, { userId: Number(r.studentUserId), studentId: null });
      if ('ok' in out && out.ok) finalized++;
    }
    if (rows.length < BATCH) break;
  }
  return { finalized };
}

// ─────────────────────────── برگهٔ بازبینی دانشجو ───────────────────────────

export interface ReviewItemView {
  /** شمارهٔ ۱-مبنای سؤال در برگهٔ بازبینی */
  order: number;
  type: string;
  stem: string;
  options: { label: string; body: string }[];
  media?: { key: string; name?: string }[];
  maxScore: number;
  /** پاسخ خود دانشجو — فقط وقتی OWN_ANSWER در ماتریس مجاز است. */
  own: string | null;
  /** پاسخ صحیح — فقط وقتی CORRECT_ANSWER مجاز است. */
  correct: string | null;
  /** درست/غلط/— — فقط وقتی CORRECTNESS مجاز است. */
  correctFlag: boolean | null | undefined;
  /** نمرهٔ همین سؤال — فقط وقتی MARKS مجاز است. */
  score: number | null;
  /** توضیح سؤال — فقط وقتی FEEDBACK مجاز است. */
  explanation: string | null;
  /** دیدگاه مصحح — فقط وقتی GENERAL_FEEDBACK مجاز است. */
  graderComment: string | null;
  needsManual: boolean;
}

/**
 * برگهٔ بازبینی تفصیلی دانشجو — هر قلم دقیقاً طبق «ماتریس بازخورد» آزمون
 * (`reviewMatrix`؛ نبودِ آن ⇒ پیش‌فرض `DEFAULT_REVIEW_MATRIX`) و مرحلهٔ
 * `reviewPhaseOf` پالایش می‌شود. محتوای قلمِ غیرمجاز اصلاً از سرور بیرون نمی‌رود.
 *
 * نمرهٔ کل/درصد (OVERALL_FEEDBACK) هم مشمول `resultPolicy` است.
 */
export async function getAttemptReview(
  userId: number,
  attemptId: number,
): Promise<
  | {
      ok: true;
      phase: 'immediate' | 'open' | 'closed';
      examTitle: string;
      submittedAt: string | null;
      needsManual: boolean;
      overall: { score: number; maxScore: number; percentage: number; passed: boolean | null; level: LevelResult | null } | null;
      items: ReviewItemView[];
    }
  | { ok: false; error: string }
> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

    const [attempt] = await db.select().from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };
    if (attempt.status === 'IN_PROGRESS') return { ok: false, error: 'آزمون هنوز در جریان است؛ برگهٔ بازبینی پس از ارسال فعال می‌شود.' };

    const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, attempt.examId)).limit(1);
    if (!exam) return { ok: false, error: 'آزمون پیدا نشد.' };

    const phase = reviewPhaseOf({ examStatus: exam.status, endAt: exam.endAt });
    const matrix = (exam.reviewMatrix as ReviewMatrix | null) ?? DEFAULT_REVIEW_MATRIX;
    const resultVisible = isResultVisible(exam.resultPolicy, exam.status, attempt.status, attempt.submittedAt);

    const aqs = await db.select().from(online_exam_attempt_questions)
      .where(eq(online_exam_attempt_questions.attemptId, attemptId))
      .orderBy(asc(online_exam_attempt_questions.order));

    const items: ReviewItemView[] = aqs.map(aq => {
      const snapshot = aq.snapshotJson as QuestionSnapshot;
      const render = (aq.renderOptionsJson as RenderMap | null) ?? {};
      const resolved = resolveMatchAnswer((aq.answerJson as StudentAnswer | null), render);
      const showOwn = isReviewVisible(matrix, phase, 'OWN_ANSWER');
      const showCorrect = isReviewVisible(matrix, phase, 'CORRECT_ANSWER');
      const showCorrectness = isReviewVisible(matrix, phase, 'CORRECTNESS');
      const showMarks = isReviewVisible(matrix, phase, 'MARKS');
      const showFeedback = isReviewVisible(matrix, phase, 'FEEDBACK');
      const showGeneral = isReviewVisible(matrix, phase, 'GENERAL_FEEDBACK');

      const key = snapshot.answerKey ?? null;
      const bodyOf = (label: string) => snapshot.options?.find(o => o.label === label)?.body ?? label;
      // برچسبهای نمایشی همان الف..ح دیده‌شده توسط دانشجو (بر اساس ترتیب به‌هم‌ریختهٔ تلاش)
      const optionOrder = render.optionOrder ?? (snapshot.options ?? []).map(o => o.label);
      const displayLabelOf = (canonical: string) => {
        const i = optionOrder.indexOf(canonical);
        return optionLabelFa(i >= 0 ? String.fromCharCode(65 + i) : canonical);
      };
      const shownOptions = sanitizeQuestion(snapshot, render).options.map(o => ({
        label: displayLabelOf(o.label), body: o.body,
      }));
      let correctView: string | null = null;
      if (showCorrect && key) {
        if (key.kind === 'CHOICE') correctView = key.correctLabels.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join('، ');
        else if (key.kind === 'TEXT') correctView = key.accepted.join(' | ');
        else if (key.kind === 'NUMERIC') correctView = `${key.accepted.join(' | ')}${key.tolerance > 0 ? ` (تلورانس ±${key.tolerance})` : ''}`;
        else if (key.kind === 'MATCH') correctView = Object.entries(key.pairs).map(([l, v]) => `${displayLabelOf(l)} → ${v}`).join(' · ');
        else if (key.kind === 'ORDER') correctView = key.order.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join(' → ');
        else correctView = null;
      }

      let ownView: string | null = null;
      if (showOwn) {
        const a = resolved;
        if (!a || a.kind === 'NONE') ownView = 'بی‌پاسخ';
        else if (a.kind === 'CHOICE') ownView = a.selected.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join('، ') || 'بی‌پاسخ';
        else if (a.kind === 'TEXT') ownView = a.text || 'بی‌پاسخ';
        else if (a.kind === 'NUMERIC') ownView = a.value;
        else if (a.kind === 'MATCH') ownView = Object.entries(a.pairs).map(([l, v]) => `${displayLabelOf(l)} → ${v}`).join(' · ') || 'بی‌پاسخ';
        else if (a.kind === 'ORDER') ownView = a.order.map(l => `${displayLabelOf(l)}) ${bodyOf(l)}`).join(' → ');
        else if (a.kind === 'FILE') ownView = [a.text, (a.files ?? []).length ? `${(a.files ?? []).length} فایل پیوست` : ''].filter(Boolean).join(' — ') || 'بی‌پاسخ';
        else ownView = '—';
      }

      const g = gradeQuestion({ snapshot, answer: resolved, maxScore: Number(aq.score ?? 0) });
      const needsManual = aq.gradingStatus === 'UNGRADED' && snapshot.type !== 'DESCRIPTION';

      return {
        order: aq.order + 1,
        type: snapshot.type,
        stem: snapshot.stem,
        options: shownOptions,
        media: snapshot.media,
        maxScore: Number(aq.score ?? 0),
        own: ownView,
        correct: correctView,
        correctFlag: showCorrectness ? g.correct : undefined,
        score: showMarks ? (aq.finalScore != null ? Number(aq.finalScore) : null) : null,
        explanation: showFeedback ? (snapshot.explanation ?? null) : null,
        graderComment: showGeneral ? (aq.graderComment ?? null) : null,
        needsManual,
      };
    });

    const showOverall = isReviewVisible(matrix, phase, 'OVERALL_FEEDBACK') && resultVisible;
    const overall = showOverall
      ? {
        score: Number(attempt.score ?? 0),
        maxScore: Number(attempt.maxScore ?? 0),
        percentage: Number(attempt.percentage ?? 0),
        passed: attempt.passed == null ? null : attempt.passed === 1,
        level: asLevelResult(attempt.levelResult),
      }
      : null;

    return {
      ok: true,
      phase,
      examTitle: exam.title,
      submittedAt: attempt.submittedAt ? attempt.submittedAt.toISOString() : null,
      needsManual: attempt.status === 'SUBMITTED' || attempt.status === 'GRADING',
      overall,
      items,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خواندن برگهٔ بازبینی ناموفق بود.' };
  }
}

// ─────────────────────────── رخدادها ───────────────────────────

const MAX_EVENTS_PER_ATTEMPT = 2000;

export async function logEvents(
  userId: number,
  attemptId: number,
  events: { type: string; severity?: string; payload?: unknown }[],
): Promise<{ ok: true; ignored?: boolean } | { ok: false; error: string }> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };
    const [attempt] = await db.select({
      id: online_exam_attempts.id,
      status: online_exam_attempts.status,
      deviceHash: online_exam_attempts.deviceHash,
    })
      .from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };
    // تلاش بسته‌شده دیگر نباید رخداد جدید، ضربان یا امتیاز یکپارچگی را تغییر دهد.
    // پاسخ ok (با ignored) تا صف تلاش مجدد کلاینت بیهوده تکرار نشود.
    if (attempt.status !== 'IN_PROGRESS') return { ok: true, ignored: true };

    // فیلتر انواع مجاز کلاینت + سقف سخت ۲۰ ردیف در خروجی نهایی (حتی با DEVICE_CHANGE)
    // و شدت تعیین‌شده توسط سرور + سقف حجم payload انجام می‌شود.
    const prepared = prepareClientEventBatch(events, attemptId, attempt.deviceHash);

    if (prepared.deviceHashToBind) {
      await db.update(online_exam_attempts)
        .set({ deviceHash: prepared.deviceHashToBind })
        .where(eq(online_exam_attempts.id, attemptId));
    }

    if (prepared.rows.length) {
      // سقف کل رویداد هر تلاش: جلوگیری از رشد بی‌حد جدول/محاسبهٔ یکپارچگی (حملهٔ burst).
      // پاسخ ok+ignored تا کلاینت صف را تخلیه کند و retry بیهوده نکند.
      const [countRow] = await db.select({ n: sql<number>`count(*)::int` })
        .from(online_exam_events)
        .where(eq(online_exam_events.attemptId, attemptId));
      if (Number(countRow?.n ?? 0) >= MAX_EVENTS_PER_ATTEMPT) {
        return { ok: true, ignored: true };
      }

      await db.insert(online_exam_events).values(prepared.rows as never);
      // امتیاز یکپارچگی همین‌جا تازه می‌شود تا داشبورد مراقب یک ستون ساده
      // بخواند و لازم نباشد برای هر دانشجو کل رخدادها را دوباره حساب کند.
      const typeRows = await db.select({ type: online_exam_events.type })
        .from(online_exam_events).where(eq(online_exam_events.attemptId, attemptId));
      await db.update(online_exam_attempts)
        .set({ lastHeartbeatAt: new Date(), integrityScore: integrityScore(typeRows) })
        .where(eq(online_exam_attempts.id, attemptId));
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'ثبت رخداد ناموفق بود.' };
  }
}

// ─────────────────────────── فهرست دانشجو ───────────────────────────

export interface StudentExamRow {
  examId: number;
  title: string;
  description: string | null;
  examType: string;
  status: string;
  course: string;
  startAt: string | null;
  endAt: string | null;
  durationMinutes: number;
  attemptsAllowed: number;
  attemptsUsed: number;
  lockdownLevel: string;
  /** وب‌کم برای این آزمون لازم است؟ (P1-E1: نشان شرط اجرا در فهرست) */
  webcamRequired: boolean;
  activeAttemptId: number | null;
  lastAttemptId: number | null;
  lastScore: number | null;
  lastPercentage: number | null;
  /** نمرات ارائه نهایی شده؟ ( REVIEW پس از آن فعال میشود، پیش از آن OBJECTION) */
  gradesFinalized: boolean;
  /** وضعیت درخواست باز/اعتراض ثبتشدهٔ دانشجو روی آخرین تلاش (NULL = هیچ) */
  appealStatus: string | null;
  appealKind: string | null;
  /**
   * آخرین تلاشی که تصحیح آن کامل شده (status GRADED/PUBLISHED و score معتبر)
   * و نتیجه‌اش طبق resultPolicy برای دانشجو قابل نمایش است.
   * اعتراض/بازبینی فقط روی چنین تلاشی فعال میشود — نه به‌محض ارسال، چون
   * submitCore نمرهٔ خودکار سؤال‌های عینی را پیش از تصحیح تشریحی هم می‌نویسد.
   */
  gradedAttemptId: number | null;
  /** آیا نمره و دکمهٔ اعتراض برای دانشجو نمایش داده شود؟ (resultPolicy) */
  resultVisible: boolean;
}

export async function listStudentExams(userId: number): Promise<StudentExamRow[]> {
  const student = await getStudentByUser(userId);
  if (!student) return [];

  // ⏰ خاتمهٔ تنبل تلاش‌های سررسیدشدهٔ خود دانشجو — سهمیه و «ادامهٔ آزمون» مرده را پاک می‌کند
  await finalizeExpiredAttempts({ studentId: student.id, limit: 20 }).catch(() => { /* خواندن لیست نباید به‌خاطر خاتمه بشکند */ });

  const res = await db.execute(sql`
    /* 🧩 آزمون مشترک: نام درس و وضعیت نهایی‌شدن نمره باید از «ارائهٔ خود دانشجو»
       خوانده شود، نه ارائهٔ اصلی آزمون؛ وگرنه دانشجوی گروه دوم نام درس دیگری
       می‌بیند. اگر ثبت‌نامی نبود، به ارائهٔ اصلی برمی‌گردیم. */
    select e.id, e.title, e."description", e."examType", e.status, e."startAt", e."endAt", e."durationMinutes",
           e."attemptsAllowed", e."lockdownLevel", e."webcamRequired", e."resultPolicy",
           coalesce(so.course, c.title) as course,
           (coalesce(so."gradesFinalizedAt", o."gradesFinalizedAt") is not null) as "grades_finalized",
           (select count(*) from "online_exam_attempts" a
             where a."examId" = e.id and a."studentId" = ${student.id})::int as attempts_used,
           (select a.id from "online_exam_attempts" a
             where a."examId" = e.id and a."studentId" = ${student.id} and a.status = 'IN_PROGRESS'
             order by a.id desc limit 1) as active_attempt,
           (select a.id from "online_exam_attempts" a
             where a."examId" = e.id and a."studentId" = ${student.id}
             order by a.id desc limit 1) as last_attempt,
           ga.score as last_score,
           ga.percentage as last_percentage,
           ga.id as "graded_attempt",
           ga.status as "graded_status",
           ga."submittedAt" as "graded_submitted_at",
           (select r.status from "online_exam_review_requests" r
             join "online_exam_attempts" a2 on a2.id = r."attemptId"
             where a2."examId" = e.id and a2."studentId" = ${student.id}
             order by r.id desc limit 1) as "appeal_status",
           (select r.kind from "online_exam_review_requests" r
             join "online_exam_attempts" a2 on a2.id = r."attemptId"
             where a2."examId" = e.id and a2."studentId" = ${student.id}
             order by r.id desc limit 1) as "appeal_kind"
    from "online_exam_defs" e
    join "course_offerings" o on o.id = e."offeringId"
    join "courses" c on c.id = o."courseId"
    /* فقط تلاشی که تصحیحش کامل شده (GRADED/PUBLISHED) — نمرهٔ خودکارِ
       تلاشِ SUBMITTED نباید به‌عنوان «نمرهٔ ثبت‌شده» یا مبنای اعتراض دیده شود. */
    left join lateral (
      select a.id, a.score, a.percentage, a.status, a."submittedAt"
      from "online_exam_attempts" a
      where a."examId" = e.id and a."studentId" = ${student.id}
        and a.status in ('GRADED','PUBLISHED') and a.score is not null
      order by a.id desc limit 1
    ) ga on true
    left join lateral (
      select en3."offeringId", o3."gradesFinalizedAt", c2.title as course
      from "enrollments" en3
      join "online_exam_offerings" eo3 on eo3."offeringId" = en3."offeringId" and eo3."examId" = e.id
      join "course_offerings" o3 on o3.id = en3."offeringId"
      join "courses" c2 on c2.id = o3."courseId"
      where en3."studentId" = ${student.id}
        and en3."status" in ('REGISTERED', 'FINALIZED', 'PENDING_COUNCIL')
      order by en3.id
      limit 1
    ) so on true
    where e.status in ('PUBLISHED','RUNNING','CLOSED')
      and so."offeringId" is not null
      and (
        ${student.universityId}::int is null
        or coalesce(e."universityId", o."universityId") is null
        or coalesce(e."universityId", o."universityId") = ${student.universityId}
      )
    order by e."startAt" desc nulls last, e.id desc
    limit 100
  `);

  return (res.rows as unknown as Record<string, unknown>[]).map(r => ({
    examId: Number(r.id),
    title: String(r.title),
    description: r.description == null ? null : String(r.description),
    examType: String(r.examType),
    status: String(r.status),
    course: String(r.course),
    startAt: r.startAt ? new Date(r.startAt as string).toISOString() : null,
    endAt: r.endAt ? new Date(r.endAt as string).toISOString() : null,
    durationMinutes: Number(r.durationMinutes),
    attemptsAllowed: Number(r.attemptsAllowed),
    attemptsUsed: Number(r.attempts_used ?? 0),
    lockdownLevel: String(r.lockdownLevel ?? 'NONE'),
    webcamRequired: r.webcamRequired === true,
    activeAttemptId: r.active_attempt == null ? null : Number(r.active_attempt),
    lastAttemptId: r.last_attempt == null ? null : Number(r.last_attempt),
    lastScore: r.last_score == null ? null : Number(r.last_score),
    lastPercentage: r.last_percentage == null ? null : Number(r.last_percentage),
    gradesFinalized: r.grades_finalized === true,
    appealStatus: r.appeal_status == null ? null : String(r.appeal_status),
    appealKind: r.appeal_kind == null ? null : String(r.appeal_kind),
    gradedAttemptId: r.graded_attempt == null ? null : Number(r.graded_attempt),
    resultVisible: r.graded_attempt != null && isResultVisible(
      String(r.resultPolicy ?? ''),
      String(r.status),
      String(r.graded_status ?? ''),
      r.graded_submitted_at ? new Date(r.graded_submitted_at as string) : null,
    ),
  }));
}
