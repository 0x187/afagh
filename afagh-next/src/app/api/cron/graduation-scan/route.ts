import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getNumber, getSetting, saveSettings } from '@/lib/settings';
import { assertSameOrigin } from '@/lib/security';
import { runGraduationScan } from '@/lib/graduation-engine';
import {
  gradScanSlotDate, isInScanWindow, normalizeScanStatusFilter, parseHHMM, tehranMinutesOfDay,
  type GraduationScanStatusFilter,
} from '@/lib/graduation-scan-schedule';
import { createLogger } from '@/lib/logger';
import { clientIp, guardedRateLimit } from '@/lib/rateLimit';
import { db } from '@/db';
import { appendAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const log = createLogger({ mod: 'cron.graduation' });
const ACTION = 'CRON_GRADUATION_SCAN';

// پویش زمان‌بندی‌شدهٔ فارغ‌التحصیلی.
// فراخوانی فقط ماشین‌به‌ماشین: هدر x-cron-secret برابر تنظیم GRADUATION_SCAN_CRON_SECRET.
// نمونهٔ crontab:  0 3 * * * curl -fsS -X POST -H "x-cron-secret: ***" http://localhost:8080/api/cron/graduation-scan
// GET فقط وضعیت است (بدون هیچ اثر جانبی)؛ اجرای واقعی فقط با POST.
// مقایسهٔ هدر با کلید ثابت‌زمان است (الگوی checkWebhookSecret در /api/telegram/webhook).
function secretMatches(header: string | null, expected: string): boolean {
  const provided = header?.trim() ?? '';
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

async function authorize(req: NextRequest): Promise<{ ok: true; actorUserId: number | null } | { ok: false; res: NextResponse }> {
  const rl = await guardedRateLimit(`cron:grad:${await clientIp()}`, 30, 60);
  if (!rl.ok) return { ok: false, res: NextResponse.json({ ok: false, error: rl.error }, { status: 429 }) };
  const secret = (await getSetting('GRADUATION_SCAN_CRON_SECRET')).trim();
  if (!secret) {
    log.warn('cron_secret_missing', { action: ACTION, hint: 'GRADUATION_SCAN_CRON_SECRET تنظیم نشده (fail-closed).' });
    return { ok: false, res: NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز است. کلید کرون معتبر نیست.' }, { status: 401 }) };
  }
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) {
    return { ok: false, res: NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز است. کلید کرون معتبر نیست.' }, { status: 401 }) };
  }
  return { ok: true, actorUserId: null };
}

/** ثبت ممیزی فراخوان موفق — بهترین تلاش؛ خرابی ممیزی هرگز خودِ کرون را نمی‌خواباند. */
async function auditCron(actorUserId: number | null, details: Record<string, unknown>): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await appendAudit(tx, { actorUserId, action: ACTION, entityType: 'cron', details: JSON.stringify(details) });
    });
  } catch (e) {
    log.warn('cron_audit_failed', { action: ACTION, error: (e as Error)?.message });
  }
}

/**
 * دروازهٔ ساعت شبانه: scheduler هر GRAD_SCAN_INTERVAL_MIN (پیش‌فرض ۱۵ دقیقه) فقط «probe»
 * می‌زند و اجرای واقعی پویش فقط داخل پنجرهٔ [GRAD_SCAN_DAILY_AT, +35min) به وقت تهران
 * اتفاق می‌افتد؛ بیرون پنجره پاسخ موفقِ skipped برمی‌گردد تا scheduler آن را شکست نبیند
 * و حلقهٔ زمان‌بند با یک پویش ~۸ دقیقه‌ای در ساعات کاری قفل نشود.
 * `?force=1` (فراخوان دستی) دروازه را دور می‌زند. پیکربندی نامعتبر ساعت = fail-safe به اجرای عادی.
 */
type ScanGate =
  | { run: true; slotDate: string | null; at: string }
  | { run: false; reason: string; at: string; nowMin: number };

