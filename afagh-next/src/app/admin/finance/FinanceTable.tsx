'use client';

import Link from 'next/link';
import { ClientTh, useClientTable, type ColumnDef } from '@/components/DataTable';
import MobileCardList, { type CardColumn } from '@/components/MobileCardList';

export type FinanceStudent = {
  studentId: number;
  firstName: string | null;
  lastName: string | null;
  nationalCode: string | null;
  studentCode: string | null;
  majorTitle: string | null;
  degreeTitle: string | null;
  entryYear: number | null;
  charges: number;
  discounts: number;
  sponsorships: number;
  payments: number;
  chequesCleared: number;
  loans: number;
  pendingCheques: number;
  balance: number;
};

const fa = (n: number) => Number(n || 0).toLocaleString('fa-IR');
/** ارقام فارسی بدون جداکنندهٔ هزارگان — برای «شناسه»ها (سال ورود، کد، شماره). */
const faDigits = (v: string | number) => String(v).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
// 🔒 سال ورود شناسه است نه کمیت: «۱۳۹۴» نباید «۱٬۳۹۴» شود.
const faYear = (y: number | null) => (y != null && y > 0 ? faDigits(y) : '-');
const money = (n: number) => (n > 0 ? fa(n) : '—');

/** کلاسِ مشترکِ ردیف‌های فیلد در کارت موبایل: فاصلهٔ عمودی بیشتر + جلوگیری از overflow. */
const FLD = 'py-1 break-words';
/**
 * تیترِ کوچکِ بخش داخل کارت موبایل.
 * کارتِ ۱۳فیلدیِ پیوسته در موبایل فشرده و غیرخوانا بود؛ فیلدها در چند بخشِ
 * کوچک (مانده ← بدهی ← پرداخت ← هویت) با یک خط جداکنندهٔ ملایم می‌نشینند.
 * این «فیلد» بدون برچسب است (`bare`) و فقط تیترِ بخش را رندر می‌کند.
 */
const section = (key: string, title: string): CardColumn<FinanceStudent> => ({
  key,
  label: title,
  bare: true,
  className: 'mt-3 border-t border-slate-100 pt-2 first:mt-0 first:border-t-0 first:pt-0',
  render: () => (
    <span className="block text-2xs font-black tracking-wide text-slate-400 break-words" dir="auto">
      {title}
    </span>
  ),
});

