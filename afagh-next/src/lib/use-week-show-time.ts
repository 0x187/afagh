'use client';

import { useEffect, useState } from 'react';

const KEY = 'afagh.week.showBlockTime';

export function useWeekShowTime() {
  // پیش‌فرض روشن: هم‌رفتار فعلی حفظ شود و رندر اولیه (SSR/هیدریشن) پایدار بماند.
  const [showTime, setShowTime] = useState(true);

  useEffect(() => {
    try {
      const v = window.localStorage.getItem(KEY);
      if (v === '0') setShowTime(false);
      if (v === '1') setShowTime(true);
    } catch {
      // localStorage در دسترس نیست (حالت خصوصی/محدودیت) — پیش‌فرض روشن می‌ماند.
    }
  }, []);

  const toggle = () => {
    setShowTime((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(KEY, next ? '1' : '0');
      } catch {
        // نادیده گرفته می‌شود؛ حالت فقط برای همین جلسه اعمال می‌شود.
      }
      return next;
    });
  };

  return { showTime, toggle };
}
