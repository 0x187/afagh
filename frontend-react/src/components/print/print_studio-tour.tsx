// ═══ Role tour — port of components/tour/{RoleTour,TourOverlay,TourMenuItem,TourReplayButton} ═══
//
// First-visit guided tour per surface (admin/professor/student), once per
// TOUR_VERSION. Gates like Next: only the surface home path, ?tour=0 never,
// ?tour=1 / 'afagh:tour-replay' forces, stale-version banner or demo mode
// blocks, 6s initial delay. Overlay spotlights the step anchor
// (data-tour → fallback selector → bottom sheet when neither is visible).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { faDigits } from '@/lib/fa';
import {
  HOME_PATH, TOUR_STEPS, readTourState, surfaceForRoles, writeTourState,
  type Surface, type TourStep,
} from '@/lib/print_studio-tour';

export type { Surface };
export { surfaceForRoles };

const START_DELAY_MS = 6000;
const hasStaleBanner = () => !!document.querySelector('[data-version-stale]');

function findAnchor(step: TourStep): HTMLElement | null {
  for (const sel of [step.anchor, step.fallback]) {
    if (!sel) continue;
    for (const part of sel.split(',')) {
      const el = document.querySelector<HTMLElement>(part.trim());
      if (el && el.offsetParent !== null) return el;
    }
  }
  return null;
}

export function TourOverlay({ step, index, total, onNext, onPrev, onSkip }: {
  step: TourStep; index: number; total: number;
  onNext: () => void; onPrev: () => void; onSkip: () => void;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const update = () => {
      const el = findAnchor(step);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setRect(el.getBoundingClientRect());
      } else setRect(null);
    };
    update();
    const t = setTimeout(update, 350);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    nextRef.current?.focus();
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSkip();
      if (e.key === 'ArrowLeft') onNext(); // RTL: چپ = بعدی
      if (e.key === 'ArrowRight') onPrev();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onNext, onPrev, onSkip]);

  const cardStyle: React.CSSProperties = rect
    ? {
        position: 'fixed',
        top: step.placement === 'top'
          ? Math.max(12, rect.top - 210)
          : Math.min(window.innerHeight - 220, rect.bottom + 12),
        insetInlineStart: Math.max(12, Math.min(window.innerWidth - 332, rect.left)),
        width: 'min(92vw, 320px)',
      }
    : { position: 'fixed', bottom: 16, insetInline: 16, marginInline: 'auto', width: 'min(92vw, 420px)' };

  return (
    <div className="fixed inset-0 z-[95] print:hidden" role="dialog" aria-modal="true" aria-label={`تور راهنما — ${step.title}`}>
      <div className="absolute inset-0 bg-slate-950/60" onClick={onSkip} aria-hidden />
      {rect && (
        <div aria-hidden className="pointer-events-none fixed rounded-xl border-2 border-amber-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.55)]"
          style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8 }} />
      )}
      <div className="rounded-2xl bg-background p-4 text-foreground shadow-2xl" style={cardStyle}>
        <p className="text-[11px] font-bold text-muted-foreground">
          گام {faDigits(index + 1)} از {faDigits(total)}
        </p>
        <h2 className="mt-1 text-base font-black">{step.title}</h2>
        <p className="mt-1 text-sm leading-6">{step.body}</p>
        <p className="mt-1 text-xs font-bold text-sky-700 dark:text-sky-300">{step.action}</p>
        <div className="mt-3 flex items-center gap-2">
          <button ref={nextRef} type="button" onClick={onNext}
            className="min-h-[44px] rounded-xl bg-indigo-700 px-4 text-sm font-black text-white hover:bg-indigo-800">
            {index + 1 >= total ? 'پایان' : 'بعدی'}
          </button>
          {index > 0 && (
            <button type="button" onClick={onPrev}
              className="min-h-[44px] rounded-xl border border-border px-3 text-sm font-bold">قبلی</button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={onSkip}
            className="min-h-[44px] rounded-xl px-3 text-sm font-bold text-muted-foreground hover:underline">
            رد کردن تور
          </button>
        </div>
        <div className="mt-3 flex gap-1" aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= index ? 'bg-indigo-600' : 'bg-muted'}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function RoleTour({ surface }: { surface: Surface }) {
  const location = useLocation();
  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);
  const steps = TOUR_STEPS[surface];
  const total = steps.length;

  const startNow = useCallback((forced: boolean) => {
    if (hasStaleBanner()) return;
    if (!forced && readTourState(surface)) return;
    if (forced) {
      try { window.history.replaceState(null, '', window.location.pathname); } catch { /* بی‌اثر */ }
    }
    setIndex(0);
    setActive(true);
  }, [surface]);

  useEffect(() => {
    if (location.pathname !== HOME_PATH[surface]) return;
    const params = new URLSearchParams(location.search);
    if (params.get('tour') === '0') return;
    const forced = params.get('tour') === '1';
    if (!forced && readTourState(surface)) return;
    if (hasStaleBanner()) return;
    if (document.documentElement.dataset.demo === '1') return;
    const timer = window.setTimeout(() => startNow(forced), forced ? 0 : START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [location.pathname, location.search, surface, startNow]);

  useEffect(() => {
    const onReplay = (e: Event) => {
      const detail = (e as CustomEvent<{ surface?: Surface }>).detail;
      if (detail?.surface !== surface) return;
      if (window.location.pathname !== HOME_PATH[surface]) return;
      startNow(true);
    };
    window.addEventListener('afagh:tour-replay', onReplay);
    return () => window.removeEventListener('afagh:tour-replay', onReplay);
  }, [surface, startNow]);

  const next = useCallback(() => {
    if (index + 1 >= total) {
      writeTourState(surface, { done: true });
      setActive(false);
      return;
    }
    writeTourState(surface, { step: index + 2 });
    setIndex(index + 1);
  }, [index, surface, total]);
  const prev = useCallback(() => { if (index > 0) setIndex(index - 1); }, [index]);
  const skip = useCallback(() => {
    writeTourState(surface, { skipped: true });
    setActive(false);
  }, [surface]);

  if (!active || total === 0) return null;
  return <TourOverlay step={steps[index]} index={index} total={total} onNext={next} onPrev={prev} onSkip={skip} />;
}

/** دکمهٔ «نمایش دوبارهٔ تور» — از صفحهٔ راهنما/منو به خانهٔ کارتابل برمی‌گردد. */
export function TourReplayButton({ roles, className }: { roles: readonly string[]; className?: string }) {
  const navigate = useNavigate();
  const surface = surfaceForRoles(roles);
  if (!surface) return null;
  return (
    <button type="button" className={className ?? 'min-h-[44px] rounded-xl border border-border px-3 text-sm font-bold'}
      onClick={() => {
        if (window.location.pathname === HOME_PATH[surface]) {
          window.dispatchEvent(new CustomEvent('afagh:tour-replay', { detail: { surface } }));
        } else {
          navigate(`${HOME_PATH[surface]}?tour=1`);
        }
      }}>
      نمایش دوبارهٔ تور راهنما
    </button>
  );
}

export const TourMenuItem = TourReplayButton;
