'use client';

import PrintTranscriptButton from '@/components/PrintTranscriptButton';

/**
 * دکمهٔ چاپ استاندارد سند مدرک — پیش‌نمایش در استودیو چاپ، چاپ با همان منطق
 * کارنامه (`doPrintTranscript`): کپی ایزولهٔ `.transcript-print-area` در ریشهٔ body.
 */
export default function PrintDegreeButton({ orientation }: { orientation: 'portrait' | 'landscape' }) {
  return <PrintTranscriptButton orientation={orientation} label="چاپ سند" />;
}
