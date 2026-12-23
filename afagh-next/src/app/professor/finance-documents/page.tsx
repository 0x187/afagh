import { requireRole } from '@/lib/auth';
import SectionTabs, { type SectionTab } from '../section-tabs';
import ProfessorContractPage from '../contract/page';
import DocumentsPage from '../documents/page';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

const TABS: SectionTab[] = [
  { key: 'contract', label: 'قرارداد و مالی', icon: '📑', href: '/professor/finance-documents' },
  { key: 'documents', label: 'اسناد و امضا', icon: '📄', href: '/professor/finance-documents?tab=documents' },
];

/**
 * بخشِ ادغام‌شدهٔ «قرارداد و مالی» + «اسناد و امضا».
 * همان دو صفحهٔ قبلی، این بار پشتِ دو زبانهٔ درون‌صفحه‌ای؛ مسیر‌های قدیمی
 * (`/professor/contract` و `/professor/documents`) هم برای بوکمارک‌ها دست‌نخورده
 * باقی مانده‌اند.
 */
export default async function ProfessorFinanceDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireRole(['PROFESSOR']);
  const sp = await searchParams;
  const tab = sp?.tab === 'documents' ? 'documents' : 'contract';

  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo"
        icon="📑"
        eyebrow="کارتابل استاد"
        title="قرارداد، مالی و اسناد"
        subtitle="فرم رسمی قرارداد حق‌التدریس، جزئیات مالی، امضای دیجیتال و فهرست اسناد الکترونیک شما"
      />
      <SectionTabs
        tabs={TABS}
        active={tab}
      />
      {tab === 'documents' ? <DocumentsPage embedded /> : <ProfessorContractPage embedded />}
    </div>
  );
}
