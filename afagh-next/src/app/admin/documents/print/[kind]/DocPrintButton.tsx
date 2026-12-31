'use client';

import PrintTranscriptButton from '@/components/PrintTranscriptButton';

/** دکمهٔ چاپ استاندارد سند — پیش‌نمایش در استودیو چاپ، چاپ با منطق کارنامه. */
export default function DocPrintButton({ orientation }: { orientation: 'portrait' | 'landscape' }) {
  return <PrintTranscriptButton orientation={orientation} label="چاپ سند" />;
}
