'use server';

import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/db';
import {
  academic_terms,
  departments,
  evaluation_forms,
  evaluation_periods,
  evaluation_questions,
  evaluation_responses,
  form_assignments,
  question_options,
} from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import {
  canPublishForm,
  computeFormStatus,
  isEvaluationTargetType,
  isQuestionType,
  normalizeQuestion,
  validateAssignment,
  validateForm,
  validateQuestion,
  type QuestionInput,
} from '@/lib/evaluation-bank-core';

const s = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
// همان الگوی group-manager: خالی = 0 (نه null) تا narrowing امن بماند.
const n = (fd: FormData, k: string) => Number(String(fd.get(k) ?? '').trim() || 0);
const back = (key: 'msg' | 'err', text: string, tab?: string): never => {
  const params = new URLSearchParams();
  params.set(key, text);
  if (tab) params.set('tab', tab);
  redirect('/admin/evaluations?' + params.toString());
};

/**
 * مقدار `datetime-local` مرورگر (تقویم شمسی) را به زمان محلی تفسیر می‌کند.
 */
const parseTehran = (v: string): Date | null => {
  const base = v.slice(0, 16); // YYYY-MM-DDTHH:mm
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(base)) return null;
  const d = new Date(`${base}:00+03:30`);
  return isNaN(d.getTime()) ? null : d;
};

/** ساخت دورهٔ ارزیابی — ارزیابی فقط داخل بازهٔ این دوره فعال می‌شود. */
export async function createEvaluationPeriodAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const title = s(fd, 'title');
  const termId = n(fd, 'termId');
  const start = parseTehran(s(fd, 'start'));
  const end = parseTehran(s(fd, 'end'));

  if (!title) { back('err', 'عنوان دوره الزامی است.'); return; }
  if (!termId) { back('err', 'ترم دوره را انتخاب کنید.'); return; }
  if (!start || !end) { back('err', 'بازهٔ تاریخ را کامل و درست وارد کنید.'); return; }
  if (end <= start) { back('err', 'زمان پایان باید بعد از زمان شروع باشد.'); return; }

  const uni = await getCurrentUniversity();
  const [term] = await db.select({ id: academic_terms.id, title: academic_terms.title }).from(academic_terms).where(eq(academic_terms.id, termId)).limit(1);
  if (!term) back('err', 'ترم انتخاب‌شده یافت نشد.');

  await db.insert(evaluation_periods).values({
    termId,
    title,
    startDate: start,
    endDate: end,
    isActive: fd.get('isActive') === 'on' ? 1 : 0,
    universityId: uni.id,
  });
  revalidatePath('/admin/evaluations');
  revalidatePath('/student/exam-card');
  back('msg', 'دورهٔ ارزشیابی ساخته شد. ارزیابی دانشجو فقط در این بازه فعال است.');
}

/** فعال/غیرفعال کردن دوره — برای بستن موقت پنجره بدون حذف سابقه. */
export async function toggleEvaluationPeriodAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const id = n(fd, 'id');
  if (!id) back('err', 'دوره معتبر نیست.');
  const [row] = await db.select({ isActive: evaluation_periods.isActive }).from(evaluation_periods).where(eq(evaluation_periods.id, id)).limit(1);
  if (!row) back('err', 'دوره یافت نشد.');
  await db.update(evaluation_periods).set({ isActive: row.isActive === 1 ? 0 : 1 }).where(eq(evaluation_periods.id, id));
  revalidatePath('/admin/evaluations');
  revalidatePath('/student/exam-card');
  back('msg', row.isActive === 1 ? 'دوره غیرفعال شد — ارزشیابی بسته است.' : 'دوره فعال شد — ارزشیابی در بازهٔ تعیین‌شده باز است.');
}

