// ═══ Demo cluster: per-page showcase mapping ═══
// Maps a React route to its upstream demo page payload
// (GET /api/v2/ops/demo/pages/:role/:page, backend demo_pages.go).
// Only routes that have a demo branch upstream (FINAL@0345388a
// demo-student-data / demo-professor-data consumers) are listed;
// everything else gets the plain demo banner. Pure + unit-tested.

export type DemoPageKey = string; // "student/dashboard" | "professor/grades" | …

export type DemoSummaryItem = { label: string; value: string };
export type DemoTable = {
  title: string;
  columns: string[];
  rows: (string | number | boolean | null)[][];
};
export type DemoPagePayload = {
  demo: boolean;
  role: 'student' | 'professor';
  page: string;
  title: string;
  termTitle: string;
  termCode: string;
  notice: string;
  filteredTermTitle?: string;
  termFilterNotice?: string;
  data: Record<string, unknown>;
  summary: DemoSummaryItem[];
  tables: DemoTable[];
};

const ROUTE_TO_DEMO_PAGE: Record<string, DemoPageKey> = {
  '/student': 'student/dashboard',
  '/student/chart': 'student/chart',
  '/student/exam-card': 'student/exam-card',
  '/student/finance': 'student/finance',
  '/student/finance/transcript': 'student/finance-transcript',
  '/student/transcript': 'student/transcript',
  '/student/virtual-classes': 'student/virtual-classes',
  '/student/virtual-classes/recordings': 'student/virtual-classes',
  '/professor': 'professor/dashboard',
  '/professor/schedule': 'professor/schedule',
  '/professor/attendance': 'professor/attendance',
  '/professor/grades': 'professor/grades',
  '/professor/availability': 'professor/availability',
  '/professor/contract': 'professor/contract',
  '/professor/virtual-classes': 'professor/virtual-classes',
  '/professor/virtual-classes/recordings': 'professor/virtual-classes',
};

/** Demo page key for a pathname, or null when the route has no demo page. */
export function demoPageForPath(pathname: string): DemoPageKey | null {
  const clean = String(pathname ?? '').split(/[?#]/)[0]?.replace(/\/+$/, '') || '/';
  return ROUTE_TO_DEMO_PAGE[clean] ?? null;
}

/** API path (relative to /api/v2) for a demo page payload. */
export function demoPageApiPath(key: DemoPageKey, term?: string | null): string {
  const base = `/ops/demo/pages/${key}`;
  return term ? `${base}?term=${encodeURIComponent(term)}` : base;
}
