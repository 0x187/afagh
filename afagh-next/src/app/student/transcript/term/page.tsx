import TranscriptView, { type TranscriptSearchParams } from '../TranscriptView';

export const dynamic = 'force-dynamic';

/**
 * کارنامهٔ نیمسال + اعتراض به نمره — مسیر مستقل تا در ناوبری دانشجو
 * یک مقصدِ روشن و قابل‌کشف باشد (به‌جای پنهان‌بودن پشت دکمهٔ نمای کارنامه).
 */
export default async function StudentTermTranscriptPage({
  searchParams,
}: {
  searchParams: Promise<TranscriptSearchParams>;
}) {
  /* گیت «searchParams باید await شود» — ریشهٔ نادیده‌گرفته‌شدن پارامتر‌های URL. */
  const sp = await searchParams;
  return <TranscriptView searchParams={sp} forceView="term" />;
}