/** حذف دوره (با هشدار سمت کلاینت). */
export async function deleteEvaluationPeriodAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const id = n(fd, 'id');
  if (!id) back('err', 'دوره معتبر نیست.');
  await db.delete(evaluation_periods).where(eq(evaluation_periods.id, id));
  revalidatePath('/admin/evaluations');
  revalidatePath('/student/exam-card');
  back('msg', 'دوره حذف شد.');
}

/** فهرست دوره‌های ارزشیابی — دانشگاه فعال + رکوردهای سراسری (universityId=null). */
export async function listEvaluationPeriods() {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const rows = await db
    .select({
      id: evaluation_periods.id,
      title: evaluation_periods.title,
      termId: evaluation_periods.termId,
      termTitle: academic_terms.title,
      startDate: evaluation_periods.startDate,
      endDate: evaluation_periods.endDate,
      isActive: evaluation_periods.isActive,
      universityId: evaluation_periods.universityId,
    })
    .from(evaluation_periods)
    .leftJoin(academic_terms, eq(academic_terms.id, evaluation_periods.termId))
    .where(or(eq(evaluation_periods.universityId, uni.id), isNull(evaluation_periods.universityId)))
    .orderBy(evaluation_periods.id);
  return { universityId: uni.id, universityTitle: uni.title, rows };
}

// ---------------------------------------------------------------------------
// بانک سؤال و تخصیص فرم (G7-الف)
// ---------------------------------------------------------------------------

function parseOptions(raw: string): { label: string; scoreValue: number }[] {
  // هر خط: «برچسب|امتیاز» یا «برچسب=امتیاز» یا «برچسب:امتیاز»
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const sep = line.includes('|') ? '|' : line.includes('=') ? '=' : line.includes(':') ? ':' : null;
      if (!sep) return { label: line, scoreValue: Number.NaN };
      const idx = line.lastIndexOf(sep);
      const label = line.slice(0, idx).trim();
      const scoreValue = Number(line.slice(idx + 1).trim());
      return { label, scoreValue };
    });
}

export async function createEvaluationFormAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const title = s(fd, 'title');
  const targetType = s(fd, 'targetType');

  const validation = validateForm({
    title,
    targetType,
    questions: [{ questionText: 'سؤال اولیه', questionType: 'SCALE', weight: 1, options: [{ label: 'کم', scoreValue: 1 }, { label: 'زیاد', scoreValue: 5 }] }],
  });
  // فقط اعتبار عنوان/هدف را از نتیجه می‌گیریم؛ سؤال واقعی بعداً اضافه می‌شود.
  const titleOrTargetError = validation.errors.find((e) => e.includes('عنوان فرم') || e.includes('هدف فرم'));
  if (titleOrTargetError) back('err', titleOrTargetError, 'bank');
  if (!isEvaluationTargetType(targetType)) back('err', 'هدف فرم نامعتبر است.', 'bank');

  await db.insert(evaluation_forms).values({
    title,
    targetType,
    universityId: uni.id,
  });
  revalidatePath('/admin/evaluations');
  back('msg', 'فرم ارزشیابی ساخته شد. حالا می‌توانید سؤال اضافه کنید.', 'bank');
}

