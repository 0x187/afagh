'use server';

import { friendlyErrorMessage } from '@/lib/user-error';
import { actionFail } from '@/lib/error-engine';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, course_offerings, courses, online_exam_defs, online_exam_offerings,
  online_exam_pool_rules,
  online_exam_questions, online_exam_sections, question_bank_items, question_bank_options,
} from '@/db/schema';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ALLOWED, PRIVILEGED, examContentLockedForPrivileged, isPrivileged, loadExamForUser, offeringOfProfessor, resolveExamUniversityId } from '@/lib/online-exam-access';
import { canActOnUniversity, getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { auditChain } from '@/lib/audit-chain';
import { canTransitionExamStatus, isExamEditableStatus } from '@/lib/online-exam-status';
import { copyTargetError, remapPoolGroupId, remapSectionId } from '@/lib/online-exam-copy-core';
import { normalizeBankQuestion, type BankQuestionInput } from '@/lib/question-bank-core';
import {
  buildQuestionSnapshot, parseJalaliDateTime, pickPoolCandidates, poolEligible,
  publishReadiness, validateExamSettings, type ExamSettingsInput, type PoolCandidate,
} from '@/lib/online-exam-builder';
import type { AnswerKey, ExamType } from '@/lib/online-exam-types';

type Ok<T = Record<string, unknown>> = { ok: true } & T;
type Result<T = Record<string, unknown>> = Ok<T> | { ok: false; error: string };

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: friendlyErrorMessage(e, 'عملیات ناموفق بود.'),
});

const assertEditable = (status: string) => {
  if (!isExamEditableStatus(status)) {
    throw new Error('آزمون منتشرشده قابل ویرایش نیست؛ ابتدا انتشار را لغو کنید.');
  }
};

// ─────────────────────────── ایجاد ───────────────────────────

export async function createExamAction(input: { offeringId: number; title: string; examType: ExamType }): Promise<Result<{ id: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const title = (input.title ?? '').trim();
    if (title.length < 3) return { ok: false, error: 'عنوان آزمون باید حداقل ۳ نویسه باشد.' };

    const [offering] = await db
      .select({
        id: course_offerings.id,
        termId: course_offerings.termId,
        professorId: course_offerings.professorId,
        universityId: course_offerings.universityId,
        isActive: course_offerings.isActive,
        courseTitle: courses.title,
      })
      .from(course_offerings)
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(course_offerings.id, input.offeringId))
      .limit(1);
    if (!offering || offering.isActive !== 1) return { ok: false, error: 'ارائهٔ درس پیدا نشد یا غیرفعال است.' };

    // 🔒 مرز دانشگاه: ساخت آزمون هم باید در دانشگاهِ مجازِ کاربر باشد؛
    // وگرنه مدیرِ دانشگاه A با دانستن offeringId می‌توانست آزمون دانشگاه B بسازد.
    // NULL (دادهٔ قدیمی) استثناست تا نصب‌های تک‌دانشگاهی نشکنند.
    if (offering.universityId != null && !(await canActOnUniversity(offering.universityId).catch(() => false))) {
      return { ok: false, error: 'این ارائه به دانشگاه دیگری تعلق دارد.' };
    }

    if (!isPrivileged(user)) {
      const staff = await getStaffByUser(user.id);
      if (!staff || !(await offeringOfProfessor(staff.id, offering.id))) {
        return { ok: false, error: 'این درس مربوط به شما نیست.' };
      }
    }

    const id = await db.transaction(async (tx) => {
      const [row] = await tx.insert(online_exam_defs).values({
        universityId: offering.universityId,
        termId: offering.termId,
        offeringId: offering.id,
        title,
        examType: input.examType,
        deliveryMode: 'SCHEDULED',
        structureMode: 'LINEAR',
        gradingMode: 'AUTO',
        questionBehaviour: 'DEFERRED',
        gradingMethod: 'HIGHEST',
        durationMinutes: 60,
        graceSeconds: 60,
        attemptsAllowed: 1,
        questionsPerPage: 1,
        allowBackwardNav: 1,
        allowReviewBeforeSubmit: 1,
        lockdownLevel: 'NONE',
        resultPolicy: 'AFTER_PUBLISH',
        reviewPolicy: 'AFTER_CLOSE',
        gradeComponent: 'NONE',
        gradeSyncMode: 'REPORT_ONLY',
        status: 'DRAFT',
        createdByUserId: user.id,
      }).returning({ id: online_exam_defs.id });
      if (!row) throw new Error('ایجاد آزمون ناموفق بود.');
      await tx.insert(online_exam_offerings)
        .values({ examId: row.id, offeringId: offering.id })
        .onConflictDoNothing();
      await auditChain(tx, user.id, 'ONLINE_EXAM_CREATE', 'online_exam_defs', row.id, {
        offeringId: offering.id, title, examType: input.examType,
      });
      return row.id;
    });

    revalidatePath('/admin/online-exams');
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── تنظیمات ───────────────────────────

