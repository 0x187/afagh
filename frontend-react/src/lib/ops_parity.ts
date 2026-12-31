// ═══ Cluster 10 parity: RUM collector (port of lib/rum/collector.ts) ═══
//
// Field metrics LCP/INP/CLS, opt-in only (VITE_RUM_ENABLED=1, mirroring
// NEXT_PUBLIC_RUM_ENABLED), anonymous by construction: route pattern with
// numeric/UUID/token segments replaced by :id and no query string, rounded
// numbers, a mobile boolean, a timestamp. No user/session/IP/page text.
// Samples go to the existing Go telemetry endpoint POST /api/v2/perf
// (strict-schema, 204-always). Wiring: mount <RumCollector/> once in App.

const FLUSH_INTERVAL_MS = 30_000;
const MOBILE_MAX_WIDTH = 768;
const NUMERIC_SEGMENT = /^\d+$/;
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_SEGMENT = /^[A-Za-z0-9_-]{16,}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9._~-]+$/;

export type RumSample = {
  route: string;
  lcp?: number;
  cls?: number;
  inp?: number;
  mobile: boolean;
  ts: number;
};

/** Route pattern with every identifier-like segment collapsed to :id. */
export function normalizeRumRoute(pathname: string): string {
  const path = String(pathname ?? '').split(/[?#]/)[0] ?? '';
  const parts = path.split('/').map((segment) => {
    if (segment === '') return segment;
    if (NUMERIC_SEGMENT.test(segment) || UUID_SEGMENT.test(segment) || TOKEN_SEGMENT.test(segment)) {
      return ':id';
    }
    if (!SAFE_SEGMENT.test(segment)) return ':seg';
    return segment;
  });
  const out = parts.join('/') || '/';
  return out.length > 200 ? out.slice(0, 200) : out;
}

export function buildRumSample(input: {
  pathname: string;
  width: number;
  lcp: number | null;
  cls: number | null;
  inp: number | null;
  ts: number;
}): RumSample {
  const sample: RumSample = {
    route: normalizeRumRoute(input.pathname),
    mobile: input.width <= MOBILE_MAX_WIDTH,
    ts: input.ts,
  };
  if (input.lcp !== null && Number.isFinite(input.lcp)) sample.lcp = Math.round(input.lcp);
  if (input.cls !== null && Number.isFinite(input.cls)) sample.cls = Math.round(input.cls * 1000) / 1000;
  if (input.inp !== null && Number.isFinite(input.inp)) sample.inp = Math.round(input.inp);
  return sample;
}

export function rumEnabled(): boolean {
  return import.meta.env.VITE_RUM_ENABLED === '1';
}

let initialized = false;

type LayoutShiftEntry = PerformanceEntry & { value: number; hadRecentInput: boolean };
type LcpEntry = PerformanceEntry & { renderTime?: number; loadTime?: number };
type LongTaskEntry = PerformanceEntry & { duration: number };

/** Idempotent; returns cleanup. No-op unless explicitly enabled. */
export function initRum(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (!rumEnabled()) return () => {};
  if (initialized) return () => {};
  initialized = true;

  let lcp: number | null = null;
  let cls = 0;
  let inp: number | null = null;

  const supported = (() => {
    try {
      return new Set(PerformanceObserver.supportedEntryTypes ?? []);
    } catch {
      return new Set<string>();
    }
  })();

  const observers: PerformanceObserver[] = [];
  const observe = (type: string, handler: (entry: PerformanceEntry) => void) => {
    if (!supported.has(type)) return;
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) handler(entry);
      });
      observer.observe({ type, buffered: true });
      observers.push(observer);
    } catch {
      // Unsupported entry type — silently skip.
    }
  };

  observe('largest-contentful-paint', (entry) => {
    const e = entry as LcpEntry;
    const value = e.renderTime ?? e.loadTime ?? e.startTime;
    if (Number.isFinite(value)) lcp = Math.max(lcp ?? 0, value);
  });
  observe('layout-shift', (entry) => {
    const shift = entry as LayoutShiftEntry;
    if (shift.hadRecentInput) return;
    if (Number.isFinite(shift.value)) cls += shift.value;
  });
  observe('longtask', (entry) => {
    const task = entry as LongTaskEntry;
    if (!Number.isFinite(task.duration)) return;
    inp = Math.max(inp ?? 0, task.duration);
  });

  const flush = () => {
    try {
      const sample = buildRumSample({
        pathname: window.location.pathname,
        width: window.innerWidth,
        lcp,
        cls,
        inp,
        ts: Date.now(),
      });
      const blob = new Blob([JSON.stringify(sample)], { type: 'application/json' });
      navigator.sendBeacon('/api/v2/perf', blob);
    } catch {
      // Reporting must never affect the user experience.
    }
  };

  const timer = setInterval(flush, FLUSH_INTERVAL_MS);
  window.addEventListener('pagehide', flush);

  return () => {
    initialized = false;
    clearInterval(timer);
    window.removeEventListener('pagehide', flush);
    for (const observer of observers) {
      try {
        observer.disconnect();
      } catch {
        // ignore
      }
    }
  };
}