export async function addEvaluationQuestionAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const formId = n(fd, 'formId');
  const questionText = s(fd, 'questionText');
  const questionType = s(fd, 'questionType');
  const weight = Number(s(fd, 'weight') || '1');
  const orderIndexRaw = s(fd, 'orderIndex');
  const orderIndex = orderIndexRaw ? Number(orderIndexRaw) : null;
  const optionsRaw = s(fd, 'options');
  const options = parseOptions(optionsRaw);

  if (!formId) back('err', 'فرم معتبر نیست.', 'bank');

  const [form] = await db
    .select({ id: evaluation_forms.id, universityId: evaluation_forms.universityId, targetType: evaluation_forms.targetType, title: evaluation_forms.title })
    .from(evaluation_forms)
    .where(eq(evaluation_forms.id, formId))
    .limit(1);
  if (!form) back('err', 'فرم یافت نشد.', 'bank');
  if (form.universityId !== uni.id && form.universityId !== null) back('err', 'این فرم متعلق به دانشگاه شما نیست.', 'bank');

  const existingQuestions = await db
    .select({ questionText: evaluation_questions.questionText })
    .from(evaluation_questions)
    .where(eq(evaluation_questions.formId, formId));

  const input: QuestionInput = {
    questionText,
    questionType,
    weight,
    orderIndex,
    options: isQuestionType(questionType) && questionType !== 'TEXT' ? options : [],
  };
  const normalized = normalizeQuestion(input);
  const qValidation = validateQuestion(normalized);
  if (!qValidation.ok) back('err', qValidation.errors[0] ?? 'اطلاعات سؤال نامعتبر است.', 'bank');

  const duplicate = existingQuestions.some((q) => q.questionText.trim().replace(/\s+/g, ' ').toLowerCase() === normalized.questionText.toLowerCase());
  if (duplicate) back('err', 'سؤال تکراری در این فرم وجود دارد.', 'bank');

  const [inserted] = await db
    .insert(evaluation_questions)
    .values({
      formId,
      questionText: normalized.questionText,
      questionType: isQuestionType(questionType) ? questionType : 'SINGLE_CHOICE',
      weight: String(Number.isFinite(weight) && weight > 0 ? weight : 1),
      orderIndex: orderIndex != null && Number.isInteger(orderIndex) ? orderIndex : null,
      axisLabel: null,
    })
    .returning({ id: evaluation_questions.id });

  const questionId = inserted?.id;
  if (!questionId) back('err', 'ثبت سؤال ناموفق بود.', 'bank');

  if (isQuestionType(questionType) && questionType !== 'TEXT' && options.length > 0) {
    await db.insert(question_options).values(
      options.map((o) => ({
        questionId,
        optionLabel: o.label,
        scoreValue: String(o.scoreValue),
      })),
    );
  }

  revalidatePath('/admin/evaluations');
  back('msg', 'سؤال به بانک فرم اضافه شد.', 'bank');
}

export async function deleteEvaluationQuestionAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const questionId = n(fd, 'questionId');
  if (!questionId) back('err', 'سؤال معتبر نیست.', 'bank');

  const [row] = await db
    .select({ id: evaluation_questions.id, formId: evaluation_questions.formId, formUniversityId: evaluation_forms.universityId })
    .from(evaluation_questions)
    .leftJoin(evaluation_forms, eq(evaluation_forms.id, evaluation_questions.formId))
    .where(eq(evaluation_questions.id, questionId))
    .limit(1);
  if (!row) back('err', 'سؤال یافت نشد.', 'bank');
  if (row.formUniversityId !== uni.id && row.formUniversityId !== null) back('err', 'این سؤال متعلق به دانشگاه شما نیست.', 'bank');

  const [used] = await db
    .select({ id: evaluation_responses.id })
    .from(evaluation_responses)
    .where(eq(evaluation_responses.questionId, questionId))
    .limit(1);
  if (used) back('err', 'این سؤال قبلاً در پاسخ‌ها استفاده شده و قابل حذف نیست.', 'bank');

  await db.delete(question_options).where(eq(question_options.questionId, questionId));
  await db.delete(evaluation_questions).where(eq(evaluation_questions.id, questionId));
  revalidatePath('/admin/evaluations');
  back('msg', 'سؤال حذف شد.', 'bank');
}

