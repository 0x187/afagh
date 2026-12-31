import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { saveAnswer } from '@/lib/online-exam-attempt-engine';
import { z } from 'zod';
import { parseJsonBody, readBodyWithLimit } from '@/lib/api-validation';
import { rateLimit } from '@/lib/rateLimit';
import { examError } from '../../../_lib';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ساختار پاسخ مطابق StudentAnswer در online-exam-types و گارد isValidAnswerShape.
// loose() تا فیلدهای اضافهٔ داخل JSON پاسخ همان‌طور که هست ذخیره شوند (مانند رفتار قبلی).
export const studentAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('CHOICE'), selected: z.array(z.string().max(20)).max(20) }).loose(),
  z.object({ kind: z.literal('TEXT'), text: z.string().max(20_000) }).loose(),
  z.object({ kind: z.literal('NUMERIC'), value: z.string().max(64) }).loose(),
  z.object({
    kind: z.literal('MATCH'),
    pairs: z.record(z.string().max(20), z.string().max(200)).refine((o) => Object.keys(o).length <= 50, {
      message: 'تعداد جفت‌های پاسخ بیش از حد مجاز است.',
    }),
  }).loose(),
  z.object({ kind: z.literal('ORDER'), order: z.array(z.string().max(20)).max(100) }).loose(),
  z.object({
    kind: z.literal('FILE'),
    fileId: z.string().max(200).optional(),
    files: z.array(z.object({ id: z.string().max(200), name: z.string().max(200) })).max(5).optional(),
    text: z.string().max(20_000).optional(),
  }).loose(),
  z.object({ kind: z.literal('NONE') }).loose(),
]);

export const attemptAnswerBodySchema = z.object({
  attemptQuestionId: z.union([
    z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().positive()),
  ]),
  answer: studentAnswerSchema.optional(),
  seq: z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)])
    .refine((v) => v !== '' && Number.isFinite(Number(v)))
    .optional(),
  actionAt: z.string().max(64).refine((s) => !Number.isNaN(Date.parse(s)), {
    message: 'زمان اقدام معتبر نیست.',
  }).optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return examError('AUTH_REQUIRED', { message: 'برای ذخیرهٔ پاسخ باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و آزمون را ادامه دهید.', code: 'AUTH_REQUIRED', status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError('VALIDATION', { message: 'شناسهٔ تلاش نامعتبر است.', nextStep: 'صفحهٔ آزمون را تازه‌سازی کنید.', code: 'VALIDATION', status: 400 });
    }

    const rl = await rateLimit(`exam:answer:u${user.id}:a${attemptId}`, 600, 60);
    if (!rl.ok) {
      return NextResponse.json(
        { ok: false, error: 'تعداد درخواست‌های ذخیره بیش از حد مجاز است؛ ذخیرهٔ خودکار به‌زودی ادامه می‌یابد.', retryAfterSec: rl.retryAfterSec },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }

    // متن خام برای امضای SEB با سقف سخت بایت خوانده می‌شود تا پیش از مصرف حافظه محدود شود.
    const rawRes = await readBodyWithLimit(req, 256 * 1024);
    if (!rawRes.ok) {
      return NextResponse.json({ ok: false, error: rawRes.error }, { status: rawRes.status });
    }
    const raw = rawRes.buffer.toString('utf8');
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return examError(access.error, { message: access.error || 'دسترسی به این آزمون مجاز نیست.', nextStep: 'شرایط دسترسی آزمون را بررسی کنید یا با مراقب/استاد تماس بگیرید.', status: access.status }, { reason: (access as any).reason });
    }

    // متن خام برای امضای SEB خوانده شد؛ اعتبارسنجی JSON/schema روی همان متن بدون مصرف دوبارهٔ بدنه.
    const parsed = await parseJsonBody(req, attemptAnswerBodySchema, {
      rawText: raw,
      maxBytes: 256 * 1024,
      message: 'ساختار درخواست ذخیرهٔ پاسخ معتبر نیست.',
    });
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const attemptQuestionId = Number(body.attemptQuestionId);
    const r = await saveAnswer(
      user.id, attemptId, attemptQuestionId, body.answer,
      access.attemptExpiresAt
        ? { studentId: access.studentId, examId: access.examId, expiresAt: access.attemptExpiresAt }
        : undefined,
      // P1-E2: حل تعارض سؤالبهسؤال بر اساس شمارهٔ توالی و زمان اقدام کلاینت
      {
        seq: Number.isFinite(Number(body?.seq)) && body?.seq != null ? Number(body.seq) : undefined,
        actionAt: typeof body?.actionAt === 'string' && body.actionAt ? body.actionAt : undefined,
      },
    );
    if (!r.ok) {
      return NextResponse.json(
        { ...r, error: (r as any).error || 'ذخیرهٔ پاسخ انجام نشد.', nextStep: (r as any).nextStep || 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.' },
        { status: r.code === 'STALE_ANSWER' ? 409 : 400 },
      );
    }
    return NextResponse.json(r, { status: 200 });
  } catch (e) {
    return examError(e, { message: 'ذخیرهٔ پاسخ انجام نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.', code: 'INTERNAL', status: 400 });
  }
}
