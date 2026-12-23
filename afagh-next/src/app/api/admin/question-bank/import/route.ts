import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { course_offerings, courses, online_exam_questions, question_bank_items, question_bank_options } from '@/db/schema';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ALLOWED, isPrivileged, loadExamForUser, resolveExamUniversityId } from '@/lib/online-exam-access';
import { assertCsrf } from '@/lib/security';
import { getCurrentUniversity } from '@/lib/university-scope';
import { auditChain } from '@/lib/audit-chain';
import { norm } from '@/lib/migration/normalize';
import { MAX_IMPORT_ROWS, parseQuestionImport, questionDedupeKey } from '@/lib/online-exam-import';
import type { QuestionType } from '@/lib/online-exam-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 8 * 1024 * 1024;

/**
 * واردسازی انبوه بانک سؤال (xlsx/csv) — پیش‌نمایش و ثبت نهایی.
 *
 * دو مرحله‌ای است تا کاربر پیش از نوشتن، خطای هر سطر را ببیند:
 *   mode=preview → فقط پارس و اعتبارسنجی
 *   mode=commit  → همان فایل دوباره پارس و در یک تراکنش نوشته می‌شود
 * اگر یک سطر خطا داشته باشد، هیچ چیز نوشته نمی‌شود.
 */
export async function POST(req: NextRequest) {
  try {
    const csrf = assertCsrf(req);
    if (csrf) return csrf;
    const form = await req.formData();

    // ورودی انبوه از داخل سازندهٔ آزمون: استاد هم مجاز است، مشروط بر اینکه
    // صاحب آن آزمون باشد. بدون examId مسیر قدیمیِ مختصِ کارشناسان باقی است.
    const user = await requireRole(ALLOWED);
    const examId = Number(form.get('examId') ?? '') || null;
    let exam: Awaited<ReturnType<typeof loadExamForUser>> | null = null;
    let ownerStaffId: number | null = null;
    if (examId) {
      exam = await loadExamForUser(user, examId);
      if (exam.status !== 'DRAFT' && exam.status !== 'PENDING_APPROVAL') {
        return NextResponse.json({ ok: false, error: 'آزمون منتشرشده قابل ویرایش نیست.' }, { status: 400 });
      }
      if (!isPrivileged(user)) {
        const staff = await getStaffByUser(user.id);
        if (!staff) return NextResponse.json({ ok: false, error: 'پروندهٔ استاد پیدا نشد.' }, { status: 400 });
        ownerStaffId = staff.id;
      }
    } else if (!isPrivileged(user)) {
      return NextResponse.json({ ok: false, error: 'دسترسی مجاز نیست.' }, { status: 403 });
    }

    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'فایلی انتخاب نشده است.' }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ ok: false, error: 'فایل خالی است.' }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: 'حجم فایل بیش از ۸ مگابایت است.' }, { status: 400 });
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const parsed = parseQuestionImport(file.name, buf);

    if (parsed.headerErrors.length) {
      return NextResponse.json({ ok: false, error: parsed.headerErrors.join(' '), headerErrors: parsed.headerErrors }, { status: 400 });
    }

    const mode = String(form.get('mode') ?? 'preview');
    if (mode === 'preview') {
      const rows = parsed.rows.slice(0, 200).map(r => ({
        line: r.line,
        ok: r.ok,
        errors: r.errors,
        type: r.preview.type,
        stem: r.preview.stem,
        options: r.preview.options,
      }));
      return NextResponse.json({
        ok: true,
        sheet: parsed.sheet,
        total: parsed.total,
        okCount: parsed.rows.filter(r => r.ok).length,
        errorCount: parsed.rows.filter(r => !r.ok).length,
        rows,
      });
    }

    const bad = parsed.rows.filter(r => !r.ok);
    if (bad.length) {
      return NextResponse.json({
        ok: false,
        error: `${bad.length} سطر خطا دارد؛ ابتدا اصلاح کنید.`,
        errorCount: bad.length,
        rows: bad.slice(0, 100).map(r => ({ line: r.line, errors: r.errors, stem: r.preview.stem })),
      }, { status: 400 });
    }

    // دانشگاهِ لنگر: در حالت آزمون، دانشگاه مؤثر همان آزمون (exam ← ارائه) است،
    // نه دانشگاهِ نشست؛ وگرنه سؤال‌ها/تطبیق‌ها در دامنهٔ اشتباه ثبت می‌شوند.
    const uni = await getCurrentUniversity().catch(() => null);
    const examUniversityId = exam ? await resolveExamUniversityId(exam) : null;
    const universityId = exam ? examUniversityId : (uni?.id ?? null);

    let formCourseId = Number(form.get('courseId') ?? '') || null;
    if (exam) {
      const [offering] = await db
        .select({ courseId: course_offerings.courseId })
        .from(course_offerings)
        .where(eq(course_offerings.id, exam.offeringId))
        .limit(1);
      // سؤالهای واردشده از داخل آزمون حتماً مالِ همان درسِ ارائهاند؛
      // مقدار ارسالشده توسط کلاینت نادیده گرفته میشود.
      formCourseId = offering?.courseId ?? null;
    }
    const overrideStatus = String(form.get('status') ?? '');
    const status = overrideStatus === 'APPROVED' ? 'APPROVED' as const : overrideStatus === 'DRAFT' ? 'DRAFT' as const : null;

    const courseRows = await db
      .select({ id: courses.id, code: courses.code, title: courses.title })
      .from(courses)
      .where(universityId ? or(eq(courses.universityId, universityId), isNull(courses.universityId)) : undefined);
    const byCode = new Map(courseRows.map(c => [norm(c.code), c.id]));
    const byTitle = new Map(courseRows.map(c => [norm(c.title), c.id]));

    const lineOf = new Map<object, number>();
    const valid = parsed.rows
      .filter(r => r.ok && r.question)
      .map(r => { lineOf.set(r.question as object, r.line); return r.question!; });

    // تکرار در همان فایل
    const seen = new Set<string>();
    const deduped = valid.filter(q => {
      const k = questionDedupeKey(q);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const duplicateInFile = valid.length - deduped.length;

    // تکرار نسبت به بانک موجود (در حالت آزمون: همان دانشگاه + آیتم‌های مشترک NULL)
    const bankScope = exam
      ? (universityId != null
          ? or(eq(question_bank_items.universityId, universityId), isNull(question_bank_items.universityId))
          : isNull(question_bank_items.universityId))
      : (universityId ? eq(question_bank_items.universityId, universityId) : isNull(question_bank_items.universityId));
    const stems = deduped.map(q => q.stem);
    const existing = stems.length
      ? await db
        .select({ id: question_bank_items.id, stem: question_bank_items.stem, type: question_bank_items.type, defaultScore: question_bank_items.defaultScore })
        .from(question_bank_items)
        .where(and(
          bankScope,
          inArray(question_bank_items.stem, stems),
        ))
      : [];
    const existingKeys = new Set(existing.map(e => questionDedupeKey({ type: e.type as QuestionType, stem: e.stem })));
    const existingByKey = new Map(existing.map(e => [questionDedupeKey({ type: e.type as QuestionType, stem: e.stem }), e]));

    const toInsert = deduped.filter(q => !existingKeys.has(questionDedupeKey(q)));
    const duplicateInDb = deduped.length - toInsert.length;

    if (toInsert.length > MAX_IMPORT_ROWS) {
      return NextResponse.json({ ok: false, error: `حداکثر ${MAX_IMPORT_ROWS} سؤال در هر فایل.` }, { status: 400 });
    }

    const unresolved: { line: number; message: string }[] = [];
    const result = await db.transaction(async (tx) => {
      let inserted = 0;
      const insertedIds: number[] = [];
      for (const q of toInsert) {
        let courseId = formCourseId;
        if (q.courseRef) {
          courseId = byCode.get(norm(q.courseRef)) ?? byTitle.get(norm(q.courseRef)) ?? null;
          if (!courseId) {
            unresolved.push({ line: lineOf.get(q) ?? 0, message: `درس «${q.courseRef}» پیدا نشد.` });
            continue;
          }
        }
        const [item] = await tx.insert(question_bank_items).values({
          universityId,
          courseId,
          ownerStaffId: ownerStaffId,
          type: q.type,
          stem: q.stem,
          stemFormat: 'MARKDOWN',
          difficulty: q.difficulty,
          topicTags: q.topicTags,
          defaultScore: String(q.score),
          negativeScore: String(q.negativeScore),
          partialCreditMode: 'PROPORTIONAL',
          answerKeyJson: q.answerKey,
          explanation: q.explanation,
          status: status ?? q.status,
          createdByUserId: user.id,
        }).returning({ id: question_bank_items.id });

        if (item) insertedIds.push(item.id);
        if (item && q.options.length) {
          await tx.insert(question_bank_options).values(q.options.map((o, i) => ({
            questionId: item.id,
            order: i,
            label: o.label,
            body: o.body,
            isCorrect: o.isCorrect ? 1 : 0,
            matchKey: o.matchKey,
          })));
        }
        inserted++;
      }
      let addedToExam = 0;
      if (exam) {
        // سؤالهای تازه + سؤالهایی که از قبل در بانک بودند — هر دو به آزمون
        // اضافه میشوند تا «بارگذاری یکجا» دقیقاً همان فهرست فایل را بسازد.
        const matchedIds = deduped
          .map(q => existingByKey.get(questionDedupeKey(q))?.id)
          .filter((id): id is number => id != null);
        const wantedIds = [...new Set([...insertedIds, ...matchedIds])];
        if (wantedIds.length) {
          const already = await tx
            .select({ questionId: online_exam_questions.questionId })
            .from(online_exam_questions)
            .where(and(
              eq(online_exam_questions.examId, exam.id),
              inArray(online_exam_questions.questionId, wantedIds),
            ));
          const have = new Set(already.map(r => r.questionId));
          const scores = await tx
            .select({ id: question_bank_items.id, defaultScore: question_bank_items.defaultScore })
            .from(question_bank_items)
            .where(inArray(question_bank_items.id, wantedIds));
          const scoreById = new Map(scores.map(s => [s.id, String(s.defaultScore ?? 1)]));
          const [maxRow] = await tx
            .select({ max: sql<number>`coalesce(max(${online_exam_questions.order}), -1)` })
            .from(online_exam_questions)
            .where(eq(online_exam_questions.examId, exam.id));
          let order = Number(maxRow?.max ?? -1);
          for (const id of wantedIds) {
            if (have.has(id)) continue;
            order++;
            await tx.insert(online_exam_questions).values({
              examId: exam.id, questionId: id, order, score: scoreById.get(id) ?? '1',
            });
            addedToExam++;
          }
        }
        await auditChain(tx, user.id, 'ONLINE_EXAM_ADD_QUESTIONS', 'online_exam_defs', exam.id, {
          source: 'bulk-import', added: addedToExam,
        });
      }

      await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_IMPORT', 'question_bank_items', null, {
        file: file.name, inserted, duplicateInFile, duplicateInDb, unresolved: unresolved.length,
        examId: exam?.id ?? null,
      });
      return { inserted, addedToExam };
    });

    return NextResponse.json({
      ok: true,
      inserted: result.inserted,
      addedToExam: result.addedToExam,
      skipped: duplicateInFile + duplicateInDb,
      duplicateInFile,
      duplicateInDb,
      unresolved,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'واردسازی ناموفق بود.';
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
