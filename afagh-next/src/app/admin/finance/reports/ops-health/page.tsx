import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import {
  loadOpsHealthReport,
  OPS_HEALTH_SECTIONS,
  type OpsHealthSection,
} from '@/lib/finance-reports/ops-health-data';
import type { FindingSeverity, OpsCategory, OpsFinding } from '@/lib/finance-reports/ops-health';
import { formatJalaliDateTime } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

const ROLES = ['ADMIN', 'FINANCE_EXPERT', 'FINANCE', 'CASHIER'];

const SECTION_LABELS: Record<OpsHealthSection, string> = {
  all: 'همهٔ بخش‌ها',
  cheques: 'چک‌های مشکوک',
  payments: 'پرداخت‌های مشکوک',
  formulas: 'سلامت قواعد شهریه',
};

const CATEGORY_LABELS: Record<OpsCategory, string> = {
  CHEQUE: 'چک',
  PAYMENT: 'پرداخت',
  FORMULA: 'قاعدهٔ شهریه',
};

const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  high: 'زیاد',
  medium: 'متوسط',
  low: 'کم',
};

const SEVERITY_CLASS: Record<FindingSeverity, string> = {
  high: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200',
  medium: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200',
  low: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
};

const fa = (n: number): string => (Number.isFinite(n) ? n.toLocaleString('fa-IR') : '۰');

function parseStudentId(raw: string | undefined): { value: number | null; invalid: boolean } {
  const text = (raw ?? '').trim();
  if (!text) return { value: null, invalid: false };
  if (!/^\d+$/.test(text)) return { value: null, invalid: true };
  const n = Number(text);
  return Number.isSafeInteger(n) && n > 0 ? { value: n, invalid: false } : { value: null, invalid: true };
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div dir="rtl" className="mx-auto max-w-6xl space-y-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-700">
        <div>
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">مالی / گزارش‌های عملیاتی</p>
          <h1 className="mt-1 text-xl font-black text-slate-900 dark:text-slate-100">سلامت مالی و موارد مشکوک</h1>
        </div>
        <Link
          prefetch={false}
          href="/admin/finance/reports"
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
        >
          بازگشت به مرکز گزارش‌ها
        </Link>
      </div>
      {children}
    </div>
  );
}