export async function saveExamSettingsAction(examId: number, input: ExamSettingsInput): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    assertEditable(exam.status);

    const v = validateExamSettings(input);
    if (!v.ok) return { ok: false, error: v.errors.join(' ') };

    await db.transaction(async (tx) => {
      await tx.update(online_exam_defs).set({
        title: input.title.trim(),
        examType: input.examType,
        deliveryMode: input.deliveryMode,
        structureMode: input.structureMode,
        gradingMode: input.gradingMode,
        questionBehaviour: input.questionBehaviour,
        gradingMethod: input.gradingMethod,
        startAt: v.startAt,
        endAt: v.endAt,
        durationMinutes: Math.round(input.durationMinutes),
        graceSeconds: Math.round(input.graceSeconds),
        attemptsAllowed: Math.round(input.attemptsAllowed),
        passScore: input.passScore == null ? null : String(input.passScore),
        shuffleQuestions: input.shuffleQuestions ? 1 : 0,
        shuffleOptions: input.shuffleOptions ? 1 : 0,
        questionsPerPage: Math.round(input.questionsPerPage),
        allowBackwardNav: input.allowBackwardNav ? 1 : 0,
        allowReviewBeforeSubmit: input.allowReviewBeforeSubmit ? 1 : 0,
        lockdownLevel: input.lockdownLevel,
        webcamRequired: input.webcamRequired ? 1 : 0,
        requireProctor: input.lockdownLevel === 'NONE' ? 0 : 1,
        resultPolicy: input.resultPolicy,
        reviewPolicy: input.reviewPolicy,
        reviewMatrix: input.reviewMatrix,
        gradeComponent: input.gradeComponent,
        requireEduApproval: input.requireEduApproval ? 1 : 0,
        levelCuts: v.levelCuts.length ? v.levelCuts : null,
        updatedAt: new Date(),
      }).where(eq(online_exam_defs.id, examId));
      await auditChain(tx, user.id, 'ONLINE_EXAM_SETTINGS', 'online_exam_defs', examId, {
        title: input.title.trim(), lockdownLevel: input.lockdownLevel,
      });
    });

    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── بخش‌ها ───────────────────────────

