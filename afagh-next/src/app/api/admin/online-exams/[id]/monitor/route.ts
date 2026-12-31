import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import {
  canProctor, listMonitor, listWebcamShots, proctorAction, type ProctorAction,
} from '@/lib/online-exam-proctor';
import { jsonObjectSchema, parseJsonBody } from '@/lib/api-validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** دادهٔ داشبورد زنده. `?attemptId=` ⇒ تصاویر وب‌کم همان تلاش. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را повтор کنید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });
  if (!canProctor(user)) return NextResponse.json({ ok: false, error: "شما دسترسی لازم برای این عملیات را ندارید.", nextStep: "در صورت نیاز با مدیر سامانه دربارهٔ سطح دسترسی هماهنگ کنید.", errorCode: "FORBIDDEN" }, { status: 403 });

  try {
    const { id } = await ctx.params;
    const examId = Number(id);
    if (!Number.isFinite(examId) || examId <= 0) {
      return NextResponse.json({ ok: false, error: "شناسهٔ درخواست نامعتبر است.", nextStep: "صفحه را تازه‌سازی کنید و دوباره تلاش کنید.", errorCode: "VALIDATION" }, { status: 400 });
    }

    const attemptId = Number(req.nextUrl.searchParams.get('attemptId') ?? 0);
    if (Number.isFinite(attemptId) && attemptId > 0) {
      const r = await listWebcamShots(user, examId, attemptId);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }

    const r = await listMonitor(user, examId);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'خواندن داشبورد ناموفق بود.' }, { status: 400 });
  }
}

/** اکشن‌های مراقب: ابطال، تمدید، ارسال اجباری، چرخش گذرواژهٔ خروج، گزارش/بستن تخلف. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: "برای ادامه باید وارد سامانه شوید.", nextStep: "دوباره وارد شوید و سپس این عملیات را повтор کنید.", errorCode: "AUTH_REQUIRED" }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;
  if (!canProctor(user)) return NextResponse.json({ ok: false, error: "شما دسترسی لازم برای این عملیات را ندارید.", nextStep: "در صورت نیاز با مدیر سامانه دربارهٔ سطح دسترسی هماهنگ کنید.", errorCode: "FORBIDDEN" }, { status: 403 });

  try {
    const { id } = await ctx.params;
    const examId = Number(id);
    if (!Number.isFinite(examId) || examId <= 0) {
      return NextResponse.json({ ok: false, error: "شناسهٔ درخواست نامعتبر است.", nextStep: "صفحه را تازه‌سازی کنید و دوباره تلاش کنید.", errorCode: "VALIDATION" }, { status: 400 });
    }

    const parsed = await parseJsonBody(req, jsonObjectSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const action = String(body?.action ?? '').toUpperCase();
    const attemptId = Number(body?.attemptId ?? 0);

    let input: ProctorAction;
    switch (action) {
      case 'VOID':
        input = { action: 'VOID', attemptId, reason: String(body?.reason ?? '') };
        break;
      case 'EXTEND':
        input = { action: 'EXTEND', attemptId, minutes: Number(body?.minutes ?? 0), note: body?.note ? String(body.note) : undefined };
        break;
      case 'EXTEND_ALL':
        input = { action: 'EXTEND_ALL', minutes: Number(body?.minutes ?? 0), note: body?.note ? String(body.note) : undefined };
        break;
      case 'FORCE_SUBMIT':
        input = { action: 'FORCE_SUBMIT', attemptId, note: body?.note ? String(body.note) : undefined };
        break;
      case 'ROTATE_QUIT':
        input = { action: 'ROTATE_QUIT', attemptId };
        break;
      case 'INCIDENT':
        input = {
          action: 'INCIDENT',
          attemptId,
          type: String(body?.type ?? 'OTHER').toUpperCase().slice(0, 40),
          description: body?.description ? String(body.description).slice(0, 2000) : undefined,
        };
        break;
      case 'RESOLVE_INCIDENT':
        input = {
          action: 'RESOLVE_INCIDENT',
          incidentId: Number(body?.incidentId ?? 0),
          status: String(body?.status ?? 'RESOLVED').toUpperCase() === 'DISMISSED' ? 'DISMISSED' : 'RESOLVED',
          resolution: String(body?.resolution ?? ''),
        };
        break;
      case 'SET_EXTRA_TIME':
        input = {
          action: 'SET_EXTRA_TIME',
          studentId: Number(body?.studentId ?? 0),
          percent: Number(body?.percent ?? 0),
          note: body?.note ? String(body.note).slice(0, 300) : undefined,
        };
        break;
      default:
        return NextResponse.json({ ok: false, error: 'اکشن ناشناخته است.' }, { status: 400 });
    }

    if (input.action !== 'RESOLVE_INCIDENT' && input.action !== 'EXTEND_ALL' && input.action !== 'SET_EXTRA_TIME' && (!Number.isFinite(attemptId) || attemptId <= 0)) {
      return NextResponse.json({ ok: false, error: 'شناسهٔ تلاش نامعتبر است.' }, { status: 400 });
    }

    const r = await proctorAction(user, examId, input);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch {
    return NextResponse.json({ ok: false, error: 'اجرای اکشن ناموفق بود.' }, { status: 400 });
  }
}
