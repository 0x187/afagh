import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { assertSameOrigin } from '@/lib/security';
import { getSetting } from '@/lib/settings';
import { clientIp, guardedRateLimit } from '@/lib/rateLimit';
import { appendAudit } from '@/lib/audit';
import { db } from '@/db';
import { createLogger } from '@/lib/logger';
import { finalizeExpiredAttempts } from '@/lib/online-exam-attempt-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = createLogger({ mod: 'cron.online-exam-finalize' });
const ACTION = 'CRON_EXAM_FINALIZE';

/**
 * خاتمهٔ خودکار تلاش‌های سررسیدشدهٔ آزمون آنلاین.
 *
 * تلاشِ IN_PROGRESS که `expiresAt + مهلت شبکه` آن گذشته باشد، با دلیل TIMEOUT
 * نهایی و تصحیح می‌شود (پاسخ‌های ذخیره‌شده تا پایان مهلت نمره می‌گیرند؛
 * سؤال بی‌پاسخِ عینی صفر و تشریحی به صف تصحیح دستی می‌رود).
 *
 * چرا cron و نه فقط «خاتمهٔ تنبل»: اگر دانشجو دیگر صفحه را باز نکند، هیچ
 * مسیر خواندنی‌ای نهایی‌اش نمی‌کند؛ پایش زندهٔ استاد و گزارش‌ها باید بسته شود.
 *
 * زمان‌بند: کانتینر `scheduler` (`deploy/scheduler.sh`) — بازهٔ
 * `EXAM_FINALIZE_INTERVAL_MIN` (پیش‌فرض ۵ دقیقه). اجرای دستی:
 *   curl -fsS -X POST -H "x-cron-secret: ***" http://localhost:8080/api/cron/online-exam-finalize
 *
 * احراز هویت ماشین‌به‌ماشین با ONLINE_EXAM_FINALIZE_CRON_SECRET (fail-closed).
 */
function secretMatches(header: string | null, expected: string): boolean {
  const provided = header?.trim() ?? '';
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

async function authorize(req: NextRequest): Promise<NextResponse | null> {
  const rl = await guardedRateLimit(`cron:exam-finalize:${await clientIp()}`, 60, 60);
  if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error }, { status: 429 });

  const secret = (await getSetting('ONLINE_EXAM_FINALIZE_CRON_SECRET')).trim();
  if (!secret) {
    log.warn('cron_secret_missing', { action: ACTION, hint: 'ONLINE_EXAM_FINALIZE_CRON_SECRET تنظیم نشده (fail-closed).' });
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز است. کلید کرون معتبر نیست.' }, { status: 401 });
  }
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) {
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز است. کلید کرون معتبر نیست.' }, { status: 401 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  // فقط وضعیت خواندنی (بدون اجرا) — کار واقعی فقط با POST انجام می‌شود.
  const denied = await authorize(req);
  if (denied) return denied;
  return NextResponse.json({ ok: true, action: ACTION, hint: 'POST برای اجرای خاتمهٔ خودکار' });
}

export async function POST(req: NextRequest) {
  const csrf = assertSameOrigin(req);
  if (csrf) return csrf;
  const denied = await authorize(req);
  if (denied) return denied;

  try {
    const started = Date.now();
    const out = await finalizeExpiredAttempts({ limit: 200 });
    const durationMs = Date.now() - started;
    if (out.finalized > 0) {
      log.info('expired_attempts_finalized', { finalized: out.finalized, checked: out.checked, durationMs });
    }
    try {
      await db.transaction(async (tx) => {
        await appendAudit(tx, {
          actorUserId: null, action: ACTION, entityType: 'cron',
          details: JSON.stringify({ ...out, durationMs }),
        });
      });
    } catch (e) {
      log.warn('cron_audit_failed', { action: ACTION, error: (e as Error)?.message });
    }
    return NextResponse.json({ ok: true, action: ACTION, ...out, durationMs });
  } catch (e) {
    log.error('finalize_failed', { err: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ ok: false, error: 'خاتمهٔ خودکار ناموفق بود.' }, { status: 500 });
  }
}