export async function saveSectionAction(examId: number, input: {
  id?: number; title: string; timeLimitMinutes?: number | null; order?: number;
}): Promise<Result<{ id: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    assertEditable(exam.status);
    const title = (input.title ?? '').trim();
    if (title.length < 1) return { ok: false, error: 'عنوان بخش خالی است.' };

    if (input.id) {
      await db.update(online_exam_sections)
        .set({ title, timeLimitMinutes: input.timeLimitMinutes ?? null })
        .where(and(eq(online_exam_sections.id, input.id), eq(online_exam_sections.examId, examId)));
      revalidatePath(`/admin/online-exams/${examId}`);
      return { ok: true, id: input.id };
    }

    const [maxRow] = await db
      .select({ max: sql<number>`coalesce(max(${online_exam_sections.order}), -1)` })
      .from(online_exam_sections)
      .where(eq(online_exam_sections.examId, examId));
    const [row] = await db.insert(online_exam_sections).values({
      examId, title, order: Number(maxRow?.max ?? -1) + 1, timeLimitMinutes: input.timeLimitMinutes ?? null,
    }).returning({ id: online_exam_sections.id });
    if (!row) throw new Error('ایجاد بخش ناموفق بود.');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteSectionAction(id: number): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const [sec] = await db.select({ examId: online_exam_sections.examId }).from(online_exam_sections).where(eq(online_exam_sections.id, id)).limit(1);
    if (!sec) return { ok: false, error: 'بخش پیدا نشد.' };
    const exam = await loadExamForUser(user, sec.examId);
    assertEditable(exam.status);
    await db.delete(online_exam_sections).where(eq(online_exam_sections.id, id));
    revalidatePath(`/admin/online-exams/${sec.examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── سؤال‌های آزمون ───────────────────────────

export async function addExamQuestionsAction(examId: number, questionIds: number[]): Promise<Result<{ added: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    assertEditable(exam.status);
    const examUniversityId = await resolveExamUniversityId(exam);
    const ids = [...new Set(questionIds.map(Number).filter(n => Number.isFinite(n) && n > 0))];
    if (ids.length === 0) return { ok: false, error: 'سؤالی انتخاب نشده است.' };

    const items = await db.select({ id: question_bank_items.id, score: question_bank_items.defaultScore })
      .from(question_bank_items)
      .where(and(
        inArray(question_bank_items.id, ids),
        ne(question_bank_items.status, 'RETIRED'),
        examUniversityId != null
          ? or(eq(question_bank_items.universityId, examUniversityId), isNull(question_bank_items.universityId))
          : undefined,
      ));
    if (items.length === 0) return { ok: false, error: 'سؤال معتبری پیدا نشد.' };

    const existing = await db.select({ questionId: online_exam_questions.questionId })
      .from(online_exam_questions)
      .where(and(eq(online_exam_questions.examId, examId), inArray(online_exam_questions.questionId, items.map(i => i.id))));
    const used = new Set(existing.map(e => e.questionId));

    const [maxRow] = await db
      .select({ max: sql<number>`coalesce(max(${online_exam_questions.order}), -1)` })
      .from(online_exam_questions)
      .where(eq(online_exam_questions.examId, examId));
    let order = Number(maxRow?.max ?? -1);

    const toAdd = items.filter(i => !used.has(i.id));
    if (toAdd.length) {
      await db.transaction(async (tx) => {
        for (const item of toAdd) {
          order++;
          await tx.insert(online_exam_questions).values({
            examId,
            questionId: item.id,
            order,
            score: String(Number(item.score ?? 1)),
          });
        }
        await auditChain(tx, user.id, 'ONLINE_EXAM_ADD_QUESTIONS', 'online_exam_defs', examId, {
          added: toAdd.length, ids: toAdd.map(i => i.id),
        });
      });
    }

    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true, added: toAdd.length };
  } catch (e) {
    return fail(e);
  }
}

/**
 * ساخت سؤالِ نو «همانجا» در سازندهٔ آزمون — بدون نیاز به رفتن به بانک سؤال.
 * استاد مجاز است (برخلاف اکشنadministrator-only بانک) و سؤال با مالکیتِ او
 * و وضعیت DRAFT در بانک ذخیره و همان لحظه به آزمون هم اضافه میشود.
 */
export async function createExamQuestionAction(examId: number, input: BankQuestionInput): Promise<Result<{ id: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    assertEditable(exam.status);
    const staff = isPrivileged(user) ? null : await getStaffByUser(user.id);
    if (!isPrivileged(user) && !staff) return { ok: false, error: 'پروندهٔ استاد پیدا نشد.' };

    const normalized = normalizeBankQuestion(input);
    if (!normalized.ok) return { ok: false, error: normalized.error };

    const [offering] = await db
      .select({ courseId: course_offerings.courseId })
      .from(course_offerings)
      .where(eq(course_offerings.id, exam.offeringId))
      .limit(1);

    const score = String(Number(input.score));
    const difficulty = input.difficulty != null && Number(input.difficulty) >= 1 && Number(input.difficulty) <= 5
      ? Math.round(Number(input.difficulty)) : null;

    // دانشگاه مؤثر (fallback به ارائه) تا سؤالِ ساخته‌شده در آزمون legacy
    // به‌اشتباه NULL/global ذخیره نشود و به سایر دانشگاه‌ها نشت نکند.
    const examUniversityId = await resolveExamUniversityId(exam);

    const id = await db.transaction(async (tx) => {
      const [item] = await tx.insert(question_bank_items).values({
        universityId: examUniversityId ?? null,
        courseId: offering?.courseId ?? null,
        ownerStaffId: staff?.id ?? null,
        type: normalized.type,
        stem: (input.stem ?? '').trim(),
        stemFormat: 'MARKDOWN',
        difficulty,
        topicTags: (input.topicTags ?? '').trim() || null,
        defaultScore: score,
        negativeScore: String(Math.max(0, Number(input.negativeScore ?? 0) || 0)),
        partialCreditMode: 'PROPORTIONAL',
        answerKeyJson: normalized.key,
        explanation: (input.explanation ?? '').trim() || null,
        status: 'DRAFT',
        createdByUserId: user.id,
      }).returning({ id: question_bank_items.id });
      if (!item) throw new Error('درج سؤال ناموفق بود.');
      if (normalized.options.length) {
        await tx.insert(question_bank_options).values(normalized.options.map((o, i) => ({
          questionId: item.id,
          order: i,
          label: o.label,
          body: o.body,
          isCorrect: o.isCorrect ? 1 : 0,
          matchKey: o.matchKey,
        })));
      }
      const [maxRow] = await tx
        .select({ max: sql<number>`coalesce(max(${online_exam_questions.order}), -1)` })
        .from(online_exam_questions)
        .where(eq(online_exam_questions.examId, examId));
      await tx.insert(online_exam_questions).values({
        examId,
        questionId: item.id,
        order: Number(maxRow?.max ?? -1) + 1,
        score,
      });
      await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_CREATE', 'question_bank_items', item.id, {
        examId, type: normalized.type, stem: (input.stem ?? '').trim().slice(0, 80),
      });
      return item.id;
    });

    revalidatePath('/admin/question-bank');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function updateExamQuestionAction(id: number, patch: {
  score?: number; sectionId?: number | null; order?: number;
}): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const [row] = await db.select({ examId: online_exam_questions.examId }).from(online_exam_questions).where(eq(online_exam_questions.id, id)).limit(1);
    if (!row) return { ok: false, error: 'سؤال آزمون پیدا نشد.' };
    const exam = await loadExamForUser(user, row.examId);
    assertEditable(exam.status);

    const set: Record<string, unknown> = {};
    if (patch.score != null) {
      if (!Number.isFinite(patch.score) || patch.score < 0) return { ok: false, error: 'بارم نامعتبر است.' };
      set.score = String(patch.score);
    }
    if (patch.sectionId !== undefined) set.sectionId = patch.sectionId;
    if (patch.order != null) set.order = Math.round(patch.order);
    if (Object.keys(set).length === 0) return { ok: true };

    await db.update(online_exam_questions).set(set).where(eq(online_exam_questions.id, id));
    revalidatePath(`/admin/online-exams/${row.examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function removeExamQuestionAction(id: number): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const [row] = await db.select({ examId: online_exam_questions.examId }).from(online_exam_questions).where(eq(online_exam_questions.id, id)).limit(1);
    if (!row) return { ok: false, error: 'سؤال آزمون پیدا نشد.' };
    const exam = await loadExamForUser(user, row.examId);
    assertEditable(exam.status);
    await db.delete(online_exam_questions).where(eq(online_exam_questions.id, id));
    revalidatePath(`/admin/online-exams/${row.examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── استخر ───────────────────────────

export async function savePoolRuleAction(examId: number, input: {
  id?: number; tagFilter?: string | null; typeFilter?: string | null;
  difficultyMin?: number | null; difficultyMax?: number | null;
  drawCount: number; scoreEach: number; drawMode?: 'FIXED' | 'PER_STUDENT';
}): Promise<Result<{ id: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    assertEditable(exam.status);
    const count = Math.round(Number(input.drawCount));
    if (!Number.isFinite(count) || count < 1 || count > 200) return { ok: false, error: 'تعداد سؤال استخر باید بین ۱ تا ۲۰۰ باشد.' };
    const score = Number(input.scoreEach);
    if (!Number.isFinite(score) || score < 0) return { ok: false, error: 'بارم هر سؤال استخر نامعتبر است.' };
    if (input.difficultyMin != null && input.difficultyMax != null && input.difficultyMin > input.difficultyMax) {
      return { ok: false, error: 'بازهٔ سختی نامعتبر است.' };
    }

    const values = {
      examId,
      tagFilter: (input.tagFilter ?? '').trim() || null,
      typeFilter: (input.typeFilter ?? '').trim() || null,
      difficultyMin: input.difficultyMin ?? null,
      difficultyMax: input.difficultyMax ?? null,
      drawCount: count,
      scoreEach: String(score),
      drawMode: input.drawMode ?? 'PER_STUDENT',
    };

    if (input.id) {
      await db.update(online_exam_pool_rules).set(values)
        .where(and(eq(online_exam_pool_rules.id, input.id), eq(online_exam_pool_rules.examId, examId)));
      revalidatePath(`/admin/online-exams/${examId}`);
      return { ok: true, id: input.id };
    }
    const [row] = await db.insert(online_exam_pool_rules).values(values).returning({ id: online_exam_pool_rules.id });
    if (!row) throw new Error('ایجاد قاعدهٔ استخر ناموفق بود.');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e);
  }
}

export async function deletePoolRuleAction(id: number): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const [row] = await db.select({ examId: online_exam_pool_rules.examId }).from(online_exam_pool_rules).where(eq(online_exam_pool_rules.id, id)).limit(1);
    if (!row) return { ok: false, error: 'قاعدهٔ استخر پیدا نشد.' };
    const exam = await loadExamForUser(user, row.examId);
    assertEditable(exam.status);
    await db.delete(online_exam_pool_rules).where(eq(online_exam_pool_rules.id, id));
    revalidatePath(`/admin/online-exams/${row.examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// ─────────────────────────── انتشار ───────────────────────────

export async function publishExamAction(examId: number): Promise<Result<{ questions: number; totalScore: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    if (!isExamEditableStatus(exam.status)) return { ok: false, error: 'این آزمون قبلاً منتشر شده است.' };
    assertEditable(exam.status);
    const examUniversityId = await resolveExamUniversityId(exam);

    const result = await db.transaction(async (tx) => {
      const pools = await tx.select().from(online_exam_pool_rules).where(eq(online_exam_pool_rules.examId, examId));

      // ۱) پاک‌کردن سؤال‌های استخریِ قبلی (انتشار مجدد پس از لغو)
      await tx.delete(online_exam_questions)
        .where(and(eq(online_exam_questions.examId, examId), sql`${online_exam_questions.poolGroupId} is not null`));

      // ۲) بررسی کفایت استخرها (همهٔ حالت‌ها) و ماده‌سازی استخرهای FIXED
      const candidates: PoolCandidate[] = await tx.select({
        id: question_bank_items.id,
        type: question_bank_items.type,
        difficulty: question_bank_items.difficulty,
        topicTags: question_bank_items.topicTags,
        courseId: question_bank_items.courseId,
      }).from(question_bank_items).where(and(
        ne(question_bank_items.status, 'RETIRED'),
        examUniversityId != null
          ? or(eq(question_bank_items.universityId, examUniversityId), isNull(question_bank_items.universityId))
          : undefined,
      ));

      const usedIds = new Set<number>(
        (await tx.select({ questionId: online_exam_questions.questionId })
          .from(online_exam_questions)
          .where(eq(online_exam_questions.examId, examId)))
          .map(r => r.questionId)
          .filter((x): x is number => x != null),
      );

      for (const p of pools) {
        const rule = {
          tagFilter: p.tagFilter, typeFilter: p.typeFilter,
          difficultyMin: p.difficultyMin, difficultyMax: p.difficultyMax,
          drawCount: p.drawCount,
        };
        const eligible = poolEligible(candidates, rule, usedIds);
        if (eligible.length < p.drawCount) {
          throw new Error(`استخر «${p.tagFilter || 'بدون برچسب'}» فقط ${eligible.length} سؤال واجد شرایط دارد؛ ${p.drawCount} لازم است.`);
        }
        if (p.drawMode !== 'FIXED') continue;

        const picked = pickPoolCandidates(candidates, rule, `exam:${examId}:pool:${p.id}`, usedIds);
        const [maxRow] = await tx.select({ max: sql<number>`coalesce(max(${online_exam_questions.order}), -1)` })
          .from(online_exam_questions).where(eq(online_exam_questions.examId, examId));
        let order = Number(maxRow?.max ?? -1);
        for (const q of picked) {
          order++;
          usedIds.add(q.id);
          await tx.insert(online_exam_questions).values({
            examId,
            questionId: q.id,
            order,
            score: String(Number(p.scoreEach)),
            poolGroupId: `pool:${p.id}`,
          });
        }
      }

      // ۳) snapshot همهٔ سؤال‌ها
      const rows = await tx.select().from(online_exam_questions).where(eq(online_exam_questions.examId, examId));
      const qIds = rows.map(r => r.questionId).filter((x): x is number => x != null);
      const items = qIds.length
        ? await tx.select().from(question_bank_items).where(inArray(question_bank_items.id, qIds))
        : [];
      const opts = qIds.length
        ? await tx.select().from(question_bank_options).where(inArray(question_bank_options.questionId, qIds)).orderBy(asc(question_bank_options.order))
        : [];
      const itemById = new Map(items.map(i => [i.id, i]));
      const optsByQ = new Map<number, typeof opts>();
      for (const o of opts) {
        const list = optsByQ.get(o.questionId) ?? [];
        list.push(o);
        optsByQ.set(o.questionId, list);
      }

      let totalScore = 0;
      for (const r of rows) {
        const item = r.questionId != null ? itemById.get(r.questionId) : null;
        if (!item) throw new Error('یکی از سؤال‌های آزمون در بانک پیدا نشد.');
        const snapshot = buildQuestionSnapshot(item, optsByQ.get(item.id) ?? []);
        await tx.update(online_exam_questions)
          .set({ snapshotJson: snapshot })
          .where(eq(online_exam_questions.id, r.id));
        totalScore += Number(r.score ?? 0);
        await tx.update(question_bank_items)
          .set({ usageCount: sql`${question_bank_items.usageCount} + 1`, lastUsedAt: new Date() })
          .where(eq(question_bank_items.id, item.id));
      }

      // ۴) آمادگی نهایی
      const errors = publishReadiness({
        questionsCount: rows.length,
        totalScore,
        pools: [],
        startAt: exam.startAt,
        endAt: exam.endAt,
        durationMinutes: exam.durationMinutes,
      });
      if (errors.length) throw new Error(errors.join(' '));

      const needsApproval = exam.requireEduApproval === 1 && !isPrivileged(user);
      await tx.update(online_exam_defs).set({
        status: needsApproval ? 'PENDING_APPROVAL' : 'PUBLISHED',
        publishedAt: needsApproval ? null : new Date(),
        publishedByUserId: needsApproval ? null : user.id,
        updatedAt: new Date(),
      }).where(eq(online_exam_defs.id, examId));

      await auditChain(tx, user.id, 'ONLINE_EXAM_PUBLISH', 'online_exam_defs', examId, {
        questions: rows.length, totalScore, status: needsApproval ? 'PENDING_APPROVAL' : 'PUBLISHED',
      });

      return { questions: rows.length, totalScore };
    });

    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true, ...result };
  } catch (e) {
    return fail(e);
  }
}

export async function unpublishExamAction(examId: number): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    if (exam.status === 'RUNNING') return { ok: false, error: 'آزمون در حال اجراست؛ ابتدا آن را ببندید.' };
    // UNPUBLISH = گذار PUBLISHED/PENDING_APPROVAL → DRAFT (ماشین حالت)
    if (!canTransitionExamStatus(exam.status, 'DRAFT')) {
      return { ok: false, error: 'این آزمون منتشر نشده است.' };
    }
    await db.transaction(async (tx) => {
      await tx.update(online_exam_defs).set({
        status: 'DRAFT', publishedAt: null, publishedByUserId: null, updatedAt: new Date(),
      }).where(eq(online_exam_defs.id, examId));
      await auditChain(tx, user.id, 'ONLINE_EXAM_UNPUBLISH', 'online_exam_defs', examId, {});
    });
    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function approveExamAction(examId: number): Promise<Result> {
  try {
    const user = await requireRole(PRIVILEGED);
    const exam = await loadExamForUser(user, examId);
    // فقط PENDING_APPROVAL → PUBLISHED؛ DRAFT → PUBLISHED مسیر «انتشار مستقیم» است.
    if (exam.status !== 'PENDING_APPROVAL' || !canTransitionExamStatus(exam.status, 'PUBLISHED')) {
      return { ok: false, error: 'این آزمون در انتظار تأیید نیست.' };
    }
    await db.transaction(async (tx) => {
      await tx.update(online_exam_defs).set({
        status: 'PUBLISHED', publishedAt: new Date(), publishedByUserId: user.id, updatedAt: new Date(),
      }).where(eq(online_exam_defs.id, examId));
      await auditChain(tx, user.id, 'ONLINE_EXAM_APPROVE', 'online_exam_defs', examId, {});
    });
    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function closeExamAction(examId: number): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    if (!canTransitionExamStatus(exam.status, 'CLOSED')) {
      return { ok: false, error: 'فقط آزمون منتشرشده بسته می‌شود.' };
    }
    await db.transaction(async (tx) => {
      await tx.update(online_exam_defs).set({ status: 'CLOSED', closedAt: new Date(), updatedAt: new Date() })
        .where(eq(online_exam_defs.id, examId));
      await auditChain(tx, user.id, 'ONLINE_EXAM_CLOSE', 'online_exam_defs', examId, {});
    });
    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${examId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** فهرست ارائه‌های قابل انتخاب (برای فرم ایجاد) — در صفحه استفاده می‌شود. */
export async function listOfferingsForExam(): Promise<{
  ok: true;
  offerings: { id: number; title: string; term: string; groupNumber: number; mergeKey: string | null }[];
} | { ok: false; error: string }> {
  try {
    const user = await requireRole(ALLOWED);
    const staff = isPrivileged(user) ? null : await getStaffByUser(user.id);
    /* فاز ۶: اگر پروندهٔ استاد پیدا نشود، قبلاً شرطِ مالکیتِ حذف می‌شد و
       استاد «همهٔ درس‌ها» را می‌دید. حالا صریحاً خطا می‌دهیم تا هرگز فهرستِ
       بی‌فیلتر دیده نشود. */
    if (!isPrivileged(user) && !staff) {
      return { ok: false, error: 'پروندهٔ استاد پیدا نشد؛ لطفاً با کارشناس آموزش تماس بگیرید.' };
    }
    const uni = await getCurrentUniversity().catch(() => null);
    const rows = await db.execute(sql`
      select o.id, c.title, c.code, o."groupNumber", t.title as term,
             o."sharedScheduleGroupKey" as "mergeKey"
      from "course_offerings" o
      join "courses" c on c.id = o."courseId"
      join "academic_terms" t on t.id = o."termId"
      where o."isActive" = 1 and t."isCurrent" = 1
        ${isRealUniversityId(uni?.id)
          ? sql`and (o."universityId" = ${uni.id} or o."universityId" is null)`
          : sql`and 1 = 0`}
        ${staff ? sql`and (o."professorId" = ${staff.id} or exists (
          select 1 from "offering_professors" op where op."offeringId" = o.id and op."staffId" = ${staff.id}
        ))` : sql``}
      order by c.title, o."groupNumber"
      limit 500
    `);
    const offerings = (rows.rows as { id: number; title: string; code: string; groupNumber: number; term: string; mergeKey: string | null }[])
      .map(r => ({ id: Number(r.id), title: r.title, term: r.term, groupNumber: Number(r.groupNumber), mergeKey: r.mergeKey ?? null }));
    return { ok: true, offerings };
  } catch (e) {
    return actionFail(e, { message: 'خطا در فهرست ارائه‌ها.' });
  }
}


/** اکشن فرم ایجاد آزمون — برای صفحهٔ فهرست (بدون کلاینت جداگانه). */
export async function createExamFormAction(formData: FormData): Promise<void> {
  const offeringId = Number(formData.get('offeringId') ?? 0);
  const title = String(formData.get('title') ?? '').trim();
  const examType = String(formData.get('examType') ?? 'QUIZ') as ExamType;
  const r = await createExamAction({ offeringId, title, examType });
  if (!r.ok) redirect(`/admin/online-exams?error=${encodeURIComponent(r.error)}`);
  redirect(`/admin/online-exams/${r.id}`);
}

// ─────────────────────── کپی آزمون به گروه/درس دیگر ───────────────────────

/**
 * فهرست ارائه‌های «مقصد مجاز» برای افزودن به آزمون مشترک — همان ترم، فعال،
 * غیر از ارائه‌های متصل‌شده؛ برای استاد فقط ارائه‌های خودش. درس‌های ادغامی و
 * گروه‌های دیگرِ همان درس طبیعتاً در همین فهرست می‌آیند.
 */
export async function listLinkTargetOfferings(examId: number): Promise<{
  ok: true;
  offerings: { id: number; title: string; groupNumber: number; mergeKey: string | null }[];
} | { ok: false; error: string }> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, examId);
    const sourceUniversityId = await resolveExamUniversityId(exam);
    const staff = isPrivileged(user) ? null : await getStaffByUser(user.id);
    // استادِ بدون پرونده: به‌جای «نشان دادن همه»، فهرست خالی برگردانید
    if (!isPrivileged(user) && !staff) return { ok: true, offerings: [] };

    const rows = await db.execute(sql`
      select o.id, c.title, o."groupNumber", o."sharedScheduleGroupKey" as "mergeKey"
      from "course_offerings" o
      join "courses" c on c.id = o."courseId"
      where o."isActive" = 1 and o."termId" = ${exam.termId} and o.id <> ${exam.offeringId}
        and not exists (
          select 1 from "online_exam_offerings" eo
          where eo."examId" = ${examId} and eo."offeringId" = o.id
        )
        ${sourceUniversityId != null
          ? sql`and o."universityId" = ${sourceUniversityId}`
          : sql`and o."universityId" is null`}
        ${staff ? sql`and (o."professorId" = ${staff.id} or exists (
          select 1 from "offering_professors" op where op."offeringId" = o.id and op."staffId" = ${staff.id}
        ))` : sql``}
      order by
        -- اول گروه‌های «هم‌جلسه» (ادغامی): همان کلید زمان‌بندی مشترک با ارائهٔ اصلی
        (o."sharedScheduleGroupKey" is not null
         and o."sharedScheduleGroupKey" not like 'SOLO-%'
         and o."sharedScheduleGroupKey" = (
           select o2."sharedScheduleGroupKey" from "course_offerings" o2
           where o2.id = ${exam.offeringId}
         )) desc,
        -- سپس همان درسِ ارائهٔ اصلی
        (o."courseId" = (
          select o2."courseId" from "course_offerings" o2
          where o2.id = ${exam.offeringId}
        )) desc,
        c.title, o."groupNumber"
      limit 500
    `);
    const offerings = (rows.rows as { id: number; title: string; groupNumber: number; mergeKey: string | null }[])
      .map(r => ({ id: Number(r.id), title: String(r.title), groupNumber: Number(r.groupNumber), mergeKey: r.mergeKey ?? null }));
    return { ok: true, offerings };
  } catch (e) {
    return actionFail(e, { message: 'خطا در فهرست گروه‌های قابل اتصال.' });
  }
}

/**
 * کپی کامل آزمون به ارائهٔ دیگرِ همان ترم — تنظیمات + بخش‌ها + سؤال‌ها با
 * همان بارم‌بندی + قواعد استخر. مقصد همیشه DRAFT ساخته می‌شود تا استاد قبل
 * از انتشار بازبینی کند؛ snapshot سؤال‌ها هم در انتشارِ مقصد از نو ساخته
 * می‌شود (همان مسیرِ سازندهٔ اصلی) تا منعکس‌کنندهٔ بانکِ روز باشد.
 */
export async function copyExamAction(input: { sourceExamId: number; targetOfferingId: number; title?: string }): Promise<Result<{ id: number }>> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, input.sourceExamId);
    // 🔒 مسیر غیرمستقیم دیدن سؤالها بسته است: مدیر/کارشناس نمیتواند آزمونِ
    // جاری را تا پایان امتحان کپی کند و از پیش‌نویسِ کپی متن سؤالها را بخواند.
    if (isPrivileged(user) && examContentLockedForPrivileged(exam)) {
      return { ok: false, error: '🔒 تا پایان امتحان، کپی آزمون برای مدیر/کارشناس مجاز نیست (سیاست امنیتی محتوای سؤالها).' };
    }
    // دانشگاهِ مؤثر مبدأ (با fallback به ارائه) — هم برای اعتبارسنجی مقصد و
    // هم برای ستونِ universityId آزمون تازه؛ وگرنه کپیِ آزمونِ قدیمی بدون
    // دانشگاه، به آزمونِ بدون دانشگاه در دانشگاهِ دیگر تبدیل می‌شد.
    const sourceUniversityId = await resolveExamUniversityId(exam);

    const [target] = await db
      .select({
        id: course_offerings.id,
        termId: course_offerings.termId,
        universityId: course_offerings.universityId,
        isActive: course_offerings.isActive,
      })
      .from(course_offerings)
      .where(eq(course_offerings.id, input.targetOfferingId))
      .limit(1);
    if (!target) return { ok: false, error: 'ارائهٔ مقصد پیدا نشد.' };

    if (!isPrivileged(user)) {
      const staff = await getStaffByUser(user.id);
      if (!staff || !(await offeringOfProfessor(staff.id, target.id))) {
        return { ok: false, error: 'ارائهٔ مقصد مربوط به شما نیست.' };
      }
    }

    const err = copyTargetError(
      { examId: exam.id, offeringId: exam.offeringId, termId: exam.termId, universityId: sourceUniversityId },
      { offeringId: target.id, termId: target.termId, universityId: target.universityId ?? null, isActive: target.isActive },
    );
    if (err) return { ok: false, error: err };

    const title = (input.title ?? exam.title).trim() || exam.title;
    if (title.length < 3) return { ok: false, error: 'عنوان آزمون باید حداقل ۳ نویسه باشد.' };

    const newId = await db.transaction(async (tx) => {
      const [row] = await tx.insert(online_exam_defs).values({
        universityId: sourceUniversityId,
        termId: target.termId,
        offeringId: target.id,
        title,
        description: exam.description,
        examType: exam.examType,
        deliveryMode: exam.deliveryMode,
        structureMode: exam.structureMode,
        gradingMode: exam.gradingMode,
        questionBehaviour: exam.questionBehaviour,
        gradingMethod: exam.gradingMethod,
        startAt: exam.startAt,
        endAt: exam.endAt,
        durationMinutes: exam.durationMinutes,
        graceSeconds: exam.graceSeconds,
        attemptsAllowed: exam.attemptsAllowed,
        passScore: exam.passScore,
        decimalPlaces: exam.decimalPlaces,
        shuffleQuestions: exam.shuffleQuestions,
        shuffleOptions: exam.shuffleOptions,
        questionsPerPage: exam.questionsPerPage,
        allowBackwardNav: exam.allowBackwardNav,
        allowReviewBeforeSubmit: exam.allowReviewBeforeSubmit,
        accessCodeHash: exam.accessCodeHash,
        ipAllowlist: exam.ipAllowlist,
        requireProctor: exam.requireProctor,
        lockdownLevel: exam.lockdownLevel,
        // ⚠ هش‌های SEB و وضعیتِ انتشار کپی نمی‌شوند — مالِ همان آزمون‌اند و
        //   در مسیر انتشار/شروعِ مقصد از نو ساخته می‌شوند.
        webcamRequired: exam.webcamRequired,
        webcamIntervalSeconds: exam.webcamIntervalSeconds,
        resultPolicy: exam.resultPolicy,
        reviewPolicy: exam.reviewPolicy,
        reviewMatrix: exam.reviewMatrix,
        gradeComponent: exam.gradeComponent,
        gradeSyncMode: exam.gradeSyncMode,
        requireEduApproval: exam.requireEduApproval,
        levelCuts: exam.levelCuts,
        settingsJson: exam.settingsJson,
        status: 'DRAFT',
        createdByUserId: user.id,
      }).returning({ id: online_exam_defs.id });
      if (!row) throw new Error('کپی آزمون ناموفق بود.');
      // آزمون کپی‌شده هم باید به ارائهٔ مقصد متصل باشد (آزمون مشترک/کپی).
      await tx.insert(online_exam_offerings)
        .values({ examId: row.id, offeringId: target.id })
        .onConflictDoNothing();

      // بخش‌ها با نگاشتِ id
      const srcSections = await tx.select().from(online_exam_sections).where(eq(online_exam_sections.examId, exam.id));
      const sectionMap = new Map<number, number>();
      for (const s of srcSections) {
        const [ns] = await tx.insert(online_exam_sections).values({
          examId: row.id, title: s.title, order: s.order,
          timeLimitMinutes: s.timeLimitMinutes, instructions: s.instructions,
          shuffleQuestions: s.shuffleQuestions, questionsPerPage: s.questionsPerPage,
        }).returning({ id: online_exam_sections.id });
        if (ns) sectionMap.set(s.id, ns.id);
      }

      // قواعد استخر با نگاشتِ id — برای بازنویسی poolGroupId سؤال‌ها
      const srcPools = await tx.select().from(online_exam_pool_rules).where(eq(online_exam_pool_rules.examId, exam.id));
      const poolMap = new Map<number, number>();
      for (const p of srcPools) {
        const [np] = await tx.insert(online_exam_pool_rules).values({
          examId: row.id,
          sectionId: remapSectionId(p.sectionId, sectionMap),
          tagFilter: p.tagFilter, typeFilter: p.typeFilter,
          difficultyMin: p.difficultyMin, difficultyMax: p.difficultyMax,
          drawCount: p.drawCount, scoreEach: p.scoreEach, drawMode: p.drawMode,
        }).returning({ id: online_exam_pool_rules.id });
        if (np) poolMap.set(p.id, np.id);
      }

      // سؤال‌ها با همان ترتیب و بارم (snapshot در انتشار مقصد از نو ساخته می‌شود)
      const srcQuestions = await tx.select().from(online_exam_questions).where(eq(online_exam_questions.examId, exam.id));
      for (const q of srcQuestions) {
        await tx.insert(online_exam_questions).values({
          examId: row.id,
          sectionId: remapSectionId(q.sectionId, sectionMap),
          questionId: q.questionId,
          order: q.order,
          score: q.score,
          isMandatory: q.isMandatory,
          poolGroupId: remapPoolGroupId(q.poolGroupId, poolMap),
        });
      }

      await auditChain(tx, user.id, 'ONLINE_EXAM_COPY', 'online_exam_defs', row.id, {
        sourceExamId: exam.id, targetOfferingId: target.id,
        questions: srcQuestions.length, pools: srcPools.length,
      });
      return row.id;
    });

    revalidatePath('/admin/online-exams');
    return { ok: true, id: newId };
  } catch (e) {
    return fail(e);
  }
}

