import { Link, useSearchParams } from 'react-router-dom';
import PanelHero from '@/components/PanelHero';

import { ProfessorEvaluationPage } from '@/routes/professor/EvaluationPage';
import { ProfessorPerformancePage } from '@/routes/professor/PerformancePage';

// ═══ Professor performance + evaluation merged section — port of
// professor/performance-evaluation (two tabs over the same data). ═══

export function ProfessorPerformanceEvaluationPage() {
  const [searchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'evaluation' ? 'evaluation' : 'performance';
  const tabs = [
    { key: 'performance', label: 'کارنامهٔ عملکرد', icon: '📈', href: '/professor/performance-evaluation' },
    { key: 'evaluation', label: 'ارزشیابی دانشجویان', icon: '🎯', href: '/professor/performance-evaluation?tab=evaluation' },
  ] as const;
  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo" icon="📈" eyebrow="کارتابل استاد"
        title="عملکرد و ارزشیابی"
        subtitle="کارنامهٔ عملکرد تدریس، مقایسه با همکاران و نتیجهٔ ارزشیابی دانشجویان"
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
      {tab === 'evaluation' ? <ProfessorEvaluationPage embedded /> : <ProfessorPerformancePage embedded />}
    </div>
  );
}
