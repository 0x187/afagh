'use client';

import type { TouchEvent } from 'react';

type GripHandlers = {
  onTouchStart: (e: TouchEvent) => void;
  onTouchMove: (e: TouchEvent) => void;
  onTouchEnd: (e: TouchEvent) => void;
  onTouchCancel: (e: TouchEvent) => void;
};

/**
 * دستگیرهٔ دوخطیِ لبهٔ پایینی شیت موبایل — با گرفتن و کشیدن به بالا منو بسته می‌شود
 * (همان `useSwipeToClose`؛ شیت از بالا باز شده پس کشیدن به بالا یعنی بستن).
 * چسبان به پایینِ بدنهٔ اسکرول‌شوندهٔ شیت می‌ماند تا همیشه در دسترس باشد.
 */
export default function SheetBottomGrip({ onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }: GripHandlers) {
  return (
    <div
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
      role="presentation"
      aria-label="بستن منو با کشیدن به بالا"
      title="برای بستن، منو را به بالا بکشید"
      className="sticky bottom-0 z-10 flex touch-none cursor-grab select-none flex-col items-center gap-[5px] bg-white/95 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] active:cursor-grabbing dark:bg-slate-900/95"
    >
      <span aria-hidden className="block h-[3px] w-10 rounded-full bg-slate-400 dark:bg-slate-500" />
      <span aria-hidden className="block h-[3px] w-10 rounded-full bg-slate-400 dark:bg-slate-500" />
    </div>
  );
}
