import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { notifications, user_notification_prefs } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * P1-E3 گزارش UX: مرکز اعلان دانشجو.
 * GET  — آخرین ۳۰ اعلان + تعداد نخوانده + ترجیح «اعلان رویدادهای آزمون».
 * POST — خواندن (تکی/همه) یا تغییر ترجیح اعلان آزمون.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'برای دیدن اعلانها باید وارد سامانه شوید.' }, { status: 401 });
  try {
    const rows = await db.select()
      .from(notifications)
      .where(eq(notifications.userId, user.id))
      .orderBy(desc(notifications.id))
      .limit(30);
    const [unreadRow] = await db.select({ c: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, 0)));
    const [pref] = await db.select({ examEvents: user_notification_prefs.examEvents })
      .from(user_notification_prefs)
      .where(eq(user_notification_prefs.userId, user.id))
      .limit(1);
    return NextResponse.json({
      ok: true,
      items: rows.map(r => {
        let text = '';
        try { text = (JSON.parse(r.payload ?? '{}') as { text?: string }).text ?? ''; } catch { /* payload آزاد */ }
        return {
          id: r.id,
          eventCode: r.eventCode,
          text,
          isRead: (r.isRead ?? 0) === 1,
          createdAt: r.createdAt ? r.createdAt.toISOString() : null,
        };
      }),
      unread: unreadRow?.c ?? 0,
      examEvents: pref ? pref.examEvents !== 0 : true, // پیشفرض: فعال
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'خواندن اعلانها ناموفق بود.' }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, error: 'برای تغییر اعلانها باید وارد سامانه شوید.' }, { status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;
  try {
    const body = await req.json() as { action?: string; id?: number; examEvents?: boolean };
    if (body.action === 'read-all') {
      await db.update(notifications)
        .set({ isRead: 1 })
        .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, 0)));
    } else if (body.action === 'read' && Number.isFinite(Number(body.id))) {
      await db.update(notifications)
        .set({ isRead: 1 })
        .where(and(eq(notifications.userId, user.id), eq(notifications.id, Number(body.id))));
    } else if (body.action === 'pref') {
      const examEvents = body.examEvents === false ? 0 : 1;
      await db.insert(user_notification_prefs)
        .values({ userId: user.id, examEvents, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: user_notification_prefs.userId,
          set: { examEvents, updatedAt: new Date() },
        });
    } else {
      return NextResponse.json({ ok: false, error: 'درخواست نامعتبر است.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: 'ثبت تغییر اعلانها ناموفق بود.' }, { status: 400 });
  }
}
