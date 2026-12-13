import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { courses, question_bank_items, question_bank_options } from '@/db/schema';
import { requireRole } from '@/lib/auth';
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
    const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
    const csrf = assertCsrf(req);
    if (csrf) return csrf;

    const form = await req.formData();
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

    const uni = await getCurrentUniversity().catch(() => null);
    const universityId = uni?.id ?? null;

    const formCourseId = Number(form.get('courseId') ?? '') || null;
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

    // تکرار نسبت به بانک موجود (همان دانشگاه + همان متن خام)
    const stems = deduped.map(q => q.stem);
    const existing = stems.length
      ? await db
        .select({ stem: question_bank_items.stem, type: question_bank_items.type })
        .from(question_bank_items)
        .where(and(
          universityId ? eq(question_bank_items.universityId, universityId) : isNull(question_bank_items.universityId),
          inArray(question_bank_items.stem, stems),
        ))
      : [];
    const existingKeys = new Set(existing.map(e => questionDedupeKey({ type: e.type as QuestionType, stem: e.stem })));

    const toInsert = deduped.filter(q => !existingKeys.has(questionDedupeKey(q)));
    const duplicateInDb = deduped.length - toInsert.length;

    if (toInsert.length > MAX_IMPORT_ROWS) {
      return NextResponse.json({ ok: false, error: `حداکثر ${MAX_IMPORT_ROWS} سؤال در هر فایل.` }, { status: 400 });
    }

    const unresolved: { line: number; message: string }[] = [];
    const result = await db.transaction(async (tx) => {
      let inserted = 0;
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
          ownerStaffId: null,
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
      await auditChain(tx, user.id, 'ONLINE_EXAM_BANK_IMPORT', 'question_bank_items', null, {
        file: file.name, inserted, duplicateInFile, duplicateInDb, unresolved: unresolved.length,
      });
      return inserted;
    });

    return NextResponse.json({
      ok: true,
      inserted: result,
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
