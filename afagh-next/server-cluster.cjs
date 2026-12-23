#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  راه‌انداز چند-پروسه‌ای (Node cluster) برای Next.js standalone
 *
 *  چرا؟ Next.js یک event loop تک‌رشته‌ای دارد؛ روی سرور آزمون آنلاین هر
 *  درخواست runtime حدود ۱۳–۲۲ms CPU می‌خورد (drizzle + اورهد app-route)،
 *  یعنی سقف یک پروسه ~۵۰–۷۰ rps در حالی که ۲۰۰۰ دانشجوی هم‌زمان ~۲۰۰ rps
 *  تقاضا می‌سازند. با fork کردن چند ورکر، هر هسته یک event loop مستقل
 *  می‌گیرد و ظرفیت تقریباً خطی بالا می‌رود.
 *
 *  چرا داخل خود کانتینر (نه چند رپلیکا)؟ داکر-پروکسی/پورت واحد و healthcheck
 *  دست‌نخورده می‌ماند؛ مسیر استقرار همان `make up` است و سرویس جدیدی لازم نیست.
 *
 *  ⚠ سازگاری singletonها: قفل‌ها/محدودیت‌ها (rate-limit، session-lock،
 *  صف پیام‌رسان) روی Redis هستند و زنجیرهٔ audit در DB با advisory-lock؛ پس
 *  چند-پروسه‌ای بودن آن‌ها را نمی‌شکند. کش‌های درون‌حافظه‌ای فقط per-worker
 *  می‌شوند (همان رفتار، بدون هم‌سانیِ فوری بین ورکرها).
 *
 *  متغیرها:
 *    AFAGH_WEB_CONCURRENCY  تعداد ورکرها (پیش‌فرض: min(هسته‌ها، ۶))
 *    AFAGH_DB_POOL_MAX      سقف استخر اصلی هر ورکر (پیش‌فرض: سهم از بودجهٔ ۴۸)
 *    AFAGH_RLS_POOL_MAX     سقف استخر RLS هر ورکر (پیش‌فرض: سهم از بودجهٔ ۲۴)
 * ════════════════════════════════════════════════════════════════════════
 */
'use strict';

const cluster = require('node:cluster');
const fs = require('node:fs');
const os = require('node:os');

const cpus =
  (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length) || 1;

/** پیش‌فرض خودکار: تا ۸ ورکر (۸ هسته؛ کاشت کش نشست هزینهٔ هر درخواست را کوتاه کرده،
 *  هستهٔ آزاد به event loop بیشتر تبدیل میشود). */
const AUTO_WORKERS = Math.max(1, Math.min(cpus, 8));

function resolveWorkers() {
  const raw = String(process.env.AFAGH_WEB_CONCURRENCY ?? '').trim();
  if (!raw || raw === 'auto') return AUTO_WORKERS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return AUTO_WORKERS;
  // بیشتر از ۲× هسته فقط context-switch اضافه می‌کند.
  return Math.max(1, Math.min(Math.floor(n), cpus * 2));
}

if (cluster.isPrimary) {
  const workers = resolveWorkers();

  // سهم هر ورکر از اتصال‌های Postgres — مجموع نباید به max_connections نزدیک شود.
  // (مقدار صریح در ENV همیشه برنده است؛ پیش‌فرض db/index.ts همان ۲۰/۱۰ قبلی است.)
  // بودجه: ۶۴ اصلی + ۲۴ RLS = ۸۸ < ۱۰۰ (با ۸ ورکر: ۸ + ۳ برای هر ورکر).
  if (!String(process.env.AFAGH_DB_POOL_MAX ?? '').trim()) {
    process.env.AFAGH_DB_POOL_MAX = String(Math.max(4, Math.floor(64 / workers)));
  }
  if (!String(process.env.AFAGH_RLS_POOL_MAX ?? '').trim()) {
    process.env.AFAGH_RLS_POOL_MAX = String(Math.max(3, Math.floor(24 / workers)));
  }

  console.log(
    `[cluster] primary pid=${process.pid} workers=${workers} cpus=${cpus} ` +
      `dbPool=${process.env.AFAGH_DB_POOL_MAX} rlsPool=${process.env.AFAGH_RLS_POOL_MAX}`,
  );

  let shuttingDown = false;
  let rapid = 0; // مرگ‌های سریع پیاپی (جلوگیری از حلقهٔ ری‌استارت)

  const spawn = () => {
    const w = cluster.fork();
    w.__startedAt = Date.now();
    return w;
  };

  // 🔬 دیاگ CPU: اگر فایلِ پرچم /tmp/afagh-cpuprof.enable داخل کانتینر باشد،
  //    ورکرها با V8 profiler (--cpu-prof) بالا میآیند و هنگام خروجِ مرتب،
  //    پروفایل در /tmp/prof نوشته میشود (docker cp بیرون بکشید و تحلیل کنید).
  //    روش: touch flag → docker compose restart app → بار بدهید → kill ورکرها.
  if (fs.existsSync('/tmp/afagh-cpuprof.enable')) {
    cluster.setupMaster({
      execArgv: [...process.execArgv, '--cpu-prof', '--cpu-prof-dir=/tmp/prof', '--cpu-prof-interval=500'],
    });
    console.log('[cluster] cpu-prof ENABLED — profiles will land in /tmp/prof on worker exit');
  }

  for (let i = 0; i < workers; i++) spawn();

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    const lifespan = Date.now() - (worker.__startedAt || 0);
    rapid = lifespan < 10_000 ? rapid + 1 : 0;
    if (rapid > 12) {
      console.error(
        '[cluster] خروج‌های سریع پیاپی — ری‌استارت متوقف شد تا حلقهٔ crash-loop رخ ندهد',
      );
      return;
    }
    const delay = Math.min(5_000, 250 * rapid);
    console.warn(
      `[cluster] worker ${worker.process.pid} exited code=${code} signal=${signal} — restart in ${delay}ms`,
    );
    setTimeout(spawn, delay);
  });

  const shutdown = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[cluster] ${sig} → graceful shutdown`);
    for (const w of Object.values(cluster.workers || {})) {
      try {
        w?.process.kill('SIGTERM');
      } catch {
        /* ورکر از قبل مرده — ادامه */
      }
    }
    const hard = setTimeout(() => process.exit(0), 15_000);
    hard.unref?.();
    // وقتی همهٔ ورکرها خارج شوند، primary بدون کار می‌ماند و خودش پایان می‌یابد.
    cluster.on('exit', () => {
      if (!Object.keys(cluster.workers || {}).length) process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
} else {
  // هر ورکر همان سرور standalone Next را بالا می‌آورد؛ پورت مشترک را
  // primary به‌صورت round-robin بین ورکرها پخش می‌کند.
  // 🔬 تضمین خروجِ مرتب برای نوشتنِ پروفایل --cpu-prof (وقتی پرچم فعال است).
  if (fs.existsSync('/tmp/afagh-cpuprof.enable')) {
    process.on('SIGTERM', () => process.exit(0));
    process.on('SIGINT', () => process.exit(0));
  }
  require('./server.js');
}
