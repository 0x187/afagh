import { requireRole } from '@/lib/auth';
import SectionTabs, { type SectionTab } from '../section-tabs';
import ProfessorPerformancePage from '../performance/page';
import ProfessorEvaluationPage from '../evaluation/page';

export const dynamic = 'force-dynamic';

const TABS: SectionTab[] = [
  { key: 'performance', label: 'کارنامهٔ عملکرد', icon: '📈', href: '/professor/performance-evaluation' },
  { key: 'evaluation', label: 'ارزشیابی دانشجویان', icon: '🎯', href: '/professor/performance-evaluation?tab=evaluation' },
];

/**
 * بخشِ ادغام‌شدهٔ «عملکرد» + «ارزشیابی».
 * هر دو از یک دادهٔ واحد (ارزشیابی دانشجویان و شاخص‌های تدریس) تغذیه می‌شوند؛
 * حالا در یک مقصد با دو زبانه نمایش داده می‌شوند.
 */
export default async function ProfessorPerformanceEvaluationPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireRole(['PROFESSOR']);
  const sp = await searchParams;
  const tab = sp?.tab === 'evaluation' ? 'evaluation' : 'performance';

  return (
    <div className="space-y-4">
      <SectionTabs
        title="عملکرد و ارزشیابی"
        subtitle="کارنامهٔ عملکرد تدریس، مقایسه با همکاران و نتیجهٔ ارزشیابی دانشجویان"
        tabs={TABS}
        active={tab}
      />
      {tab === 'evaluation' ? <ProfessorEvaluationPage /> : <ProfessorPerformancePage embedded />}
    </div>
  );
}