/** اکشن فرم کپی — در صفحهٔ سازندهٔ آزمون. */
export async function copyExamFormAction(formData: FormData): Promise<void> {
  const examId = Number(formData.get('examId') ?? 0);
  const targetOfferingId = Number(formData.get('targetOfferingId') ?? 0);
  const title = String(formData.get('title') ?? '').trim();
  const back = `/admin/online-exams/${examId}`;
  if (!Number.isFinite(examId) || examId <= 0) redirect('/admin/online-exams?error=' + encodeURIComponent('شناسهٔ آزمون نامعتبر است.'));
  const r = await copyExamAction({ sourceExamId: examId, targetOfferingId, title: title || undefined });
  if (!r.ok) redirect(`${back}?error=${encodeURIComponent(r.error)}`);
  redirect(`/admin/online-exams/${r.id}`);
}

// ─────────────────── آزمون مشترک: اتصال/قطع ارائه ───────────────────

/**
 * افزودن یک ارائه (گروه/درس ادغامی) به همین آزمون — بدون ساخت آزمون جدید.
 *
 * چرا: در دروس ادغامی/هم‌جلسه یک آزمون باید همهٔ گروه‌ها را پوشش دهد. با این
 * اتصال، سؤال/بارم/زمان یکی می‌ماند و هر دانشجو از ارائهٔ خودش شرکت می‌کند
 * (enrollmentId روی تلاش). فقط پیش از انتشار/اجرا مجاز است تا وسط آزمون
 * ترکیب شرکت‌کنندگان عوض نشود.
 */