export async function deleteEvaluationFormAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const formId = n(fd, 'formId');
  if (!formId) back('err', 'فرم معتبر نیست.', 'bank');

  const [form] = await db
    .select({ id: evaluation_forms.id, universityId: evaluation_forms.universityId })
    .from(evaluation_forms)
    .where(eq(evaluation_forms.id, formId))
    .limit(1);
  if (!form) back('err', 'فرم یافت نشد.', 'bank');
  if (form.universityId !== uni.id && form.universityId !== null) back('err', 'این فرم متعلق به دانشگاه شما نیست.', 'bank');

  const questions = await db
    .select({ id: evaluation_questions.id })
    .from(evaluation_questions)
    .where(eq(evaluation_questions.formId, formId));
  const qIds = questions.map((q) => q.id);
  if (qIds.length > 0) {
    const [used] = await db
      .select({ id: evaluation_responses.id })
      .from(evaluation_responses)
      .where(inArray(evaluation_responses.questionId, qIds))
      .limit(1);
    if (used) back('err', 'این فرم پاسخ دارد و قابل حذف نیست.', 'bank');
  }

  const [assigned] = await db
    .select({ id: form_assignments.id })
    .from(form_assignments)
    .where(eq(form_assignments.formId, formId))
    .limit(1);
  if (assigned) back('err', 'ابتدا تخصیص‌های این فرم را حذف کنید.', 'bank');

  if (qIds.length > 0) {
    await db.delete(question_options).where(inArray(question_options.questionId, qIds));
    await db.delete(evaluation_questions).where(eq(evaluation_questions.formId, formId));
  }
  await db.delete(evaluation_forms).where(eq(evaluation_forms.id, formId));
  revalidatePath('/admin/evaluations');
  back('msg', 'فرم حذف شد.', 'bank');
}

export async function createFormAssignmentAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const formId = n(fd, 'formId');
  const departmentIdRaw = s(fd, 'departmentId');
  const departmentId = departmentIdRaw ? Number(departmentIdRaw) : null;
  const courseType = s(fd, 'courseType') || null;
  const practicalOnly = fd.get('practicalOnly') === 'on' ? 1 : 0;

  if (!formId) back('err', 'فرم را انتخاب کنید.', 'assign');
  const [form] = await db
    .select({ id: evaluation_forms.id, targetType: evaluation_forms.targetType, universityId: evaluation_forms.universityId })
    .from(evaluation_forms)
    .where(eq(evaluation_forms.id, formId))
    .limit(1);
  if (!form) back('err', 'فرم یافت نشد.', 'assign');
  if (form.universityId !== uni.id && form.universityId !== null) back('err', 'این فرم متعلق به دانشگاه شما نیست.', 'assign');
  if (!isEvaluationTargetType(form.targetType)) back('err', 'هدف فرم نامعتبر است و قابل تخصیص نیست.', 'assign');

  const validation = validateAssignment({
    formId,
    // گارد بالا هدف معتبر را تضمین می‌کند؛ `?? ''` فقط برای narrowing تایپ‌اسکریپت است.
    targetType: form.targetType ?? '',
    departmentId,
    courseType,
  });
  if (!validation.ok) back('err', validation.errors[0] ?? 'اطلاعات تخصیص نامعتبر است.', 'assign');

  await db.insert(form_assignments).values({
    formId,
    departmentId: departmentId && Number.isInteger(departmentId) ? departmentId : null,
    courseType,
    practicalOnly,
  });
  revalidatePath('/admin/evaluations');
  back('msg', 'تخصیص فرم ثبت شد.', 'assign');
}

export async function deleteFormAssignmentAction(fd: FormData) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();
  const assignmentId = n(fd, 'assignmentId');
  if (!assignmentId) back('err', 'تخصیص معتبر نیست.', 'assign');

  const [row] = await db
    .select({ id: form_assignments.id, formUniversityId: evaluation_forms.universityId })
    .from(form_assignments)
    .leftJoin(evaluation_forms, eq(evaluation_forms.id, form_assignments.formId))
    .where(eq(form_assignments.id, assignmentId))
    .limit(1);
  if (!row) back('err', 'تخصیص یافت نشد.', 'assign');
  if (row.formUniversityId !== uni.id && row.formUniversityId !== null) back('err', 'این تخصیص متعلق به دانشگاه شما نیست.', 'assign');

  await db.delete(form_assignments).where(eq(form_assignments.id, assignmentId));
  revalidatePath('/admin/evaluations');
  back('msg', 'تخصیص حذف شد.', 'assign');
}

