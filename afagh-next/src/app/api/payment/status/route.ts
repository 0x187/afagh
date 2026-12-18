import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { payment_transactions, students } from '@/db/schema';
import { getSessionUser, requireRole, type SessionUser } from '@/lib/auth';
import { fail, isNextRedirect, paymentLog } from '../_lib/core';

export const dynamic = 'force-dynamic';

async function guardStudent(): Promise<SessionUser | null> {
  const session = await getSessionUser();
  if (!session) return null;
  try {
    return await requireRole(['STUDENT']);
  } catch (e) {
    if (!isNextRedirect(e)) {
      paymentLog.warn('payment_status_guard_failed', { error: String((e as Error)?.message ?? e) });
    }
    return null;
  }
}

export async function GET(req: NextRequest) {
  const user = await guardStudent();
  if (!user) {
    const session = await getSessionUser();
    return session
      ? fail('شما دسترسی لازم برای مشاهدهٔ این تراکنش را ندارید.', { status: 403, code: 'FORBIDDEN' })
      : fail('برای مشاهدهٔ وضعیت پرداخت باید وارد حساب کاربری شوید.', { status: 401, code: 'AUTH_REQUIRED' });
  }

  const url = new URL(req.url);
  const ref = Number(url.searchParams.get('ref') ?? 0);
  if (!Number.isSafeInteger(ref) || ref <= 0) {
    return fail('شناسهٔ تراکنش نامعتبر است.', { status: 400, code: 'VALIDATION', nextStep: 'از صفحهٔ مالی دوباره وارد شوید و وضعیت پرداخت را بررسی کنید.' });
  }

  let myStudentIds: number[] = [];
  try {
    const rows = await db
      .select({ id: students.id })
      .from(students)
      .where(eq(students.userId, user.id));
    myStudentIds = rows.map((r) => r.id);
  } catch (e) {
    paymentLog.error('payment_status_student_lookup_failed', { error: String((e as Error)?.message ?? e) });
    return fail('بررسی وضعیت پرداخت در حال حاضر ممکن نیست.', { status: 500, code: 'INTERNAL', nextStep: 'چند لحظه بعد دوباره تلاش کنید. اگر مشکل ادامه داشت با امور مالی تماس بگیرید.' });
  }
  if (!myStudentIds.length) {
    return fail('پروندهٔ دانشجویی شما پیدا نشد.', { status: 404, code: 'NOT_FOUND', nextStep: 'دوباره وارد شوید یا با آموزش تماس بگیرید.' });
  }

  try {
    const [row] = await db
      .select({
        id: payment_transactions.id,
        status: payment_transactions.status,
        amount: payment_transactions.amount,
        gatewayStatus: payment_transactions.gatewayStatus,
        createdAt: payment_transactions.createdAt,
      })
      .from(payment_transactions)
      .where(and(eq(payment_transactions.id, ref), inArray(payment_transactions.studentId, myStudentIds)))
      .limit(1);

    if (!row) return fail('تراکنش موردنظر پیدا نشد.', { status: 404, code: 'NOT_FOUND', nextStep: 'صفحهٔ مالی را تازه‌سازی کنید و دوباره بررسی کنید.' });

    return NextResponse.json({
      ok: true,
      status: row.status,
      amount: Number(row.amount),
      gatewayStatus: row.gatewayStatus ?? null,
      createdAt: row.createdAt,
    });
  } catch (e) {
    paymentLog.error('payment_status_failed', { ref, error: String((e as Error)?.message ?? e) });
    return fail('بررسی وضعیت پرداخت در حال حاضر ممکن نیست.', { status: 500, code: 'INTERNAL', nextStep: 'چند لحظه بعد دوباره تلاش کنید. اگر مشکل ادامه داشت با امور مالی تماس بگیرید.' });
  }
}
