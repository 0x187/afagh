// ═══ Cluster 10 parity: RumCollector mount + demo banner/panel ═══
// Wiring (reported): render <RumCollector/> once in App; render
// <DemoBanner/> in the shell — it self-hides unless the demo gate is open
// server-side (GET /api/v2/ops/demo 404s outside demo, payload synthetic).
// On routes with an upstream demo branch it additionally renders that
// page's showcase payload (GET /ops/demo/pages/:role/:page) — fixed
// synthetic constants only, no real record is ever read or shown.

import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { apiGet } from '@/lib/api';
import {
  demoPageApiPath,
  demoPageForPath,
  type DemoPagePayload,
} from '@/lib/demo_pages';
import { initRum } from '@/lib/ops_parity';

export function RumCollector() {
  useEffect(() => initRum(), []);
  return null;
}

type DemoPayload = {
  demo: boolean;
  notice: string;
  pages?: string[];
  student: { name: string; studentCode: string; major: string; term: string };
  professor: { name: string; staffCode: string; department: string };
};

function useDemoPage(pathname: string): DemoPagePayload | null {
  const [page, setPage] = useState<DemoPagePayload | null>(null);
  useEffect(() => {
    const key = demoPageForPath(pathname);
    if (!key) {
      setPage(null);
      return;
    }
    let alive = true;
    apiGet<{ ok: boolean; data: DemoPagePayload }>(demoPageApiPath(key))
      .then((r) => {
        if (alive && r.data?.demo) setPage(r.data);
      })
      .catch(() => {
        if (alive) setPage(null); // 404 outside demo — stay hidden.
      });
    return () => {
      alive = false;
    };
  }, [pathname]);
  return page;
}

function DemoPagePanel({ page }: { page: DemoPagePayload }) {
  return (
    <section
      dir="rtl"
      aria-label={`داده نمایشی: ${page.title}`}
      className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
    >
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-sm font-black">{page.title} — دادهٔ نمایشی</h2>
        <span className="text-xs font-bold opacity-80">{page.termTitle}</span>
      </header>
      {page.termFilterNotice ? (
        <p className="rounded-lg bg-white/60 px-3 py-2 text-xs font-bold dark:bg-black/20">
          {page.termFilterNotice}
        </p>
      ) : null}
      {page.summary.length > 0 ? (
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {page.summary.map((item) => (
            <div
              key={item.label}
              className="rounded-lg bg-white/60 px-3 py-2 dark:bg-black/20"
            >
              <dt className="text-[11px] font-bold opacity-70">{item.label}</dt>
              <dd className="text-xs font-black">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {page.tables.map((table) => (
        <div key={table.title} className="overflow-x-auto">
          <h3 className="pb-1 text-xs font-black">{table.title}</h3>
          <table className="w-full min-w-[480px] border-collapse text-xs">
            <thead>
              <tr>
                {table.columns.map((col) => (
                  <th
                    key={col}
                    className="border border-amber-200 px-2 py-1 text-right font-black dark:border-amber-800"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={table.columns.length}
                    className="border border-amber-200 px-2 py-2 text-center font-bold opacity-70 dark:border-amber-800"
                  >
                    رکوردی در این حساب نمایشی ثبت نشده است.
                  </td>
                </tr>
              ) : (
                table.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td
                        key={j}
                        className="border border-amber-200 px-2 py-1 font-bold dark:border-amber-800"
                      >
                        {cell === null || cell === undefined ? '—' : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

export function DemoBanner() {
  const [demo, setDemo] = useState<DemoPayload | null>(null);
  const { pathname } = useLocation();
  const page = useDemoPage(pathname);
  useEffect(() => {
    let alive = true;
    apiGet<{ ok: boolean; data: DemoPayload }>('/ops/demo')
      .then((r) => {
        if (alive && r.data?.demo) setDemo(r.data);
      })
      .catch(() => {
        // 404 outside demo — stay hidden.
      });
    return () => {
      alive = false;
    };
  }, []);
  if (!demo) return null;
  return (
    <div className="space-y-2">
      <div
        dir="rtl"
        className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        role="status"
      >
        حالت نمایشی (دمو) فعال است — {demo.notice} دانشجوی نمونه: {demo.student.name} (
        {demo.student.studentCode}) · استاد نمونه: {demo.professor.name} ({demo.professor.staffCode})
      </div>
      {page ? <DemoPagePanel page={page} /> : null}
    </div>
  );
}