export async function listEvaluationBankData() {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity();

  const forms = await db
    .select({
      id: evaluation_forms.id,
      title: evaluation_forms.title,
      targetType: evaluation_forms.targetType,
      universityId: evaluation_forms.universityId,
    })
    .from(evaluation_forms)
    .where(or(eq(evaluation_forms.universityId, uni.id), isNull(evaluation_forms.universityId)))
    .orderBy(asc(evaluation_forms.id));

  const formIds = forms.map((f) => f.id);
  const questions = formIds.length === 0
    ? []
    : await db
        .select({
          id: evaluation_questions.id,
          formId: evaluation_questions.formId,
          questionText: evaluation_questions.questionText,
          questionType: evaluation_questions.questionType,
          weight: evaluation_questions.weight,
          orderIndex: evaluation_questions.orderIndex,
        })
        .from(evaluation_questions)
        .where(inArray(evaluation_questions.formId, formIds))
        .orderBy(asc(evaluation_questions.orderIndex), asc(evaluation_questions.id));

  const questionIds = questions.map((q) => q.id);
  const options = questionIds.length === 0
    ? []
    : await db
        .select({
          id: question_options.id,
          questionId: question_options.questionId,
          optionLabel: question_options.optionLabel,
          scoreValue: question_options.scoreValue,
        })
        .from(question_options)
        .where(inArray(question_options.questionId, questionIds))
        .orderBy(asc(question_options.id));

  const assignments = formIds.length === 0
    ? []
    : await db
        .select({
          id: form_assignments.id,
          formId: form_assignments.formId,
          departmentId: form_assignments.departmentId,
          departmentName: departments.name,
          courseType: form_assignments.courseType,
          practicalOnly: form_assignments.practicalOnly,
        })
        .from(form_assignments)
        .leftJoin(departments, eq(departments.id, form_assignments.departmentId))
        .where(inArray(form_assignments.formId, formIds))
        .orderBy(asc(form_assignments.id));

  const departmentRows = await db
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .orderBy(asc(departments.name));

  const optionsByQuestion = new Map<number, typeof options>();
  for (const opt of options) {
    if (opt.questionId == null) continue;
    const list = optionsByQuestion.get(opt.questionId) ?? [];
    list.push(opt);
    optionsByQuestion.set(opt.questionId, list);
  }
  const questionsByForm = new Map<number, (typeof questions[number] & { options: typeof options })[]>();
  for (const q of questions) {
    if (q.formId == null) continue;
    const list = questionsByForm.get(q.formId) ?? [];
    list.push({ ...q, options: optionsByQuestion.get(q.id) ?? [] });
    questionsByForm.set(q.formId, list);
  }
  const assignmentsByForm = new Map<number, typeof assignments>();
  for (const a of assignments) {
    const list = assignmentsByForm.get(a.formId) ?? [];
    list.push(a);
    assignmentsByForm.set(a.formId, list);
  }

  return {
    forms: forms.map((f) => {
      const formAssignments = assignmentsByForm.get(f.id) ?? [];
      const formQuestions = questionsByForm.get(f.id) ?? [];
      return {
        ...f,
        questions: formQuestions,
        assignments: formAssignments,
        status: computeFormStatus({ assignmentCount: formAssignments.length }),
        publishCheck: canPublishForm({
          title: f.title,
          targetType: f.targetType ?? '',
          questions: formQuestions.map((q) => ({
            questionText: q.questionText,
            questionType: (q.questionType ?? 'SINGLE_CHOICE') as QuestionInput['questionType'],
            weight: Number(q.weight ?? 1),
            orderIndex: q.orderIndex,
            options: (optionsByQuestion.get(q.id) ?? []).map((o) => ({
              label: o.optionLabel,
              scoreValue: Number(o.scoreValue ?? 0),
            })),
          })),
        }),
      };
    }),
    departments: departmentRows,
  };
}
