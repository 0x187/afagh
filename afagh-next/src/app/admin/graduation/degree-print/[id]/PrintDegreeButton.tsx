'use client';

import { doPrintTranscript } from '@/components/print-transcript';

/**
 * دکمهٔ چاپ سند مدرک.
 *
 * از همان منطق چاپ کارنامه استفاده می‌کند (`doPrintTranscript`): یک کپی از
 * `.transcript-print-area` در ریشهٔ body گذاشته می‌شود و فقط همان چاپ می‌شود؛
 * این کار سربرگ/دکمه‌ها و صفحه‌های خالی اضافه را حذف می‌کند.
 */
export default function PrintDegreeButton({ orientation }: { orientation: 'portrait' | 'landscape' }) {
  return (
    <button
      onClick={() => doPrintTranscript(orientation)}
      className="px-4 py-2 rounded-lg bg-indigo-800 text-white text-xs font-black"
    >
      
      <span aria-hidden="true">🖨️</span> چاپ سند
    </button>
  );
}
