'use server';

import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, enrollments, students } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { getEvaluationWindow } from '@/lib/evaluation-window';
import { persistStructuredEvaluation } from '@/lib/evaluation-response-server';
import { isEvaluationPayloadObject } from '@/lib/evaluation-response-core';

const log = createLogger({ mod: 'exam-card' });

export type EvaluationPayload = {
  profMastery: number;
  profTeachingSkill: number;
  profDiscipline: number;
  profRespect: number;
  roomProjector: number;
  roomAirCondition: number;
  roomLighting: number;
  roomCleanliness: number;
  comment?: string;
};

/**
 * ثبت ارزشیابی دانشجو از درس/استاد/امکانات کلاس.
 *
 * پاسخ‌ها در ستون‌های ساختاریافتهٔ `evaluation_responses`
 * (`periodId/questionId/selectedOptionId/universityId`) ثبت می‌شوند تا گزارش‌های
 * BI و پنل استاد واقعاً داده ببینند، و `enrollments.hasEvaluated` در همان
 * تراکنش به‌صورت اتمیک (فقط یک بار) به‌روز می‌شود.
 */
export async function submitCourseEvaluationAction(
  enrollmentId: number,
  payload: EvaluationPayload,
): Promise<{ ok: true; responseId: number } | { ok: false; error: string }> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: 'نشست شما منقضی شده است؛ دوباره وارد شوید.' };
  if (!isEvaluationPayloadObject(payload)) {
    return { ok: false, error: 'داده‌های ارزشیابی نامعتبر است.' };
  }

  const [stu] = await db.select({ id: students.id }).from(students).where(eq(students.userId, user.id)).limit(1);
  if (!stu) return { ok: false, error: 'رکورد دانشجویی یافت نشد.' };

  const [en] = await db
    .select({ id: enrollments.id, offeringId: enrollments.offeringId, hasEvaluated: enrollments.hasEvaluated })
    .from(enrollments)
    .where(and(eq(enrollments.id, enrollmentId), eq(enrollments.studentId, stu.id)))
    .limit(1);
  if (!en) return { ok: false, error: 'این درس در فهرست ثبت‌نام شما نیست.' };
  if (en.hasEvaluated) return { ok: false, error: 'برای این درس پیش‌تر ارزشیابی ثبت کرده‌اید.' };

  const [off] = await db
    .select({ id: course_offerings.id, termId: course_offerings.termId, universityId: course_offerings.universityId })
    .from(course_offerings)
    .where(eq(course_offerings.id, en.offeringId))
    .limit(1);
  if (!off) return { ok: false, error: 'ارائهٔ درس یافت نشد.' };

  // 🔒 پنجرهٔ ارزشیابی (دستور کاربر: ارزشیابی فقط در بازهٔ تعیین‌شده توسط مدیریت و
  // پیش از امتحانات فعال است). بدون دورهٔ فعال یا خارج از بازه → ثبت رد می‌شود.
  const window = await getEvaluationWindow(off.universityId ?? null, off.termId ?? null);
  if (!window.open) {
    log.info('course_evaluation_window_closed', { enrollmentId: en.id, offeringId: en.offeringId, reason: window.reason });
    return { ok: false, error: window.message };
  }
  if (!window.periodId) {
    log.info('course_evaluation_period_missing', { enrollmentId: en.id, offeringId: en.offeringId });
    return { ok: false, error: 'دورهٔ ارزشیابی فعال مشخص نیست.' };
  }

  const saved = await persistStructuredEvaluation({
    enrollmentId: en.id,
    offeringId: off.id,
    universityId: off.universityId ?? null,
    periodId: window.periodId,
    payload: { ...payload },
  });

  if (!saved.ok) {
    return { ok: false, error: 'برای این درس پیش‌تر ارزشیابی ثبت کرده‌اید.' };
  }

  log.info('course_evaluation_saved', {
    enrollmentId: en.id,
    offeringId: off.id,
    periodId: window.periodId,
    responseId: saved.responseId,
  });
  return { ok: true, responseId: saved.responseId };
}
