// ═══ Wave C: legacy faculty/semester financial reports + ops-health ═══
// Ports of admin/finance/reports/{faculty-financial,semester-financial,
// ops-health} in Next — Sama print forms (A4 landscape) and the suspicious
// cheque/payment + tuition-rule health report with controlled CSV export.
import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { toJalali } from '@/lib/calendar';
import { faDigits, faNumber } from '@/lib/fa';
import {
  getFacultyFinancial, getOpsHealth, getSemesterFinancial, isoToJalaliFa,
  opsHealthCsvHref,
  type LegacyReportMeta, type LegacyTotals, type OpsFinding, type OpsHealthSection,
} from '@/lib/finance-wave-c-api';

const money = (v: number): string => faDigits(Math.round(v).toLocaleString('en-US'));
const signedMoney = (v: number): string => (v > 0 ? `-${money(v)}` : money(-v));
const statusText = (t: LegacyTotals) => (t.debtBalance >= t.creditBalance ? 'بدهکار' : 'بستانکار');
const netAmount = (t: LegacyTotals) => (t.debtBalance >= t.creditBalance ? t.debtBalance : t.creditBalance);
const netIsDebt = (t: LegacyTotals) => t.debtBalance >= t.creditBalance;

function todayJalali(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date());
  const part = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const { jy, jm, jd } = toJalali(part('year'), part('month'), part('day'));
  return `${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
}

function Stack({ top, bottom }: { top: string; bottom: string }) {
  return <div className="ff-stack"><span>{top}</span><span>{bottom}</span></div>;
}

const LEGACY_CSS = `
  @media print {
    @page { size: A4 landscape; margin: 7mm; }
    .faculty-financial-root { display:block !important; width:100% !important; }
    .ff-no-print { display:none !important; }
    .ff-doc { border:0 !important; padding:0 !important; margin:0 !important; }
    .ff-table thead { display: table-header-group !important; }
    .ff-table tfoot { display: table-footer-group !important; }
    .ff-table tr { break-inside: avoid; page-break-inside: avoid; }
    .ff-table th, .ff-table td { border-color:#111 !important; }
    .ff-debt { color:#c0392b !important; font-weight:800 !important; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    .ff-sub td { font-weight:800 !important; background:#f5f5f5 !important; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  }
  .ff-doc { background:#fff; color:#111; border:1px solid #111; padding:10px; }
  .ff-head { display:grid; grid-template-columns:1fr auto 1fr; align-items:center; border:1px solid #111; border-bottom:0; padding:6px 10px; min-height:78px; }
  .ff-head-right { display:flex; flex-direction:column; align-items:flex-start; gap:2px; font-size:11px; }
  .ff-head-center { text-align:center; }
  .ff-head-center h1 { font-size:16px; font-weight:800; margin:0; }
  .ff-head-center p { font-size:12px; font-weight:700; margin:2px 0 0; }
  .ff-head-left { display:flex; flex-direction:column; align-items:flex-end; gap:2px; font-size:11px; }
  .ff-logo { width:42px; height:42px; object-fit:contain; }
  .ff-logo-fallback { width:42px; height:42px; border-radius:999px; border:2px solid #138a5a; color:#138a5a; display:grid; place-items:center; font-weight:900; }
  .ff-table { width:100%; border-collapse:collapse; table-layout:fixed; font-family:Tahoma,Arial,sans-serif; font-size:9px; }
  .ff-table th, .ff-table td { border:1px solid #111; padding:2px 3px; text-align:center; vertical-align:middle; }
  .ff-table thead th { background:#fff; font-weight:800; height:34px; }
  .ff-table tbody tr, .ff-table tfoot tr { height:34px; }
  .ff-table tfoot td { font-weight:800; background:#fff; }
  .ff-stack { display:flex; flex-direction:column; line-height:1.55; direction:rtl; }
  .ff-num { direction:ltr; unicode-bidi:isolate; font-variant-numeric:tabular-nums; }
  .ff-name { font-size:9px; font-weight:700; }
  .ff-sub td { font-weight:800; background:#f5f5f5; }
  .ff-foot { border:1px solid #111; border-top:0; padding:4px 8px; font-size:8px; display:flex; justify-content:space-between; gap:10px; }
`;

function LegacyHead({ meta, title, code }: { meta: LegacyReportMeta; title: string; code: string }) {
  return (
    <div className="ff-head">
      <div className="ff-head-right">
        {meta.universityLogoUrl
          ? <img className="ff-logo" src={meta.universityLogoUrl} alt="" />
          : <div className="ff-logo-fallback">{faDigits('آ')}</div>}
        <span>{meta.universityTitle}</span>
      </div>
      <div className="ff-head-center">
        <p>صفحه ۱</p>
        <h1>{title}</h1>
        <p>نیمسال {faDigits(meta.term)}</p>
        <p>تاریخ {faDigits(todayJalali())}</p>
      </div>
      <div className="ff-head-left">
        <span>کد {code}</span>
      </div>
    </div>
  );
}

function LegacyFoot({ meta }: { meta: LegacyReportMeta }) {
  return (
    <div className="ff-foot">
      <span>تهیه‌کننده: {meta.issuerName || 'سیستم جامع مالی آفاق'}{meta.issuerRole ? ` — ${meta.issuerRole}` : ''}</span>
      <span>مسئولیت صحت اطلاعات بر عهدهٔ اداره مالی است.</span>
    </div>
  );
}

function AmountCells({ t }: { t: LegacyTotals }) {
  return (
    <>
      <td className="ff-num"><Stack top={money(t.variable)} bottom={money(t.fixed)} /></td>
      <td className="ff-num"><Stack top={money(t.discVar)} bottom={money(t.discFixed)} /></td>
      <td className="ff-num"><Stack top={money(t.discAmount)} bottom={money(t.paid)} /></td>
      <td className="ff-num"><Stack top={money(t.loan)} bottom={money(t.subject)} /></td>
      <td className="ff-num"><Stack top={money(t.debit)} bottom={money(t.credit)} /></td>
      <td className="ff-num"><Stack top={money(t.debtBalance)} bottom={money(t.creditBalance)} /></td>
      <td className={`ff-num${netIsDebt(t) ? ' ff-debt' : ''}`} colSpan={2}>
        <Stack top={signedMoney(netAmount(t))} bottom={statusText(t)} />
      </td>
    </>
  );
}

const AMOUNT_HEADS = (
  <>
    <th scope="col"><Stack top="شهریه متغیر" bottom="شهریه ثابت" /></th>
    <th scope="col"><Stack top="تخفیفات متغیر" bottom="تخفیفات ثابت" /></th>
    <th scope="col"><Stack top="تخفیفات مبلغی" bottom="پرداختی ها" /></th>
    <th scope="col"><Stack top="مساعده" bottom="مبالغ موضوعی" /></th>
    <th scope="col"><Stack top="جمع بدهکار" bottom="جمع بستانکار" /></th>
    <th scope="col"><Stack top="مانده بدهکار" bottom="مانده بستانکار" /></th>
    <th scope="col" colSpan={2}>مانده</th>
  </>
);

function LegacyShell({ title, sub, children }: {
  title: string; sub: string; children: React.ReactNode;
}) {
  return (
    <div className="print-area faculty-financial-root" dir="rtl">
      <style>{LEGACY_CSS}</style>
      <div className="ff-no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white p-3 shadow-sm">
        <div>
          <h1 className="text-base font-black text-slate-800">{title}</h1>
          <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/finance/reports" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold">بازگشت به گزارش‌ها</Link>
          <button type="button" onClick={() => openPrintStudio()} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold">چاپ</button>
        </div>
      </div>
      {children}
    </div>
  );
}

// ── Faculty financial ───────────────────────────────────────────────────────

export function AdminFacultyFinancialPage() {
  const [sp, setSp] = useSearchParams();
  const term = sp.get('term') ?? '';
  const facultyCode = sp.get('facultyCode') ?? '';
  const run = sp.get('run') === '1';
  const q = useQuery({
    queryKey: ['faculty-financial', term, facultyCode, run],
    queryFn: () => getFacultyFinancial(term, facultyCode, run),
  });
  const data = q.data;
  const sub = `فرم رسمی سما (fqTrDaTe) — دانشکده × ترم ورود${data?.fromMoshgel ? ' · جمعیت: مشکل' : ''}`;

  // Interleave each faculty's subtotal after its rows (Next flush order).
  const out: ({ kind: 'row'; row: NonNullable<typeof data>['rows'][number] }
    | { kind: 'sub'; sub: NonNullable<typeof data>['subtotals'][number] })[] = [];
  if (data) {
    const subByCode = new Map(data.subtotals.map((s) => [s.facultyCode, s]));
    let cur: string | null = null;
    for (const row of data.rows) {
      if (cur !== null && row.facultyCode !== cur) {
        const s = subByCode.get(cur);
        if (s) out.push({ kind: 'sub', sub: s });
      }
      cur = row.facultyCode;
      out.push({ kind: 'row', row });
    }
    if (cur !== null) {
      const s = subByCode.get(cur);
      if (s) out.push({ kind: 'sub', sub: s });
    }
  }

  return (
    <LegacyShell title="گزارش مالی دانشکده ها" sub={sub}>
      <form
        className="ff-no-print mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-300 bg-white p-3 text-xs shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setSp({ term: String(fd.get('term') ?? ''), facultyCode: String(fd.get('facultyCode') ?? ''), run: '1' });
        }}
      >
        <label className="flex flex-col gap-1 font-bold text-slate-600">
          نیمسال
          <select name="term" defaultValue={data?.term ?? term} key={data?.term ?? term} className="rounded border border-slate-300 bg-white px-2 py-1.5">
            {(data?.termCodes ?? []).map((t) => <option key={t} value={t}>{faDigits(t)}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 font-bold text-slate-600">
          دانشکده
          <select name="facultyCode" defaultValue={facultyCode} className="rounded border border-slate-300 bg-white px-2 py-1.5">
            <option value="">همه</option>
            {(data?.faculties ?? []).map((f) => <option key={f.code} value={f.code}>{f.name}</option>)}
          </select>
        </label>
        <button type="submit" className="rounded-lg bg-indigo-700 px-4 py-1.5 font-bold text-white">نمایش گزارش</button>
        <span className="mr-auto text-slate-500">
          {run ? `${faDigits(data?.rows.length ?? 0)} ردیف` : 'برای مشاهده، فیلتر را انتخاب و «نمایش گزارش» را بزنید.'}
        </span>
      </form>

      {q.isLoading ? <Skeleton className="h-64 w-full" /> : q.isError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          {q.error instanceof Error ? q.error.message : 'خطا در بارگذاری گزارش.'}
        </div>
      ) : data && (
        <div className="ff-doc">
          <LegacyHead meta={data} title="گزارش مالی دانشکده ها" code="f qTrDaTe" />
          <table className="ff-table">
            <caption className="sr-only">گزارش مالی دانشکده‌ها</caption>
            <colgroup>
              <col style={{ width: '4%' }} /><col style={{ width: '14%' }} /><col style={{ width: '6%' }} />
              <col style={{ width: '5%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} />
              <col style={{ width: '9%' }} /><col style={{ width: '8%' }} /><col style={{ width: '9%' }} />
              <col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">کد</th>
                <th scope="col">دانشکده</th>
                <th scope="col"><Stack top="ترم" bottom="ورود" /></th>
                <th scope="col"><Stack top="تعداد" bottom="دانشجو" /></th>
                {AMOUNT_HEADS}
              </tr>
            </thead>
            <tbody>
              {out.map((item, idx) => item.kind === 'sub' ? (
                <tr key={`sub-${item.sub.facultyCode}-${idx}`} className="ff-sub">
                  <td className="ff-num">{faDigits(item.sub.facultyCode)}</td>
                  <td className="ff-name" colSpan={2}>جمع دانشکده</td>
                  <td className="ff-num">{faDigits(item.sub.students)}</td>
                  <AmountCells t={item.sub} />
                </tr>
              ) : (
                <tr key={`${item.row.facultyCode}-${item.row.entryCode}-${idx}`}>
                  <td className="ff-num">{faDigits(item.row.facultyCode)}</td>
                  <td className="ff-name">{item.row.faculty}</td>
                  <td className="ff-num">{faDigits(item.row.entryCode)}</td>
                  <td className="ff-num">{faDigits(item.row.students)}</td>
                  <AmountCells t={item.row} />
                </tr>
              ))}
              {data.rows.length === 0 && (
                <tr><td colSpan={12} className="p-6 text-center">{run ? 'رکوردی با این فیلتر‌ها یافت نشد.' : 'فیلتر را انتخاب کنید و «نمایش گزارش» را بزنید تا داده بارگذاری شود.'}</td></tr>
              )}
            </tbody>
          </table>
          <LegacyFoot meta={data} />
        </div>
      )}
    </LegacyShell>
  );
}

// ── Semester financial ──────────────────────────────────────────────────────

export function AdminSemesterFinancialPage() {
  const [sp, setSp] = useSearchParams();
  const term = sp.get('term') ?? '';
  const run = sp.get('run') === '1';
  const q = useQuery({
    queryKey: ['semester-financial', term, run],
    queryFn: () => getSemesterFinancial(term, run),
  });
  const data = q.data;
  const sub = `فرم رسمی سما (fqTr) — تجمیع به تفکیک نیمسال ورود${data?.fromMoshgel ? ' · جمعیت: مشکل' : ''}`;

  return (
    <LegacyShell title="گزارش مالی نیمسال" sub={sub}>
      <form
        className="ff-no-print mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-300 bg-white p-3 text-xs shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setSp({ term: String(fd.get('term') ?? ''), run: '1' });
        }}
      >
        <label className="flex flex-col gap-1 font-bold text-slate-600">
          نیمسال
          <select name="term" defaultValue={data?.term ?? term} key={data?.term ?? term} className="rounded border border-slate-300 bg-white px-2 py-1.5">
            {(data?.termCodes ?? []).map((t) => <option key={t} value={t}>{faDigits(t)}</option>)}
          </select>
        </label>
        <button type="submit" className="rounded-lg bg-indigo-700 px-4 py-1.5 font-bold text-white">نمایش گزارش</button>
        <span className="mr-auto text-slate-500">
          {run ? `${faDigits(data?.rows.length ?? 0)} ردیف` : 'برای مشاهده، نیمسال را انتخاب و «نمایش گزارش» را بزنید.'}
        </span>
      </form>

      {q.isLoading ? <Skeleton className="h-64 w-full" /> : q.isError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          {q.error instanceof Error ? q.error.message : 'خطا در بارگذاری گزارش.'}
        </div>
      ) : data && (
        <div className="ff-doc">
          <LegacyHead meta={data} title="گزارش مالی نیمسال" code="f qTr" />
          <table className="ff-table">
            <caption className="sr-only">گزارش مالی نیمسال</caption>
            <colgroup>
              <col style={{ width: '5%' }} /><col style={{ width: '7%' }} /><col style={{ width: '6%' }} />
              <col style={{ width: '10%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} />
              <col style={{ width: '9%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} />
              <col style={{ width: '11%' }} /><col style={{ width: '12%' }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">ف</th>
                <th scope="col"><Stack top="ترم" bottom="ورود" /></th>
                <th scope="col"><Stack top="تعداد" bottom="دانشجو" /></th>
                {AMOUNT_HEADS}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, idx) => (
                <tr key={`${r.entryCode}-${idx}`}>
                  <td className="ff-num" />
                  <td className="ff-num">{faDigits(r.entryCode)}</td>
                  <td className="ff-num">{faDigits(r.students)}</td>
                  <AmountCells t={r} />
                </tr>
              ))}
              {data.rows.length === 0 && (
                <tr><td colSpan={11} className="p-6 text-center">{run ? 'رکوردی با این فیلتر‌ها یافت نشد.' : 'نیمسال را انتخاب کنید و «نمایش گزارش» را بزنید تا داده بارگذاری شود.'}</td></tr>
              )}
            </tbody>
            {data.rows.length > 0 && (
              <tfoot>
                <tr>
                  <td className="ff-num" />
                  <td colSpan={2} style={{ fontWeight: 800 }}>جمع نیمسال {faDigits(data.term)}</td>
                  <td className="ff-num">{faDigits(data.grand.students)}</td>
                  <AmountCells t={data.grand} />
                </tr>
              </tfoot>
            )}
          </table>
          <LegacyFoot meta={data} />
        </div>
      )}
    </LegacyShell>
  );
}

// ── Ops-health ──────────────────────────────────────────────────────────────

const SECTION_LABELS: Record<OpsHealthSection, string> = {
  all: 'همهٔ بخش‌ها',
  cheques: 'چک‌های مشکوک',
  payments: 'پرداخت‌های مشکوک',
  formulas: 'سلامت قواعد شهریه',
};
const CATEGORY_LABELS: Record<OpsFinding['category'], string> = {
  CHEQUE: 'چک',
  PAYMENT: 'پرداخت',
  FORMULA: 'قاعدهٔ شهریه',
};
const SEVERITY_LABELS: Record<OpsFinding['severity'], string> = {
  high: 'زیاد',
  medium: 'متوسط',
  low: 'کم',
};
const SEVERITY_CLASS: Record<OpsFinding['severity'], string> = {
  high: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200',
  medium: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200',
  low: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
};
const OPS_SECTIONS: OpsHealthSection[] = ['all', 'cheques', 'payments', 'formulas'];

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
              to={`/admin/finance/reports/student-statement?studentId=${f.studentId}`}
              className="text-emerald-700 underline decoration-dotted underline-offset-2 hover:text-emerald-800 dark:text-emerald-300"
            >
              {f.studentName || f.studentCode || `#${f.studentId}`} (شناسه {faDigits(f.studentId)})
            </Link>
          </span>
        )}
        {f.amount !== null && <span><span className="font-bold">مبلغ: </span>{faNumber(f.amount)} ریال</span>}
        {f.occurredOn && <span><span className="font-bold">تاریخ: </span>{f.occurredOn}</span>}
      </div>
      {f.details.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-right text-xs">
            <caption className="sr-only">جزئیات موارد مشکوک مالی</caption>
            <thead>
              <tr className="bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {['نوع ردیف', 'شناسه', 'وضعیت/نوع', 'مبلغ (ریال)', 'تاریخ', 'مرجع', 'توضیح'].map((h) => (
                  <th key={h} scope="col" className="border border-slate-200 px-2 py-1 dark:border-slate-700">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {f.details.map((d) => (
                <tr key={`${d.entity}-${d.id}`} className="text-slate-700 dark:text-slate-200">
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.entity}</td>
                  <td className="border border-slate-200 px-2 py-1 font-mono dark:border-slate-700">{d.id}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.status ?? '—'}</td>
                  <td className="border border-slate-200 px-2 py-1 dark:border-slate-700">{d.amount !== null ? faNumber(d.amount) : '—'}</td>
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

export function AdminFinanceOpsHealthPage() {
  const [sp, setSp] = useSearchParams();
  const sectionRaw = sp.get('section') ?? 'all';
  const section: OpsHealthSection = OPS_SECTIONS.includes(sectionRaw as OpsHealthSection)
    ? (sectionRaw as OpsHealthSection) : 'all';
  const studentId = (sp.get('studentId') ?? '').trim();
  const badStudentId = studentId !== '' && !/^\d+$/.test(studentId);
  const q = useQuery({
    queryKey: ['ops-health', section, studentId],
    queryFn: () => getOpsHealth(section, studentId),
    enabled: !badStudentId,
  });
  const report = q.data;
  const s = report?.summary;

  return (
    <div dir="rtl" className="mx-auto max-w-6xl space-y-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-700">
        <div>
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">مالی / گزارش‌های عملیاتی</p>
          <h1 className="mt-1 text-xl font-black text-slate-900 dark:text-slate-100">سلامت مالی و موارد مشکوک</h1>
        </div>
        <Link
          to="/admin/finance/reports"
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
        >
          بازگشت به مرکز گزارش‌ها
        </Link>
      </div>

      {badStudentId ? (
        <div className="rounded-xl border bg-white p-6 text-center text-rose-600">شناسه دانشجو نامعتبر است</div>
      ) : q.isLoading ? <Skeleton className="h-64 w-full" /> : q.isError ? (
        <div className="rounded-xl border bg-white p-6 text-center text-slate-500">
          {q.error instanceof Error ? q.error.message : 'خطا در بارگذاری گزارش.'}
        </div>
      ) : report && s && (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {studentId && <span>drill-down دانشجو #{faDigits(studentId)}</span>}
              </span>
              <a
                href={opsHealthCsvHref(section, studentId)}
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
              >
                خروجی CSV کنترل‌شده ({SECTION_LABELS[section]})
              </a>
            </div>
            <form
              className="mt-3 flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const next: Record<string, string> = { section: String(fd.get('section') ?? 'all') };
                const sid = String(fd.get('studentId') ?? '').trim();
                if (sid) next.studentId = sid;
                setSp(next);
              }}
            >
              <label className="flex flex-col gap-1">
                <span className="font-bold">بخش گزارش</span>
                <select name="section" defaultValue={section} className="rounded-lg border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-800">
                  {OPS_SECTIONS.map((sec) => (
                    <option key={sec} value={sec}>{SECTION_LABELS[sec]}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-bold">شناسه دانشجو (drill-down)</span>
                <input
                  name="studentId"
                  defaultValue={studentId}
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
            {([
              ['کل یافته‌ها', s.total, ''],
              ['چک', s.cheque, ''],
              ['پرداخت', s.payment, ''],
              ['قواعد شهریه', s.formula, ''],
              ['شدت زیاد', s.bySeverity.high, 'text-rose-700 dark:text-rose-300'],
              ['شدت متوسط', s.bySeverity.medium, 'text-amber-700 dark:text-amber-300'],
            ] as const).map(([label, value, cls]) => (
              <div key={label} className="rounded-xl border bg-white p-3 dark:bg-slate-900">
                <div className="text-xs text-slate-500">{label}</div>
                <div className={`text-lg font-black ${cls}`}>{faNumber(value)}</div>
              </div>
            ))}
          </section>

          <div className="text-xs text-slate-500 dark:text-slate-400">
            اسکن‌شده: چک {faNumber(s.scanned.cheques)} | تراکنش پرداخت {faNumber(s.scanned.paymentTransactions)} | ردیف پرداخت دفتر {faNumber(s.scanned.ledgerPayments)} | قواعد شهریه {faNumber(s.scanned.tuitionRules)} (فعال {faNumber(s.scanned.activeTuitionRules)})
            {s.scanLimited && <span className="ms-2 font-bold text-amber-700 dark:text-amber-300">— سقف اسکن پر شد؛ گزارش ممکن است ناقص باشد.</span>}
            <span className="ms-2">تولید: {isoToJalaliFa(report.generatedAt)}</span>
          </div>

          {report.findings.length === 0 ? (
            <div className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">مورد مشکوکی یافت نشد.</div>
          ) : (
            <section className="space-y-3">
              {report.findings.map((f) => <FindingCard key={f.id} f={f} />)}
            </section>
          )}
        </>
      )}
    </div>
  );
}
