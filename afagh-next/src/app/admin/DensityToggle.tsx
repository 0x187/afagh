'use client';

import { useEffect, useState } from 'react';

const KEY = 'afagh-density';

export default function DensityToggle() {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      const isCompact = saved === 'compact';
      setCompact(isCompact);
      if (isCompact) document.documentElement.dataset.density = 'compact';
      else delete document.documentElement.dataset.density;
    } catch {
      // ignore storage access errors
    }
  }, []);

  const toggle = () => {
    const next = !compact;
    setCompact(next);
    try {
      if (next) {
        document.documentElement.dataset.density = 'compact';
        localStorage.setItem(KEY, 'compact');
      } else {
        delete document.documentElement.dataset.density;
        localStorage.setItem(KEY, 'comfortable');
      }
    } catch {
      // ignore storage access errors
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={compact}
      aria-label={compact ? 'تغییر تراکم به حالت راحت' : 'تغییر تراکم به حالت فشرده'}
      title={compact ? 'تراکم: فشرده (کلیک برای حالت راحت)' : 'تراکم: راحت (کلیک برای حالت فشرده)'}
      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 text-2xs font-bold text-white/90 transition hover:bg-white/20"
    >
      <span aria-hidden="true">{compact ? '▥' : '▤'}</span>
      <span className="hidden sm:inline">{compact ? 'تراکم: فشرده' : 'تراکم: راحت'}</span>
      <span className="sm:hidden">{compact ? 'فشرده' : 'راحت'}</span>
    </button>
  );
}
