'use client';

import { useMemo, useState } from 'react';
import RequestArchiveTabs, { type RequestListView } from '@/components/RequestArchiveTabs';
import { WORKFLOW_TERMINAL_STATUSES, splitActiveArchived } from '@/lib/request-status';
import RequestActionButtons from './RequestActionButtons';
import RequestTargetAssigner from './RequestTargetAssigner';
import { formatJalaliDateTime } from '@/lib/calendar';

type InboxRow = {
  id: number;
  track: string;
  status: string;
  created: Date | string | null;
  formData: string | null;
  name: string | null;
  family: string | null;
  code: string | null;
  procTitle: string | null;
};

const stFa: Record<string, string> = {
  SUBMITTED: 'ثبت‌شده',
  IN_REVIEW: 'در بررسی',
  APPROVED: 'تاییدشده',
  REJECTED: 'ردشده',
  RETURNED: 'بازگشتی',
  CANCELLED: 'لغوشده',
};

const stColor: Record<string, string> = {
  SUBMITTED: 'bg-amber-100 text-amber-800 border border-amber-300 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  IN_REVIEW: 'bg-sky-100 text-sky-800 border border-sky-300 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200',
  APPROVED: 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  REJECTED: 'bg-red-100 text-red-700 border border-red-300 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
  RETURNED: 'bg-purple-100 text-purple-800 border border-purple-300 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-200',
  CANCELLED: 'bg-slate-100 text-slate-700 border border-slate-300',
};

export default function InboxTableClient({
  rows,
  sortHeader,
}: {
  rows: InboxRow[];
  sortHeader: React.ReactNode;
}) {
  const [view, setView] = useState<RequestListView>('active');
  const { active, archived } = useMemo(
    () => splitActiveArchived(rows, (r) => r.status, WORKFLOW_TERMINAL_STATUSES),
    [rows],
  );
  const visible = view === 'active' ? active : archived;

  return (
    <div className="card !p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold text-slate-900">کارتابل رسیدگی به درخواست‌های دانشجویی</h2>
          <p className="mt-0.5 text-2xs font-bold text-slate-500">
            {view === 'active' ? 'پرونده‌های در جریان رسیدگی' : 'پرونده‌های مختومه/ردشده — برای سابقه'}
          </p>
        </div>
        <RequestArchiveTabs
          view={view}
          activeCount={active.length}
          archivedCount={archived.length}
          onChange={setView}
          activeLabel="در جریان"
          archivedLabel="مختومه"
        />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm rt rt--scroll">
          <caption className="sr-only">کارتابل رسیدگی به درخواست‌های دانشجویی</caption>
          <thead>
            <tr className="text-xs text-slate-500 border-b border-slate-200">
              {sortHeader}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center">
                  <p className="text-2xl" aria-hidden>🗂️</p>
                  <p className="mt-1 text-xs font-bold text-slate-500">
                    {view === 'active' ? 'درخواستی در جریان در کارتابل موجود نیست.' : 'پروندهٔ مختومه‌ای در این فهرست نیست.'}
                  </p>
                </td>
              </tr>
            )}
            {visible.map((r) => {
              let extra: any = {};
              try {
                if (r.formData) extra = JSON.parse(r.formData);
              } catch (_) {}

              return (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50/70 transition-colors">
                  <td className="p-2.5 font-mono text-xs font-bold text-slate-700" dir="ltr">{r.track}</td>
                  <td className="p-2.5">
                    <p className="font-semibold text-slate-800">{r.name} {r.family}</p>
                    <p className="text-2xs font-mono text-slate-400" dir="ltr">{r.code}</p>
                  </td>
                  <td className="p-2.5">
                    <p className="text-xs font-medium text-slate-700">
                      {extra.offeringTitle ? `اخذ درس ${extra.offeringTitle}` : (r.procTitle || 'کمیسیون موارد خاص')}
                    </p>
                    {extra.reasons && (
                      <p className="text-3xs text-amber-700 mt-0.5 truncate max-w-[200px]" title={extra.reasons.join('، ')}>
                        {extra.reasons.join('، ')}
                      </p>
                    )}
                  </td>
                  <td className="p-2.5">
                    <span className={'inline-block text-2xs px-2 py-0.5 rounded-full font-medium ' + (stColor[r.status] ?? '')}>
                      {stFa[r.status] ?? r.status}
                    </span>
                  </td>
                  <td className="p-2.5 text-xs text-slate-500">
                    {r.created ? formatJalaliDateTime(r.created) : '—'}
                  </td>
                  <td className="p-2.5 text-left">
                    <div className="flex items-center gap-1.5">
                      <RequestTargetAssigner requestId={r.id} />
                      <RequestActionButtons requestId={r.id} status={r.status} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
