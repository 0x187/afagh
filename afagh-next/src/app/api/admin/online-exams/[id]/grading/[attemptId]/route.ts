import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { ALLOWED } from '@/lib/online-exam-access';
import { getAttemptForGrading, saveManualGrade } from '@/lib/online-exam-grading-engine';
import { z } from 'zod';
import { parseJsonBody } from '@/lib/api-validation';

const manualGradeBodySchema = z.object({
  aqId: z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]),
  score: z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]),
  comment: z.string().max(4000).nullish(),
}).loose();

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; attemptId: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را повтор کنید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });
  if (!ALLOWED.some(r => user.roles.includes(r))) {
    return NextResponse.json({ ok: false, error: "شما دسترسی لازم برای این عملیات را ندارید.", nextStep: "در صورت نیاز با مدیر سامانه دربارهٔ سطح دسترسی هماهنگ کنید.", errorCode: "FORBIDDEN" }, { status: 403 });
  }
  try {
    const { id, attemptId } = await ctx.params;
    const r = await getAttemptForGrading(user, Number(id), Number(attemptId));
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'خطا در خواندن تلاش.' }, { status: 400 });
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; attemptId: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را повтор کنید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;
  if (!ALLOWED.some(r => user.roles.includes(r))) {
    return NextResponse.json({ ok: false, error: "شما دسترسی لازم برای این عملیات را ندارید.", nextStep: "در صورت نیاز با مدیر سامانه دربارهٔ سطح دسترسی هماهنگ کنید.", errorCode: "FORBIDDEN" }, { status: 403 });
  }
  try {
    const { id, attemptId } = await ctx.params;
    const parsed = await parseJsonBody(req, manualGradeBodySchema, {
      message: 'شناسه یا نمره نامعتبر است.',
    });
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const aqId = Number(body?.aqId);
    const score = Number(body?.score);
    const comment = typeof body?.comment === 'string' ? body.comment : null;
    if (!Number.isFinite(aqId) || !Number.isFinite(score)) {
      return NextResponse.json({ ok: false, error: 'شناسه یا نمره نامعتبر است.' }, { status: 400 });
    }
    const r = await saveManualGrade(user, Number(id), Number(attemptId), aqId, score, comment);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'ثبت نمره ناموفق بود.' }, { status: 400 });
  }
}