function FindingCard({ f }: { f: OpsFinding }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${SEVERITY_CLASS[f.severity]}`}>
          شدت: {SEVERITY_LABELS[f.severity]}
        </span>
        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          {CATEGORY_LABELS[f.category]}
        </span>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{f.code}</span>
        <h3 className="text-sm font-black text-slate-900 dark:text-slate-100">{f.title}</h3>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
        <span className="font-bold">معیار تشخیص: </span>
        {f.criteria}
      </p>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
        {f.subject && <span><span className="font-bold">موضوع: </span>{f.subject}</span>}
        {f.studentId !== null && (
          <span>
            <span className="font-bold">دانشجو: </span>
            <Link
              prefetch={false}
              href={`/admin/finance/reports/student-statement?studentId=${f.studentId}`}
              className="text-emerald-700 underline decoration-dotted underline-offset-2 hover:text-emerald-800 dark:text-emerald-300"
            >
              {f.studentName || f.studentCode || `#${f.studentId}`} (شناسه {f.studentId})
            </Link>
          </span>
        )}
        {f.amount !== null && <span><span className="font-bold">مبلغ: </span>{fa(f.amount)} ریال</span>}
        {f.occurredOn && <span><span className="font-bold">تاریخ: </span>{f.occurredOn}</span>}
      </div>
      {f.details.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-right text-xs">
            <caption className="sr-only">جزئیات موارد مشکوک مالی</caption>
            <thead>
              <tr className="bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">نوع ردیف</th>
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">شناسه</th>
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">وضعیت/نوع</th>
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">مبلغ (ریال)</th>
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">تاریخ</th>
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">مرجع</th>
                <th scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">توضیح</th>
              </tr>
            </thead>
            <tbody>
              {f.details.map((d) => (
                <tr key={`${d.entity}-${d.id}`} className="text-slate-700 dark:text-slate-200">
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.entity}</td>
                  <td className="border border-slate-200 px-2 py-1 font-mono dark:border-slate-700">{d.id}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.status ?? '—'}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.amount !== null && d.amount !== undefined ? fa(d.amount) : '—'}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.occurredOn ?? '—'}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.reference ?? '—'}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.note ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default async function FinanceOpsHealthPage(props: {
  searchParams: Promise<{ section?: string; studentId?: string }>;
}) {
  await requireRole(ROLES);
  const sp = await props.searchParams;
  const section: OpsHealthSection = (OPS_HEALTH_SECTIONS as readonly string[]).includes(sp?.section ?? '')
    ? (sp.section as OpsHealthSection)
    : 'all';
  const { value: studentId, invalid: badStudentId } = parseStudentId(sp?.studentId);

  const uni = await getCurrentUniversity();
  if (!isRealUniversityId(uni.id)) {
    return <Shell><div className="card p-6 text-center text-slate-500">دانشگاه فعال یافت نشد</div></Shell>;
  }
  if (badStudentId) {
    return <Shell><div className="card p-6 text-center text-rose-600">شناسه دانشجو نامعتبر است</div></Shell>;
  }

  const report = await loadOpsHealthReport({ universityId: uni.id, studentId, section });
  if (!report) {
    return (
      <Shell>
        <div className="card p-6 text-center text-slate-500">
          دانشجو یافت نشد یا به دانشگاه فعال ({uni.title}) تعلق ندارد.
        </div>
      </Shell>
    );
  }

  const exportParams = new URLSearchParams({ section, format: 'csv' });
  if (studentId) exportParams.set('studentId', String(studentId));
  const csvHref = `/api/admin/finance/reports/ops-health?${exportParams.toString()}`;
  const s = report.summary;

  return (
    <Shell>
      <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            دانشگاه: <span className="font-bold">{uni.title}</span>
            {studentId && <span> — drill-down دانشجو #{fa(studentId)}</span>}
          </span>
          <a
            href={csvHref}
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
          >
            خروجی CSV کنترل‌شده ({SECTION_LABELS[section]})
          </a>
        </div>
        <form method="get" className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-bold">بخش گزارش</span>
            <select name="section" defaultValue={section} className="rounded-lg border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800">
              {OPS_HEALTH_SECTIONS.map((sec) => (
                <option key={sec} value={sec}>{SECTION_LABELS[sec]}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-bold">شناسه دانشجو (drill-down)</span>
            <input
              name="studentId"
              defaultValue={studentId ? String(studentId) : ''}
              inputMode="numeric"
              placeholder="اختیاری"
              className="w-40 rounded-lg border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800"
            />
          </label>
          <button type="submit" className="rounded-lg bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800">
            نمایش گزارش
          </button>
        </form>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="card p-3"><div className="text-xs text-slate-500">کل یافته‌ها</div><div className="text-lg font-black">{fa(s.total)}</div></div>
        <div className="card p-3"><div className="text-xs text-slate-500">چک</div><div className="text-lg font-black">{fa(s.cheque)}</div></div>
        <div className="card p-3"><div className="text-xs text-slate-500">پرداخت</div><div className="text-lg font-black">{fa(s.payment)}</div></div>
        <div className="card p-3"><div className="text-xs text-slate-500">قواعد شهریه</div><div className="text-lg font-black">{fa(s.formula)}</div></div>
        <div className="card p-3"><div className="text-xs text-slate-500">شدت زیاد</div><div className="text-lg font-black text-rose-700 dark:text-rose-300">{fa(s.bySeverity.high)}</div></div>
        <div className="card p-3"><div className="text-xs text-slate-500">شدت متوسط</div><div className="text-lg font-black text-amber-700 dark:text-amber-300">{fa(s.bySeverity.medium)}</div></div>
      </section>

      <div className="text-xs text-slate-500 dark:text-slate-400">
        اسکن‌شده: چک {fa(s.scanned.cheques)} | تراکنش پرداخت {fa(s.scanned.paymentTransactions)} | ردیف پرداخت دفتر {fa(s.scanned.ledgerPayments)} | قواعد شهریه {fa(s.scanned.tuitionRules)} (فعال {fa(s.scanned.activeTuitionRules)})
        {s.scanLimited && <span className="ms-2 font-bold text-amber-700 dark:text-amber-300">— سقف اسکن پر شد؛ گزارش ممکن است ناقص باشد.</span>}
        <span className="ms-2">تولید: {formatJalaliDateTime(report.generatedAt)}</span>
      </div>

      {report.findings.length === 0 ? (
        <div className="card p-6 text-center text-sm text-slate-500">مورد مشکوکی یافت نشد.</div>
      ) : (
        <section className="space-y-3">
          {report.findings.map((f) => <FindingCard key={f.id} f={f} />)}
        </section>
      )}
    </Shell>
  );
}
