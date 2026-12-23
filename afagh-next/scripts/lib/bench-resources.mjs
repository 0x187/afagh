/**
 * نمونه‌گیر منابع فرآیند — RSS، heap، GC و تأخیر event loop.
 *
 * چرا: زمان پاسخ تنها بُعد رگرسیون نیست؛ یک کش بی‌رویه یا buffer بزرگ می‌تواند
 * latency را ثابت نگه دارد ولی حافظه را چند برابر کند.
 *
 * استفاده:
 *   const sampler = startResourceSampler();
 *   ... کار ...
 *   const stats = sampler.stop();
 *
 * هیچ وابستگی بیرونی ندارد و اگر PerformanceObserver از نوع gc در دسترس نباشد،
 * با صفر پر می‌شود (به‌جای شکست).
 */
import { PerformanceObserver, performance } from 'node:perf_hooks';

const MB = 1024 * 1024;

export function startResourceSampler({ intervalMs = 50 } = {}) {
  const startedAt = performance.now();
  const rss = [];
  const heapUsed = [];
  let gcMs = 0;
  let gcCount = 0;
  let lagMaxMs = 0;
  let lastTick = performance.now();

  let observer = null;
  try {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        gcMs += entry.duration ?? 0;
        gcCount += 1;
      }
    });
    observer.observe({ entryTypes: ['gc'] });
  } catch {
    observer = null;
  }

  const sample = () => {
    const mem = process.memoryUsage();
    rss.push(mem.rss);
    heapUsed.push(mem.heapUsed);

    // تأخیر event loop: اختلاف زمان واقعی و زمان انتظار تایمر.
    const now = performance.now();
    const drift = now - lastTick - intervalMs;
    if (drift > lagMaxMs) lagMaxMs = drift;
    lastTick = now;
  };

  sample();
  const timer = setInterval(sample, intervalMs);
  timer.unref?.();

  return {
    stop() {
      clearInterval(timer);
      sample();
      observer?.disconnect();
      const durationMs = performance.now() - startedAt;
      const maxOf = (values) => (values.length ? Math.max(...values) : 0);
      return {
        durationMs,
        peakRssMB: maxOf(rss) / MB,
        peakHeapUsedMB: maxOf(heapUsed) / MB,
        heapUsedDeltaMB: (heapUsed[heapUsed.length - 1] - heapUsed[0]) / MB,
        gcMs,
        gcCount,
        eventLoopLagMaxMs: Math.max(0, lagMaxMs),
        samples: rss.length,
      };
    },
  };
}
