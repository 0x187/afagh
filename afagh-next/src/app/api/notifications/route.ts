import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { notifications, user_notification_prefs } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { z } from 'zod';
import { parseJsonBody } from '@/lib/api-validation';

const notificationBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read-all') }).loose(),
  z.object({ action: z.literal('read'), id: z.coerce.number().finite().positive() }).loose(),
  z.object({ action: z.literal('pref'), examEvents: z.boolean() }).loose(),
]);

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Shared notification center API (student + professor).
 * GET  -> latest notifications + unread count + examEvents pref (scoped to current user)
 * POST -> mark-all-read | mark-one-read (id owned by user) | update examEvents pref
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: 'برای مشاهده اعلان‌ها باید وارد سامانه شوید.' }, { status: 401 });
  }
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, user.id))
      .orderBy(desc(notifications.id))
      .limit(30);

    const [unreadRow] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, 0)));

    const [pref] = await db
      .select({ examEvents: user_notification_prefs.examEvents })
      .from(user_notification_prefs)
      .where(eq(user_notification_prefs.userId, user.id))
      .limit(1);

    return NextResponse.json({
      ok: true,
      items: rows.map((r) => {
        let text = '';
        try {
          text = (JSON.parse(r.payload ?? '{}') as { text?: string }).text ?? '';
        } catch {
          /* payload may be plain/invalid */
        }
        return {
          id: r.id,
          eventCode: r.eventCode,
          text,
          isRead: (r.isRead ?? 0) === 1,
          createdAt: r.createdAt ? r.createdAt.toISOString() : null,
        };
      }),
      unread: unreadRow?.c ?? 0,
      examEvents: pref ? pref.examEvents !== 0 : true,
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'خواندن اعلان‌ها ناموفق بود.' }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: 'برای تغییر اعلان‌ها باید وارد سامانه شوید.' }, { status: 401 });
  }
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const parsed = await parseJsonBody(req, notificationBodySchema, {
      message: 'درخواست نامعتبر است.',
    });
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    if (body.action === 'read-all') {
      await db
        .update(notifications)
        .set({ isRead: 1 })
        .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, 0)));
    } else if (body.action === 'read') {
      const id = Number(body.id);
      if (!Number.isFinite(id) || id <= 0) {
        return NextResponse.json({ ok: false, error: 'شناسه اعلان نامعتبر است.' }, { status: 400 });
      }
      // Scoped by userId so a user cannot mark another user's notification.
      await db
        .update(notifications)
        .set({ isRead: 1 })
        .where(and(eq(notifications.userId, user.id), eq(notifications.id, id)));
    } else if (body.action === 'pref') {
      const examEvents = body.examEvents === false ? 0 : 1;
      await db
        .insert(user_notification_prefs)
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
    return NextResponse.json({ ok: false, error: 'ثبت تغییر اعلان‌ها ناموفق بود.' }, { status: 400 });
  }
}
