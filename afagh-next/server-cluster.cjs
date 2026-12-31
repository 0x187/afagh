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
 *  بودجهٔ اتصالات (B-P1-5):
 *    • پیش‌فرض ورکرها = min( cpus , 8 ) [AFAGH_WEB_CONCURRENCY]
 *    • بودجهٔ استخرها = ۶۴ اتصال اصلی + ۲۴ اتصال RLS = ۸۸ (تقسیم بر ورکرها)
 *    • ذخیرهٔ لازم برای migrator / psql / backup-db / DR drill ≈ ۵–۱۰ اتصال
 *      ⇒ PostgreSQL با max_connections ≥ ۱۰۰ تنظیم شود (پیش‌فرض ۱۰۰ کف است).
 *    • AFAGH_DB_POOL_MAX و AFAGH_RLS_POOL_MAX هرگز نباید از بودجهٔ بالا تجاوز کنند.
 *
 *  متغیرها و بازیابی اپراتوری:
 *    AFAGH_WEB_CONCURRENCY        تعداد ورکرها (پیش‌فرض: min(هسته‌ها، ۸))
 *    AFAGH_DB_POOL_MAX            سقف استخر اصلی (پیش‌فرض: سهم از بودجهٔ ۶۴)
 *    AFAGH_RLS_POOL_MAX           سقف استخر RLS (پیش‌فرض: سهم از بودجهٔ ۲۴)
 *    ALERT_WEBHOOK_URL            در crash-loop یک POSTJSON تک‌باره (۳s timeout، non-blocking)
 *    AFAGH_CPU_PROF_INTERVAL_MIN  پروفیل‌گیری دوره‌ای V8 در ورکر (>0؛ پیش‌فرض ۰=خاموش)
 *    /tmp/afagh-cpuprof.enable    پرچم --cpu-prof قدیمی (همان رفتار حفظ شده)
 *    SIGUSR2 به primary           ری‌ست شمارندهٔ crash-loop + fork ورکرهای گم‌شده
 *    /tmp/afagh-cluster-status.json  وضعیت اتمیک: ok | degraded_crash_loop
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
  const STATUS_FILE = '/tmp/afagh-cluster-status.json';

  /** نوشتن اتمیک وضعیت خوشه برای probe/اپراتور (replace اتمیک با rename) */
  function writeClusterStatus(status) {
    try {
      const tmp = `${STATUS_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({
          status,
          pid: process.pid,
          workers,
          alive: Object.keys(cluster.workers || {}).length,
          rapid,
          at: new Date().toISOString(),
        }) + '\n',
      );
      fs.renameSync(tmp, STATUS_FILE);
    } catch { /* دیسک فقط خواندنی باشد — وضعیت‌نویسی نباید primary را بکشد */ }
  }

  /** هشدار ساختاریافتهٔ crash-loop + webhook اختیاری (/fire-and-forget) */
  function alertCrashLoop(detail) {
    const line = JSON.stringify({
      level: 'error',
      event: 'cluster_crash_loop',
      pid: process.pid,
      workers,
      rapid,
      ...detail,
      at: new Date().toISOString(),
    });
    console.error(line);
    const url = String(process.env.ALERT_WEBHOOK_URL || '').trim();
    if (url) {
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 3000);
        timer.unref?.();
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: line,
          signal: ac.signal,
        }).catch(() => {}); // non-blocking: قطعی وب‌هوک هرگز primary را متوقف نمی‌کند
      } catch { /* URL نامعتبر */ }
    }
  }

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
  writeClusterStatus('ok');

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    const lifespan = Date.now() - (worker.__startedAt || 0);
    rapid = lifespan < 10_000 ? rapid + 1 : 0;
    if (rapid > 12) {
      alertCrashLoop({ message: 'خروج‌های سریع پیاپی — ری‌استارت متوقف شد تا حلقهٔ crash-loop رخ ندهد', lastCode: code, lastSignal: signal, lastLifespanMs: lifespan });
      writeClusterStatus('degraded_crash_loop');
      return;
    }
    const delay = Math.min(5_000, 250 * rapid);
    console.warn(
      `[cluster] worker ${worker.process.pid} exited code=${code} signal=${signal} — restart in ${delay}ms`,
    );
    setTimeout(spawn, delay);
  });

  // بازیابی اپراتوری: SIGUSR2 به primary شمارندهٔ crash-loop را صفر کرده و
  // ورکرهای گم‌شده را دوباره fork می‌کند (پس از رفع علتِ کرش، بدون ری‌استارت کانتینر).
  //   docker compose exec -T app kill -USR2 1
  process.on('SIGUSR2', () => {
    if (shuttingDown) return;
    rapid = 0;
    const alive = Object.keys(cluster.workers || {}).length;
    const missing = Math.max(0, workers - alive);
    console.warn(`[cluster] SIGUSR2 operator recovery — rapid=0, alive=${alive}, respawning ${missing}`);
    for (let i = 0; i < missing; i++) spawn();
    writeClusterStatus('ok');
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

  // 🔬 پروفیل‌گیری دوره‌ای اختیاری (B-P1-5): AFAGH_CPU_PROF_INTERVAL_MIN > 0
  //    هر N دقیقه ۱۰ ثانیه از V8 CPU را در /tmp/prof/*.cpuprofile می‌نویسد.
  //    کاملاً best-effort و non-crashing؛ پیش‌فرض ۰ = خاموش (هیچ اضافه‌باری).
  const profMin = Number(process.env.AFAGH_CPU_PROF_INTERVAL_MIN || 0);
  if (Number.isFinite(profMin) && profMin > 0) {
    try {
      const inspector = require('node:inspector');
      const dir = '/tmp/prof';
      const periodMs = Math.max(1, Math.floor(profMin)) * 60_000;
      const durationMs = 10_000;
      const capture = () => {
        try {
          const session = new inspector.Session();
          session.on('error', () => {});
          session.connect();
          session.post('Profiler.enable', () => {
            session.post('Profiler.start', () => {
              const stopTimer = setTimeout(() => {
                session.post('Profiler.stop', (err, res) => {
                  try {
                    if (!err && res && res.profile) {
                      fs.mkdirSync(dir, { recursive: true });
                      const file = `${dir}/cpuprof-${process.pid}-${Date.now()}.cpuprofile`;
                      fs.writeFileSync(file, JSON.stringify(res.profile));
                      console.log(`[cluster] periodic cpu-prof saved ${file}`);
                    }
                  } catch { /* نوشتن پروفایل بحرانی نیست */ }
                  try { session.disconnect(); } catch {}
                });
              }, durationMs);
              stopTimer.unref?.();
            });
          });
        } catch { /* Profiler در دسترس نباشد — ورکر به کارش ادامه می‌دهد */ }
      };
      const timer = setInterval(capture, periodMs);
      timer.unref?.();
      console.log(`[cluster] periodic cpu-prof ENABLED every ${profMin} min → ${dir}`);
    } catch { /* راه‌اندازی ناموفق — بی‌اثر */ }
  }
  require('./server.js');
}
