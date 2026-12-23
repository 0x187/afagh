import { Link, useSearchParams } from 'react-router-dom';
import PanelHero from '@/components/PanelHero';

import { ProfessorContractPage } from '@/routes/professor/ContractPage';
import { ProfessorDocumentsPage } from '@/routes/professor/DocumentsPage';

// ═══ Professor contract/finance + documents merged section — port of
// professor/finance-documents (two tabs; old routes stay for bookmarks). ═══

export function ProfessorFinanceDocumentsPage() {
  const [searchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'documents' ? 'documents' : 'contract';
  const tabs = [
    { key: 'contract', label: 'قرارداد و مالی', icon: '📑', href: '/professor/finance-documents' },
    { key: 'documents', label: 'اسناد و امضا', icon: '📄', href: '/professor/finance-documents?tab=documents' },
  ] as const;
  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo" icon="📑" eyebrow="کارتابل استاد"
        title="قرارداد، مالی و اسناد"
        subtitle="فرم رسمی قرارداد حق‌التدریس، جزئیات مالی، امضای دیجیتال و فهرست اسناد الکترونیک شما"
      />
      <div>
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <Link key={t.key} to={t.href}
              className={`rounded-lg border px-3 py-1.5 text-xs font-black ${tab === t.key
                ? 'border-indigo-900 bg-indigo-800 text-white'
                : 'border-border bg-card text-muted-foreground'}`}>
              <span aria-hidden>{t.icon}</span> {t.label}
            </Link>
          ))}
        </div>
      </div>
      {tab === 'documents' ? <ProfessorDocumentsPage embedded /> : <ProfessorContractPage embedded />}
    </div>
  );
}