export async function linkOfferingToExamAction(input: { examId: number; offeringId: number }): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, input.examId);
    assertEditable(exam.status);

    const [already] = await db
      .select({ examId: online_exam_offerings.examId })
      .from(online_exam_offerings)
      .where(and(
        eq(online_exam_offerings.examId, exam.id),
        eq(online_exam_offerings.offeringId, input.offeringId),
      ))
      .limit(1);
    if (already) return { ok: false, error: 'این گروه از قبل به آزمون متصل است.' };

    const [target] = await db
      .select({
        id: course_offerings.id,
        termId: course_offerings.termId,
        universityId: course_offerings.universityId,
        isActive: course_offerings.isActive,
      })
      .from(course_offerings)
      .where(eq(course_offerings.id, input.offeringId))
      .limit(1);
    if (!target) return { ok: false, error: 'ارائهٔ مقصد پیدا نشد.' };

    if (!isPrivileged(user)) {
      const staff = await getStaffByUser(user.id);
      if (!staff || !(await offeringOfProfessor(staff.id, target.id))) {
        return { ok: false, error: 'این درس مربوط به شما نیست.' };
      }
    }

    const sourceUniversityId = await resolveExamUniversityId(exam);
    const err = copyTargetError(
      { examId: exam.id, offeringId: exam.offeringId, termId: exam.termId, universityId: sourceUniversityId },
      { offeringId: target.id, termId: target.termId, universityId: target.universityId ?? null, isActive: target.isActive },
    );
    if (err) return { ok: false, error: err };

    await db.transaction(async (tx) => {
      await tx.insert(online_exam_offerings)
        .values({ examId: exam.id, offeringId: target.id })
        .onConflictDoNothing();
      await auditChain(tx, user.id, 'ONLINE_EXAM_LINK_OFFERING', 'online_exam_defs', exam.id, {
        offeringId: target.id,
      });
    });

    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${exam.id}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** قطع اتصال یک ارائه از آزمون مشترک — ارائهٔ اصلی قابل حذف نیست. */
