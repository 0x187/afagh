import { requireRole } from '@/lib/auth';
import { getMyClasses } from './actions';
import ProfBroadcastClient from './ProfBroadcastClient';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

/** پیام استاد به دانشجویان کلاس خودش — فقط کلاس‌هایی که خودش درس می‌دهد */
export default async function ProfBroadcastPage() {
  await requireRole(['PROFESSOR']);
  const classes = await getMyClasses().catch(() => []);

  return (
    <div className="max-w-3xl mx-auto space-y-4" dir="rtl">
      <PanelHero
        tone="indigo"
        icon="📣"
        eyebrow="کارتابل استاد"
        title="پیام به دانشجویان"
        subtitle="فقط به کلاس‌هایی که خودتان درس می‌دهید. پیام در صندوق پورتال همهٔ ثبت‌نام‌شدگان می‌رود و اگر پیام‌رسان وصل کرده باشند، همان‌جا هم می‌گیرند."
      />
      <ProfBroadcastClient classes={classes} />
    </div>
  );
}
