import TranscriptView, { type TranscriptSearchParams } from './TranscriptView';

export const dynamic = 'force-dynamic';

export default async function StudentTranscriptPage({
  searchParams,
}: {
  searchParams: Promise<TranscriptSearchParams>;
}) {
  /* گیت «searchParams باید await شود»: در Next 15+ مقدار یک Promise است و
     اگر همین‌جا resolve نشود، پارامتر‌های URL بی‌صدا نادیده گرفته می‌شوند. */
  const sp = await searchParams;
  return <TranscriptView searchParams={sp} />;
}
