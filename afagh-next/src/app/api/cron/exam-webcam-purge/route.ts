import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { assertSameOrigin } from '@/lib/security';
import { getSetting } from '@/lib/settings';
import { clientIp, guardedRateLimit } from '@/lib/rateLimit';
import { db } from '@/db';
import { appendAudit } from '@/lib/audit';
import { createLogger } from '@/lib/logger';
import { purgeExpiredWebcamShots } from '@/lib/online-exam-proctor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = createLogger({ mod: 'cron.exam-webcam-purge' });
const ACTION = 'CRON_EXAM_WEBCAM_PURGE';

/**
 * پاک‌سازی تصاویر وب‌کم پس از مهلت نگهداری (پیش‌فرض ۳۰ روز).
 *
 * چرا cron و نه «حذف تنبل هنگام خواندن»: تعهد سند §۷ «حذف خودکار پس از مهلت»
 * است؛ اگر کسی تصاویر را نخواند، باز هم باید پاک شوند. ردیف در DB می‌ماند با
 * `deletedAt` تا حسابرسی بتواند ثابت کند حذف انجام شده.
 *
 * زمان‌بند: کانتینر `scheduler` (`deploy/scheduler.sh`) — نه crontab سیستمی.
 * بازه از `EXAM_WEBCAM_PURGE_INTERVAL_MIN` (پیش‌فرض ۶۰ دقیقه = ساعتی یک‌بار)؛
 * کلید از `/secrets/cron.env` خوانده می‌شود (seed-base می‌سازد).
 * اجرای دستی:
 *   curl -fsS -X POST -H "x-cron-secret: ***" http://localhost:8080/api/cron/exam-webcam-purge
 *
 * احراز هویت ماشین‌به‌ماشین با EXAM_WEBCAM_CRON_SECRET (fail-closed).
 */
function secretMatches(header: string | null, expected: string): boolean {
  const provided = header?.trim() ?? '';
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

async function authorize(req: NextRequest): Promise<NextResponse | null> {
  const rl = await guardedRateLimit(`cron:exam-webcam:${await clientIp()}`, 20, 60);
  if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error }, { status: 429 });

  const secret = (await getSetting('EXAM_WEBCAM_CRON_SECRET')).trim();
  if (!secret) {
    log.warn('cron_secret_missing', { action: ACTION, hint: 'EXAM_WEBCAM_CRON_SECRET تنظیم نشده (fail-closed).' });
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز است. کلید کرون معتبر نیست.' }, { status: 401 });
  }
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) {
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز است. کلید کرون معتبر نیست.' }, { status: 401 });
  }
  return null;
}

export async function POST(req: NextRequest) {
  const csrf = assertSameOrigin(req);
  if (csrf) return csrf;
  const denied = await authorize(req);
  if (denied) return denied;

  const started = Date.now();
  try {
    // هر اجرا تا سقف ۲۰۰۰ ردیف را در دسته‌های ۲۰۰تایی پاک می‌کند (عقب‌ماندگی انبار جمع نمی‌شود).
    const result = await purgeExpiredWebcamShots();
    const durationMs = Date.now() - started;
    log.info('cron_exam_webcam_purge_done', { ...result, durationMs });

    try {
      await db.transaction(async (tx) => {
        await appendAudit(tx, {
          actorUserId: null, action: ACTION, entityType: 'cron',
          details: JSON.stringify({ ...result, durationMs }),
        });
      });
    } catch (e) {
      log.warn('cron_audit_failed', { action: ACTION, error: (e as Error)?.message });
    }

    return NextResponse.json({ ...result, durationMs });
  } catch (e) {
    log.error('cron_exam_webcam_purge_failed', { error: (e as Error)?.message });
    return NextResponse.json({ ok: false, error: 'پاک‌سازی تصاویر وب‌کم ناموفق بود.' }, { status: 500 });
  }
}