async function scheduledScanGate(force: boolean): Promise<ScanGate> {
  const at = (await getSetting('GRAD_SCAN_DAILY_AT')).trim() || '02:30';
  if (force) return { run: true, slotDate: null, at };
  const atMin = parseHHMM(at);
  if (atMin === null) return { run: true, slotDate: null, at };
  const now = new Date();
  const nowMin = tehranMinutesOfDay(now);
  if (!isInScanWindow(nowMin, atMin)) return { run: false, reason: 'outside_window', at, nowMin };
  return { run: true, slotDate: gradScanSlotDate(atMin, nowMin, now), at };
}

async function scanFiltersFromSettings(): Promise<{ status: GraduationScanStatusFilter; majorId?: number }> {
  const status = normalizeScanStatusFilter(await getSetting('GRAD_SCAN_FILTER_STATUS'));
  const majorIdNum = await getNumber('GRAD_SCAN_FILTER_MAJOR_ID', 0);
  const majorId = Number.isFinite(majorIdNum) && majorIdNum > 0 ? Math.floor(majorIdNum) : undefined;
  return { status, majorId };
}

export async function POST(req: NextRequest) {
  const _csrf = assertSameOrigin(req);
  if (_csrf) return _csrf;
  const auth = await authorize(req);
  if (!auth.ok) return auth.res;

  const started = Date.now();
  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const filters = await scanFiltersFromSettings();
    const gate = await scheduledScanGate(force);
    if (!gate.run) {
      log.info('cron_scan_skipped', { reason: gate.reason, at: gate.at, nowMin: gate.nowMin, filters });
      return NextResponse.json({ ok: true, skipped: true, reason: gate.reason, scheduledAt: gate.at, filters });
    }
    // جلوگیری از اجرای دوبارهٔ پویش سنگین در همان شب (probeهای متعدد داخل پنجره)
    if (gate.slotDate) {
      const lastRun = (await getSetting('GRAD_SCAN_LAST_RUN_DATE')).trim();
      if (lastRun === gate.slotDate) {
        log.info('cron_scan_skipped', { reason: 'already_ran_tonight', at: gate.at, slotDate: gate.slotDate, filters });
        return NextResponse.json({ ok: true, skipped: true, reason: 'already_ran_tonight', scheduledAt: gate.at, slotDate: gate.slotDate, filters });
      }
    }
    const result = await runGraduationScan({ force, ...filters });
    if (gate.slotDate) {
      await saveSettings({ GRAD_SCAN_LAST_RUN_DATE: gate.slotDate })
        .catch((e) => log.warn('cron_scan_slot_save_failed', { slotDate: gate.slotDate, error: (e as Error)?.message }));
    }
    const durationMs = Date.now() - started;
    log.info('cron_scan_done', { ...result, durationMs, filters });
    await auditCron(auth.actorUserId, { durationMs, ...result, filters });
    return NextResponse.json({ ok: true, durationMs, filters, ...result });
  } catch (e) {
    log.error('cron_scan_failed', { error: (e as Error)?.message });
    return NextResponse.json({ ok: false, error: 'پویش فارغ‌التحصیلی ناموفق بود؛ دوباره تلاش کنید.' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const _csrf = assertSameOrigin(req);
  if (_csrf) return _csrf;
  const auth = await authorize(req);
  if (!auth.ok) return auth.res;
  // فقط وضعیت — پویش اجرا نمی‌شود، هیچ پرونده‌ای باز/به‌روزرسانی نمی‌شود.
  const filters = await scanFiltersFromSettings();
  const scheduledAt = (await getSetting('GRAD_SCAN_DAILY_AT')).trim() || '02:30';
  log.info('cron_scan_status', { dryRun: true, filters, scheduledAt });
  return NextResponse.json({
    ok: true,
    dryRun: true,
    status: 'آماده',
    scheduledAt,
    filters,
    hint: 'اجرای واقعی پویش فقط با POST انجام می‌شود؛ اجرای زمان‌بندی‌شده فقط در پنجرهٔ شبانهٔ تنظیم‌شده است.',
  });
}