export async function unlinkOfferingFromExamAction(input: { examId: number; offeringId: number }): Promise<Result> {
  try {
    const user = await requireRole(ALLOWED);
    const exam = await loadExamForUser(user, input.examId);
    assertEditable(exam.status);
    if (input.offeringId === exam.offeringId) {
      return { ok: false, error: 'ارائهٔ اصلی آزمون قابل حذف نیست.' };
    }

    if (!isPrivileged(user)) {
      const staff = await getStaffByUser(user.id);
      if (!staff || !(await offeringOfProfessor(staff.id, input.offeringId))) {
        return { ok: false, error: 'این درس مربوط به شما نیست.' };
      }
    }

    await db.transaction(async (tx) => {
      await tx.delete(online_exam_offerings)
        .where(and(
          eq(online_exam_offerings.examId, exam.id),
          eq(online_exam_offerings.offeringId, input.offeringId),
        ));
      await auditChain(tx, user.id, 'ONLINE_EXAM_UNLINK_OFFERING', 'online_exam_defs', exam.id, {
        offeringId: input.offeringId,
      });
    });

    revalidatePath('/admin/online-exams');
    revalidatePath(`/admin/online-exams/${exam.id}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function linkOfferingFormAction(formData: FormData): Promise<void> {
  const examId = Number(formData.get('examId') ?? 0);
  const offeringId = Number(formData.get('offeringId') ?? 0);
  const back = `/admin/online-exams/${examId}`;
  if (!Number.isFinite(examId) || examId <= 0) {
    redirect('/admin/online-exams?error=' + encodeURIComponent('شناسهٔ آزمون نامعتبر است.'));
  }
  const r = await linkOfferingToExamAction({ examId, offeringId });
  if (!r.ok) redirect(`${back}?error=${encodeURIComponent(r.error)}`);
  redirect(`${back}?msg=${encodeURIComponent('گروه به آزمون مشترک اضافه شد.')}`);
}

export async function unlinkOfferingFormAction(formData: FormData): Promise<void> {
  const examId = Number(formData.get('examId') ?? 0);
  const offeringId = Number(formData.get('offeringId') ?? 0);
  const back = `/admin/online-exams/${examId}`;
  if (!Number.isFinite(examId) || examId <= 0) {
    redirect('/admin/online-exams?error=' + encodeURIComponent('شناسهٔ آزمون نامعتبر است.'));
  }
  const r = await unlinkOfferingFromExamAction({ examId, offeringId });
  if (!r.ok) redirect(`${back}?error=${encodeURIComponent(r.error)}`);
  redirect(`${back}?msg=${encodeURIComponent('گروه از آزمون مشترک خارج شد.')}`);
}