export default function FinanceTable({ students }: { students: FinanceStudent[] }) {
  const COLS: ColumnDef<FinanceStudent>[] = [
    { key: 'name', label: 'دانشجو', get: s => `${s.firstName || ''} ${s.lastName || ''} ${s.nationalCode || ''}`.trim() },
    { key: 'code', label: 'شمارهٔ دانشجویی', get: s => s.studentCode ?? '' },
    { key: 'major', label: 'رشته', get: s => s.majorTitle ?? '' },
    { key: 'degree', label: 'مقطع', get: s => s.degreeTitle ?? '' },
    { key: 'year', label: 'ورودی', get: s => s.entryYear, numeric: true },
    { key: 'charges', label: 'شهریه', get: s => s.charges, numeric: true },
    { key: 'discounts', label: 'تخفیف', get: s => s.discounts, numeric: true },
    { key: 'sponsorships', label: 'پوشش بنیاد', get: s => s.sponsorships, numeric: true },
    { key: 'payments', label: 'پرداخت', get: s => s.payments, numeric: true },
    { key: 'cheques', label: 'چک وصولی', get: s => s.chequesCleared, numeric: true },
    { key: 'loans', label: 'وام', get: s => s.loans, numeric: true },
    { key: 'pending', label: 'چک در انتظار', get: s => s.pendingCheques, numeric: true },
    { key: 'balance', label: 'مانده', get: s => s.balance, numeric: true },
  ];
  const t = useClientTable(students, COLS);
  const sum = (f: (s: FinanceStudent) => number) => t.visible.reduce((a, s) => a + f(s), 0);
  const activeFilters = Object.entries(t.filters).filter(([, v]) => v.trim());

  const initial = (s: FinanceStudent) =>
    ((s.firstName || '').trim()[0] ?? '') + ((s.lastName || '').trim()[0] ?? '');

  return (
    <>
      {/* راهنمای فیلترِ ستونی — بدون این توضیح، کاربر فکر می‌کند فیلترِ ستونی
          روی کلِ کارتابل اثر دارد، حال آنکه فقط همین صفحه را می‌گردد. */}
      <p className="mb-2 text-2xs text-slate-500 print:hidden">
        
        <span aria-hidden="true">💡</span> فیلتر و مرتب‌سازیِ داخلِ جدول فقط روی <b>همین صفحه</b> اثر دارد؛ برای فیلترِ
        کلِ کارتابل از فیلتر‌های بالای صفحه استفاده کنید.
      </p>

      {activeFilters.length > 0 && (
        <p className="mb-2 text-2xs font-bold text-indigo-700 print:hidden">
          فیلترِ محلیِ فعال: {activeFilters.map(([k, v]) => `${COLS.find(c => c.key === k)?.label ?? k} = «${v}»`).join(' · ')}
        </p>
      )}

      <div className="mc-desktop overflow-x-auto rounded-xl border border-slate-200">
      <table className="dt-head w-full min-w-[1425px] table-fixed text-right text-sm rt">
        <caption className="sr-only">وضعیت مالی دانشجویان</caption>
        <colgroup>
          <col style={{ width: 215 }} />
          <col style={{ width: 100 }} />
          <col style={{ width: 150 }} />
          <col style={{ width: 92 }} />
          <col style={{ width: 62 }} />
          <col style={{ width: 100 }} />
          <col style={{ width: 98 }} />
          <col style={{ width: 100 }} />
          <col style={{ width: 104 }} />
          <col style={{ width: 100 }} />
          <col style={{ width: 92 }} />
          <col style={{ width: 104 }} />
          <col style={{ width: 108 }} />
        </colgroup>
        <thead>
          {/* ⚡ `backdrop-blur` حذف شد: سرستون چسبان روی ۵۰ ردیف، هنگام اسکرول
              مدام تمام صفحه را دوباره رنگآمیزی میکرد. پسزمینهٔ کدر ساده
              (`bg-slate-100`) همان خوانایی را میدهد بیآنکه لایهٔ blur بسازد. */}
          <tr className="sticky top-0 z-10 border-b-2 border-slate-300 bg-slate-100 text-2xs text-slate-600">
            {COLS.map(c => (
              <ClientTh
                key={c.key}
                col={c}
                sortKey={t.sortKey}
                sortDir={t.sortDir}
                filter={t.filters[c.key] ?? ''}
                onSort={() => t.toggleSort(c.key)}
                onFilter={v => t.setFilter(c.key, v)}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {t.visible.map((s, i) => (
            <tr
              key={s.studentId}
              className={`border-b border-slate-100 transition-colors last:border-0 hover:bg-emerald-50/60 ${
                i % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
              }`}
            >
              <td className="p-2" dir="auto">
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-2xs font-black text-white shadow-sm ${
                      s.balance > 0 ? 'bg-gradient-to-br from-rose-500 to-rose-700' : 'bg-gradient-to-br from-emerald-500 to-teal-600'
                    }`}
                  >
                    {initial(s) || '؟'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <Link prefetch={false} href={`/admin/finance/student/${s.studentId}`} className="block truncate font-bold text-slate-800 hover:text-emerald-700" title={`${s.firstName || ''} ${s.lastName || ''}`}>
                      {`${s.firstName || ''} ${s.lastName || ''}`.trim() || '—'}
                    </Link>
                    <span className="mt-0.5 flex items-center justify-between gap-1">
                      <span className="truncate text-3xs text-slate-400" dir="ltr">{s.nationalCode || '—'}</span>
                      <Link prefetch={false}
                        href={`/admin/finance/student/${s.studentId}`}
                        title="کارنامهٔ مالی دانشجو"
                        className="shrink-0 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-px text-3xs font-black text-emerald-700 transition hover:bg-emerald-100 print:hidden"
                      >
                        
                        <span aria-hidden="true">📄</span> کارنامهٔ مالی
                      </Link>
                    </span>
                  </span>
                </div>
              </td>
              <td className="p-2 font-mono text-xs text-slate-600" dir="ltr">{s.studentCode || '—'}</td>
              <td className="p-2 text-xs text-slate-600" dir="auto">
                <span className="block truncate" title={s.majorTitle || undefined}>{s.majorTitle || '—'}</span>
              </td>
              <td className="p-2 text-xs text-slate-600" dir="auto"><span className="block truncate" title={s.degreeTitle || undefined}>{s.degreeTitle || '—'}</span></td>
              <td className="p-2 text-xs text-slate-600 text-end tabular-nums whitespace-nowrap" dir="ltr">{faYear(s.entryYear)}</td>
              <td className="p-2 text-xs text-slate-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{fa(s.charges)}</td>
              <td className="p-2 text-xs text-violet-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{money(s.discounts)}</td>
              <td className="p-2 text-xs text-indigo-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{money(s.sponsorships)}</td>
              <td className="p-2 text-xs text-emerald-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{fa(s.payments)}</td>
              <td className="p-2 text-xs text-emerald-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{money(s.chequesCleared)}</td>
              <td className="p-2 text-xs text-sky-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{money(s.loans)}</td>
              <td className="p-2 text-xs text-amber-700 text-end tabular-nums whitespace-nowrap" dir="ltr">{money(s.pendingCheques)}</td>
              <td className="p-2 text-end">
                <span
                  dir="ltr"
                  className={`inline-block min-w-[86px] rounded-full border px-2 py-0.5 text-center text-2xs font-black tabular-nums whitespace-nowrap ${
                    s.balance > 0
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : s.balance < 0
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-100 text-slate-600'
                  }`}
                >
                  {fa(s.balance)}
                </span>
              </td>
            </tr>
          ))}
          {t.visible.length === 0 && (
            <tr><td colSpan={13} className="p-8 text-center text-xs text-slate-500">دانشجویی با این فیلتر‌ها یافت نشد.</td></tr>
          )}
        </tbody>
        <tfoot>
          <tr className="bg-slate-800 text-xs font-black text-white">
            {/* «جمعِ این صفحه» — نه جمعِ کل؛ جمعِ کل در نوارِ KPI بالاست. */}
            <td className="p-2" colSpan={5}>جمعِ این صفحه ({fa(t.visible.length)} نفر)</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap" dir="ltr">{fa(sum(s => s.charges))}</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap text-violet-300" dir="ltr">{fa(sum(s => s.discounts))}</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap text-indigo-300" dir="ltr">{fa(sum(s => s.sponsorships))}</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap text-emerald-300" dir="ltr">{fa(sum(s => s.payments))}</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap text-emerald-300" dir="ltr">{fa(sum(s => s.chequesCleared))}</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap text-sky-300" dir="ltr">{fa(sum(s => s.loans))}</td>
            <td className="p-2 text-end tabular-nums whitespace-nowrap text-amber-300" dir="ltr">{fa(sum(s => s.pendingCheques))}</td>
            <td className="p-2 text-end">
              <span dir="ltr" className={`inline-block rounded-full px-2 py-0.5 text-center tabular-nums whitespace-nowrap ${sum(s => s.balance) > 0 ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                {fa(sum(s => s.balance))}
              </span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>

    <MobileCardList<FinanceStudent>
      rows={t.visible}
      columns={[
        { key: 'name', label: 'دانشجو', title: true, render: (s) => `${s.firstName || ''} ${s.lastName || ''}`.trim() || '—' },
        { key: 'studentCode', label: 'شمارهٔ دانشجویی', subtitle: true, render: (s) => s.studentCode ?? '—' },

        /* ۱) وضعیت — مهم‌ترین عددِ کارت، بالای جزئیات */
        section('sec-balance', 'مانده و وضعیت'),
        { key: 'balance', label: 'مانده', bare: true, className: 'py-1.5', render: (s) => (
          <span className={`inline-block min-w-[86px] rounded-full border px-2 py-0.5 text-center text-2xs font-black ${s.balance > 0 ? 'border-rose-200 bg-rose-50 text-rose-700' : s.balance < 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-600'}`}>
            {fa(s.balance)}
          </span>
        ) },

        /* ۲) بدهی و پوشش */
        section('sec-debt', 'بدهی، تخفیف و پوشش'),
        { key: 'charges', label: 'شهریه', className: FLD, render: (s) => fa(s.charges) },
        { key: 'discounts', label: 'تخفیف', className: FLD, render: (s) => money(s.discounts) },
        { key: 'sponsorships', label: 'پوشش بنیاد', className: FLD, render: (s) => money(s.sponsorships) },

        /* ۳) پرداخت‌ها، چک‌ها و وام */
        section('sec-payment', 'پرداخت، چک و وام'),
        { key: 'payments', label: 'پرداخت', className: FLD, render: (s) => fa(s.payments) },
        { key: 'chequesCleared', label: 'چک وصولی', className: FLD, render: (s) => money(s.chequesCleared) },
        { key: 'loans', label: 'وام', className: FLD, render: (s) => money(s.loans) },
        { key: 'pendingCheques', label: 'چک در انتظار', className: FLD, render: (s) => money(s.pendingCheques) },

        /* ۴) هویت و تحصیل — مکملِ تیترِ کارت (نام + شماره) */
        section('sec-identity', 'هویت و تحصیل'),
        { key: 'majorTitle', label: 'رشته', className: FLD, render: (s) => s.majorTitle ?? '—' },
        { key: 'degreeTitle', label: 'مقطع', className: FLD, render: (s) => s.degreeTitle ?? '—' },
        { key: 'entryYear', label: 'ورودی', className: FLD, render: (s) => faYear(s.entryYear) },
      ]}
      getKey={(s) => s.studentId}
      renderActions={(s) => (
        <Link prefetch={false} href={`/admin/finance/student/${s.studentId}`} title="کارنامهٔ مالی دانشجو" className="inline-flex min-h-[44px] w-full items-center justify-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-3xs font-black text-emerald-700 break-words transition hover:bg-emerald-100">
          <span aria-hidden="true">📄</span> کارنامهٔ مالی
        </Link>
      )}
      empty={<div className="p-8 text-center text-xs text-slate-500">دانشجویی با این فیلتر‌ها یافت نشد.</div>}
    />
    </>
  );
}
