// ═══ Cluster 10 parity: RumCollector mount + demo banner (connectable) ═══
// Wiring (reported): render <RumCollector/> once in App; render
// <DemoBanner/> in the shell — it self-hides unless the demo gate is open
// server-side (GET /api/v2/ops/demo 404s outside demo, payload synthetic).

import { useEffect, useState } from 'react';

import { apiGet } from '@/lib/api';
import { initRum } from '@/lib/ops_parity';

export function RumCollector() {
  useEffect(() => initRum(), []);
  return null;
}

type DemoPayload = {
  demo: boolean;
  notice: string;
  student: { name: string; studentCode: string; major: string; term: string };
  professor: { name: string; staffCode: string; department: string };
};

export function DemoBanner() {
  const [demo, setDemo] = useState<DemoPayload | null>(null);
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
    <div
      dir="rtl"
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
      role="status"
    >
      حالت نمایشی (دمو) فعال است — {demo.notice} دانشجوی نمونه: {demo.student.name} (
      {demo.student.studentCode}) · استاد نمونه: {demo.professor.name} ({demo.professor.staffCode})
    </div>
  );
}
