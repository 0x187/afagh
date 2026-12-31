'use client';

import { useEffect, useRef, useState, type CSSProperties, type TouchEvent } from 'react';

/**
 * بستن شیتِ موبایل با کشیدن دستگیره (شیت‌ها از بالای صفحه باز می‌شوند):
 * شیت در هر دو جهت زیر انگشت حرکت می‌کند؛ رها شدن بعد از آستانهٔ ۷۰px در هر
 * جهت آن را می‌بندد و کمتر از آن به جای اول برمی‌گردد. روی المان دستگیره پخش کنید:
 *   <div {...swipe.handleProps}>…</div>
 * و روی aside: style={swipe.style}
 */
export function useSwipeToClose(open: boolean, onClose: () => void, threshold = 70) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startY = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setDragY(0);
      setDragging(false);
      startY.current = null;
    }
  }, [open]);

  const onTouchStart = (e: TouchEvent) => {
    startY.current = e.touches[0]?.clientY ?? null;
    setDragging(true);
  };
  const onTouchMove = (e: TouchEvent) => {
    if (startY.current == null) return;
    const dy = (e.touches[0]?.clientY ?? startY.current) - startY.current;
    setDragY(dy);
  };
  const onTouchEnd = (e: TouchEvent) => {
    const dy = startY.current == null ? 0 : (e.changedTouches[0]?.clientY ?? startY.current) - startY.current;
    startY.current = null;
    setDragging(false);
    setDragY(0);
    if (Math.abs(dy) > threshold) onClose();
  };

  const style: CSSProperties = {
    transform: `translateY(${dragY}px)`,
    transition: dragging ? 'none' : 'transform 180ms ease-out',
  };

  return {
    style,
    handleProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
      className: 'touch-none cursor-grab active:cursor-grabbing select-none py-2.5 -mt-1',
      role: 'presentation' as const,
      'aria-label': 'بستن منو با کشیدن دستگیره',
      title: 'برای بستن، دستگیره را بکشید',
    },
  };
}
