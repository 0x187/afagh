import 'server-only';

import { randomUUID, createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, courses,
  online_exam_attempt_questions, online_exam_attempts, online_exam_defs,
  online_exam_events, online_exam_pool_rules, online_exam_questions,
  question_bank_items, question_bank_options, students, users, user_notification_prefs,
} from '@/db/schema';
import { getStudentByUser } from '@/lib/auth';
import { getPublicBaseUrl } from '@/lib/settings';
import { resolveExamUniversityId, universityMismatch } from '@/lib/online-exam-access';
import { computeExamWindow, remainingMs, shuffleWithSeed } from '@/lib/online-exam-core';
import { gradeAttempt } from '@/lib/online-exam-grading';
import { asLevelResult, resolveLevel } from '@/lib/online-exam-levels';
import { buildQuestionSnapshot, pickPoolCandidates, type PoolCandidate } from '@/lib/online-exam-builder';
import {
  buildRenderMap, isResultVisible, isValidAnswerShape, resolveMatchAnswer, sanitizeQuestion,
  type RenderMap, type StudentQuestion,
} from '@/lib/online-exam-attempt';
import {
  deriveExamKeys, generateQuitPassword, hashKey, looksLikeSeb, quitPasswordHash,
} from '@/lib/online-exam-seb';
import {
  integrityScore, normalizeEventType, resolveRunPolicy, severityFor, type RunPolicy,
} from '@/lib/online-exam-integrity';
import { auditChain } from '@/lib/audit-chain';
import { notifyUserMultichannel } from '@/lib/messaging';
import { isExamAcceptingAttempts } from '@/lib/online-exam-status';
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
      order by en.id
      limit 1
    `);
    const enr = (enrRes.rows as { id: number }[])[0];
    if (!enr) return { ok: false, error: 'شما در این درس ثبت‌نام نشده‌اید.' };

    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`exam_start:${examId}:${student.id}`}))`);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(online_exam_attempts)
        .where(and(eq(online_exam_attempts.examId, examId), eq(online_exam_attempts.studentId, student.id)));
      const attemptNo = Number(count ?? 0) + 1;
      if (attemptNo > exam.attemptsAllowed) throw new Error('تعداد تلاش‌های مجاز این آزمون تمام شده است.');

      const seed = randomUUID();
      const win = computeExamWindow({
        startedAt: now,
        durationMinutes: exam.durationMinutes,
        endAt: exam.endAt,
        extraTimePercent: 0,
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
        const candidates: PoolCandidate[] = await tx.select({
          id: question_bank_items.id,
          type: question_bank_items.type,
          difficulty: question_bank_items.difficulty,
          topicTags: question_bank_items.topicTags,
          courseId: question_bank_items.courseId,
        }).from(question_bank_items).where(
          and(
            sql`${question_bank_items.status} <> 'RETIRED'`,
            examUniversityId != null
              ? sql`(${question_bank_items.universityId} = ${examUniversityId} or ${question_bank_items.universityId} is null)`
              : undefined,
          ),
        );

        for (const p of poolRules) {
          const picked = pickPoolCandidates(candidates, {
            tagFilter: p.tagFilter, typeFilter: p.typeFilter,
            difficultyMin: p.difficultyMin, difficultyMax: p.difficultyMax,
            drawCount: p.drawCount,
          }, `${seed}:pool:${p.id}`, usedBankIds);

          if (picked.length < p.drawCount) {
            throw new Error(`استخر آزمون به اندازهٔ کافی سؤال واجد شرایط ندارد (${picked.length}/${p.drawCount}).`);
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
            if (!item) continue;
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
    id: number; title: string; examType: string; durationMinutes: number; graceSeconds: number;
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
  };
  serverNow: string;
  remainingMs: number;
  graceEndsMs: number;
  questions: StudentQuestion[];
  answers: Record<number, StudentAnswer>;
  /** P1-E2: زمان آخرین ذخیرهٔ سرور برای هر سؤال — کلاینت برای حل تعارض بافر محلی استفاده میکند. */
  answerMeta: Record<number, { updatedAt: string | null }>;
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
): Promise<{ ok: true } | { ok: false; error: string }> {
  const student = await getStudentByUser(userId);
  if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

  const r = await db.update(online_exam_attempts)
    .set({ lastHeartbeatAt: new Date() })
    .where(and(
      eq(online_exam_attempts.id, attemptId),
      eq(online_exam_attempts.studentId, student.id),
      eq(online_exam_attempts.status, 'IN_PROGRESS'),
    ))
    .returning({ id: online_exam_attempts.id });

  return r.length > 0 ? { ok: true } : { ok: false, error: 'این تلاش در حال اجرا نیست.' };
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
  const answerMeta: Record<number, { updatedAt: string | null }> = {};
  for (const aq of aqs) {
    if (aq.answerJson) answers[aq.id] = aq.answerJson as StudentAnswer;
    answerMeta[aq.id] = { updatedAt: aq.answerUpdatedAt ? aq.answerUpdatedAt.toISOString() : null };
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
  | { ok: true; savedAt: string; remainingMs: number; acceptedSeq: number | null }
  | { ok: false; error: string; code?: string }
> {
  try {
    let studentId: number;
    let examId: number;
    let expiresAt: Date;
    if (prefetched && prefetched.expiresAt) {
      // مسیر سریع — checkRunAccess همین‌جا مالکیت/انقضا را با یک select گرفته است
      studentId = prefetched.studentId;
      examId = prefetched.examId;
      expiresAt = prefetched.expiresAt;
    } else {
      const [row] = await db.select({
        studentId: online_exam_attempts.studentId,
        status: online_exam_attempts.status,
        expiresAt: online_exam_attempts.expiresAt,
        examId: online_exam_attempts.examId,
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
    }
    const graceSeconds = await examGraceSeconds(examId);
    const graceEnds = expiresAt.getTime() + graceSeconds * 1000;
    if (Date.now() > graceEnds) return { ok: false, error: 'زمان پاسخ‌دهی تمام شده است.' };

    if (!isValidAnswerShape(answer)) return { ok: false, error: 'ساختار پاسخ نامعتبر است.' };
    const answerText = JSON.stringify(answer);
    if (answerText.length > 20_000) return { ok: false, error: 'پاسخ بیش از حد بزرگ است.' };

    const now = new Date();
    const actionAtTs = clientMeta?.actionAt ?? null;
    // یک رفت‌وبرگشت: CTE دو UPDATE را در یک statement پارامتری اجرا میکند —
    // سؤالِ خارج از این تلاش هرگز تغییر نمیکند (شرط attemptId در هر دو).
    // P1-E2: گارد نسخهٔ کهنه — اگر answerUpdatedAt سرور بیش از ۱۰ ثانیه (حاشیهٔ
    // شبکه/ساعت) از actionAt کلاینت جلوتر باشد، نوشتن رد میشود.
    const upd = await db.execute(sql`
      with aq_upd as (
        update "online_exam_attempt_questions"
          set "answerJson" = ${answerText}::jsonb, "answerUpdatedAt" = ${now}::timestamptz
          where "id" = ${attemptQuestionId} and "attemptId" = ${attemptId}
            and (
              ${actionAtTs}::timestamptz is null
              or "answerUpdatedAt" is null
              or "answerUpdatedAt" <= ${actionAtTs}::timestamptz + interval '10 seconds'
            )
        returning 1 as ok
      )
      update "online_exam_attempts"
        set "lastHeartbeatAt" = ${now}::timestamptz
        where "id" = ${attemptId}
          and "studentId" = ${studentId}
          and "status" = 'IN_PROGRESS'
          and exists (select 1 from aq_upd)
        returning "id"
    `);
    const updated = (upd as unknown as { rows: unknown[] }).rows?.length ?? 0;
    if (updated === 0) {
      // تشخیص «کهنه» از «پیدا نشد»: اگر سؤال با این وضعیت موجود است، یعنی گارد نسخه رد کرده
      const [probe] = await db.select({ id: online_exam_attempt_questions.id })
        .from(online_exam_attempt_questions)
        .where(and(
          eq(online_exam_attempt_questions.id, attemptQuestionId),
          eq(online_exam_attempt_questions.attemptId, attemptId),
        ))
        .limit(1);
      if (probe) {
        return { ok: false, error: 'این پاسخ قدیمی‌تر از نسخهٔ ذخیره‌شدهٔ سرور است و نادیده گرفته شد.', code: 'STALE_ANSWER' };
      }
      return { ok: false, error: 'سؤال تلاش پیدا نشد.' };
    }

    return { ok: true, savedAt: now.toISOString(), remainingMs: Math.max(0, expiresAt.getTime() - now.getTime()), acceptedSeq: clientMeta?.seq ?? null };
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

      const passed = exam.passScore == null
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
        type: reason === 'TIMEOUT' || reason === 'FORCED' || reason === 'PROCTOR' ? 'FORCE_SUBMIT' : 'SUBMIT',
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
    const base = await getPublicBaseUrl().catch(() => '');
    const pageUrl = base ? `${base}/student/online-exams` : '';
    const studentLabel = stuRow?.code ? `${stuRow.name} (${stuRow.code})` : (stuRow?.name ?? '');
    const header = [
      `آزمون «${a.examTitle}» — درس «${courseRow?.title ?? '—'}»`,
      studentLabel ? `دانشجو: ${studentLabel}` : '',
      `${how} کد تلاش: #${a.attemptId}`,
      pageUrl ? `برای مشاهدهٔ آزمون به سامانهٔ آموزشی مراجعه کنید:\n${pageUrl}` : '',
    ].filter(Boolean).join('\n');
    await notifyUserMultichannel({
      userId,
      eventCode: 'EXAM_SUBMITTED',
      text: header,
    });
    if (a.resultVisible && a.score != null && a.maxScore > 0) {
      await notifyUserMultichannel({
        userId,
        eventCode: 'EXAM_GRADE_PUBLISHED',
        text: [
          `نمرهٔ آزمون «${a.examTitle}» اعلام شد: ${a.score} از ${a.maxScore}`,
          `درس: «${courseRow?.title ?? '—'}»`,
          studentLabel ? `دانشجو: ${studentLabel}` : '',
          pageUrl ? `برای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\n${pageUrl}` : '',
        ].filter(Boolean).join('\n'),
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
  return submitCore(attemptId, reason, { userId, studentId: student.id });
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

// ─────────────────────────── رخدادها ───────────────────────────

export async function logEvents(
  userId: number,
  attemptId: number,
  events: { type: string; severity?: string; payload?: unknown }[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };
    const [attempt] = await db.select({ id: online_exam_attempts.id, deviceHash: online_exam_attempts.deviceHash })
      .from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };

    // شدت را سرور تعیین می‌کند، نه کلاینت: کلاینت می‌تواند `INFO` بفرستد برای
    // رخدادی که واقعاً HIGH است (تا امتیاز یکپارچگی را بالا نگه دارد). نوع هم
    // نرمال می‌شود تا جدول با رشتهٔ دلخواه پر نشود.
    const clean: {
      attemptId: number; type: string; severity: string; payloadJson: unknown;
    }[] = events
      .filter(e => typeof e.type === 'string')
      .slice(0, 20)
      .map(e => {
        const type = normalizeEventType(e.type);
        return { attemptId, type, severity: severityFor(type), payloadJson: (e.payload ?? null) as unknown };
      });

    // ── قید دستگاه (سند §۷ «اشتراک حساب») ──
    // هش دستگاه در payload رخداد می‌آید. اولین هش «قید» می‌شود؛ هش متفاوت
    // رخداد DEVICE_CHANGE می‌سازد (بلوکه نمی‌کنیم — مرورگر عوض‌کردن جرم نیست؛
    // تصمیم با مراقب است و رخداد مدرک می‌شود).
    let boundDevice = attempt.deviceHash;
    for (const e of events) {
      const raw = (e.payload as { deviceHash?: unknown } | null | undefined)?.deviceHash;
      if (typeof raw !== 'string') continue;
      const hash = raw.trim().toLowerCase().slice(0, 64);
      if (!/^[a-f0-9]{16,64}$/.test(hash)) continue;
      if (!boundDevice) {
        boundDevice = hash;
        await db.update(online_exam_attempts).set({ deviceHash: hash })
          .where(eq(online_exam_attempts.id, attemptId));
        continue;
      }
      if (hash !== boundDevice) {
        clean.push({
          attemptId, type: 'DEVICE_CHANGE', severity: severityFor('DEVICE_CHANGE'),
          payloadJson: { from: boundDevice.slice(0, 8), to: hash.slice(0, 8) },
        });
      }
    }

    if (clean.length) {
      await db.insert(online_exam_events).values(clean as never);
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

  const res = await db.execute(sql`
    /* 🧩 آزمون مشترک: نام درس و وضعیت نهایی‌شدن نمره باید از «ارائهٔ خود دانشجو»
       خوانده شود، نه ارائهٔ اصلی آزمون؛ وگرنه دانشجوی گروه دوم نام درس دیگری
       می‌بیند. اگر ثبت‌نامی نبود، به ارائهٔ اصلی برمی‌گردیم. */
    select e.id, e.title, e."examType", e.status, e."startAt", e."endAt", e."durationMinutes",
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
