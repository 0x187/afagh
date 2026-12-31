// ═══ Finance desk — port of admin/finance/desk ═══
// Search, pay-only quick payment, full student desk (identity, KPIs,
// per-term balances, clearance, fish payment + receipt, recent ledger with
// reversal) + embedded discount/sponsorship/cheque/loan/formula editing
// (FinanceStudentManage, port of Next FinanceStudentClient).
import { openPrintStudio } from '@/lib/print-settings';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { getStudentFinanceDetail } from '@/lib/admin-api';
import { FinanceStudentManage } from './FinanceStudentManage';
import { faDigits, faNumber } from '@/lib/fa';
import {
  getDeskExtra, isoToJalaliFa, jalaliInputToIso, recordDeskLedger, recordDeskReversal,
  searchDeskStudents, setTermClearance, todayJalaliInput,
  type DeskLedgerRow, type DeskTerm,
} from '@/lib/finance-wave-c-api';

const errText = (e: unknown) => (e instanceof Error ? e.message : 'عملیات ناموفق بود.');

const TXN_FA: Record<string, string> = {
  TUITION_FIXED: 'شهریهٔ ثابت', TUITION_VARIABLE: 'شهریهٔ متغیر',
  TUITION_CHARGE: 'شارژ فرمولی', CHARGE: 'بدهی', PAYMENT: 'پرداخت',
  POS_PAYMENT: 'کارتخوان', POS_REFUND: 'برگشت POS',
  DISCOUNT_FIXED: 'تخفیف ثابت', DISCOUNT_VARIABLE: 'تخفیف متغیر',
  SUBJECT_ADDITIVE: 'مبلغ موضوعی (+)', SUBJECT_DEDUCTIVE: 'مبلغ موضوعی (−)',
  SPONSORSHIP: 'پوشش بنیاد', LOAN: 'وام', CREDIT: 'اعتبار',
  TUITION_BATES: 'قسط شهریه', TUITION_BATES_FIXED: 'قسط ثابت',
  TUITION_BATES_VARIABLE: 'قسط متغیر', TUITION_BATES_AMOUNT: 'قسط مبلغی',
  TUITION_ADJUST_DEC: 'تعدیل (−)', TUITION_ADJUST_INC: 'تعدیل (+)',
};
const DEPOSIT_FA: Record<string, string> = {
  CASH: 'نقدی', BANK: 'بانکی', ONLINE: 'آنلاین', POS: 'کارتخوان', CHEQUE: 'چک',
  SPONSOR: 'طرح/مبدأ', LOAN: 'وام',
};
const DEPOSIT_TYPES = [
  { value: 'CASH', label: 'نقدی (صندوق)' },
  { value: 'BANK', label: 'واریز بانکی' },
  { value: 'ONLINE', label: 'آنلاین (درگاه)' },
  { value: 'POS', label: 'کارتخوان' },
  { value: 'CHEQUE', label: 'چک' },
  { value: 'SPONSOR', label: 'از طرح / مبدأ (بنیاد، سازمان)' },
  { value: 'LOAN', label: 'وام' },
];

const SETTINGS_TILES: { href: string; icon: string; title: string }[] = [
  { href: '/admin/finance/rules', icon: '🧮', title: 'فرمول‌های شهریه (تخصیص)' },
  { href: '/admin/finance/student-formula', icon: '🎯', title: 'فرمول ویژهٔ دانشجو' },
  { href: '/admin/finance/course-tuition', icon: '📚', title: 'شهریهٔ ویژهٔ درس و دانشجو' },
  { href: '/admin/finance/coefficients', icon: '⚙️', title: 'ضرایب شهریه' },
  { href: '/admin/finance/subject-fees', icon: '🏷️', title: 'مبالغ موضوعی (گروهی/فردی)' },
  { href: '/admin/finance/time-control', icon: '⏱️', title: 'کنترل زمانی و وضعیت مالی نیمسال' },
  { href: '/admin/finance/reconciliation', icon: '✅', title: 'تطبیق بانکی' },
  { href: '/admin/finance/base-data', icon: '🏛️', title: 'کد‌های مبنا و انواع تخفیف/بنیاد‌ها' },
  { href: '/admin/finance/base-data?entity=course-modes', icon: '🎓', title: 'کد‌های دوره و شهریه‌پردازی (معافیت)' },
  { href: '/admin/finance/pos', icon: '💳', title: 'کارتخوان (POS)' },
  { href: '/admin/finance/reports', icon: '📊', title: 'گزارش‌های مالی' },
];

function SettingsTiles() {
  return (
    <Card className="print:hidden">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm"><span aria-hidden>⚙️</span> تنظیمات و ماژول‌های مالی</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {SETTINGS_TILES.map((t) => (
            <Link key={t.href} to={t.href}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:border-emerald-400 hover:bg-emerald-50">
              <span aria-hidden className="text-base">{t.icon}</span>
              <span>{t.title}</span>
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p className={`rounded-lg px-3 py-2 text-xs font-bold ${msg.ok
      ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>{msg.text}</p>
  );
}

type Receipt = {
  ledgerId: number; amount: number; depositDate: string; depositTypeLabel: string;
  transactionTypeLabel: string; termTitle: string; receiptNo: string; voucherNo: string;
  payerName: string; bankName: string; branchName: string;
};

function FishPaymentForm({ studentId, terms, defaultTermId, studentName, studentCode }: {
  studentId: number; terms: DeskTerm[]; defaultTermId: number | null;
  studentName?: string; studentCode?: string | null;
}) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [form, setForm] = useState({
    transactionType: 'PAYMENT', depositType: 'BANK',
    termId: defaultTermId ? String(defaultTermId) : '',
    depositDate: todayJalaliInput(), amount: '', receiptNo: '', voucherNo: '',
    payerName: '', payerNationalCode: '', bankName: '', branchName: '',
    accountNo: '', cardNo: '', description: '',
  });
  useEffect(() => {
    setForm((f) => (f.termId || !defaultTermId ? f : { ...f, termId: String(defaultTermId) }));
  }, [defaultTermId]);

  const submit = useMutation({
    mutationFn: () => {
      const iso = form.depositDate ? jalaliInputToIso(form.depositDate) : null;
      if (form.depositDate && !iso) throw new Error('تاریخ واریز معتبر نیست.');
      return recordDeskLedger({
        studentId,
        termId: form.termId ? Number(form.termId) : null,
        transactionType: form.transactionType,
        amount: form.amount,
        description: form.description,
        deposit: {
          type: form.depositType, date: iso ?? '', receiptNo: form.receiptNo,
          voucherNo: form.voucherNo, payerName: form.payerName,
          payerNationalCode: form.payerNationalCode, bankName: form.bankName,
          branchName: form.branchName, accountNo: form.accountNo, cardNo: form.cardNo,
        },
      });
    },
    onSuccess: (r) => {
      const amount = Number(form.amount.replace(/[^\d]/g, '')) || 0;
      setMsg({
        ok: true,
        text: `✅ پرداخت ${faNumber(amount)} ریال ثبت شد — ردیف دفتر #${faNumber(r.ledgerId)}`,
      });
      setReceipt({
        ledgerId: r.ledgerId, amount,
        depositDate: form.depositDate ? (jalaliInputToIso(form.depositDate) ?? '') : '',
        depositTypeLabel: DEPOSIT_TYPES.find((d) => d.value === form.depositType)?.label
          ?? form.depositType,
        transactionTypeLabel: form.transactionType === 'POS_PAYMENT'
          ? 'پرداخت کارتخوان' : 'پرداخت شهریه',
        termTitle: form.termId
          ? (terms.find((t) => t.id === Number(form.termId))?.termTitle ?? `ترم ${form.termId}`)
          : 'بدون نیمسال',
        receiptNo: form.receiptNo, voucherNo: form.voucherNo, payerName: form.payerName,
        bankName: form.bankName, branchName: form.branchName,
      });
      setForm((f) => ({
        ...f, amount: '', receiptNo: '', voucherNo: '', payerName: '',
        payerNationalCode: '', bankName: '', branchName: '', accountNo: '',
        cardNo: '', description: '',
      }));
      void qc.invalidateQueries({ queryKey: ['admin-student-finance', studentId] });
      void qc.invalidateQueries({ queryKey: ['finance-desk-extra', studentId] });
    },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });

  const field = (label: string, key: keyof typeof form, props: {
    dir?: 'ltr'; inputMode?: 'numeric'; placeholder?: string; required?: boolean;
    type?: string;
  } = {}) => (
    <div>
      <Label htmlFor={`fish-${key}`}>{label}</Label>
      <Input id={`fish-${key}`} value={form[key]} dir={props.dir}
        inputMode={props.inputMode} placeholder={props.placeholder}
        required={props.required} type={props.type}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <>
      {receipt && (
        <>
          <style>{`@media print { body * { visibility: hidden !important; } .desk-receipt-print, .desk-receipt-print * { visibility: visible !important; } .desk-receipt-print { position: fixed; inset-inline-start: 0; top: 0; width: 100%; } }`}</style>
          <div className="desk-receipt-print mx-auto max-w-md rounded-xl border border-slate-300 bg-white p-5 text-xs text-slate-900">
            <div className="mb-3 text-center">
              <h3 className="text-sm font-black">رسید ثبت پرداخت شهریه</h3>
              <p className="mt-1 text-[11px] text-slate-500">
                رسید شمارهٔ {faNumber(receipt.ledgerId)} — {faDigits(todayJalaliInput())}
              </p>
            </div>
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">اقلام رسید پرداخت شهریه</caption>
              <tbody>
                {([
                  ['دانشجو', studentName || '—'],
                  ['شمارهٔ دانشجویی', studentCode || '—'],
                  ['نوع پرداخت', receipt.transactionTypeLabel],
                  ['نوع واریز', receipt.depositTypeLabel],
                  ['نیمسال', receipt.termTitle],
                  ['تاریخ واریز', isoToJalaliFa(receipt.depositDate)],
                  ['شمارهٔ فیش', receipt.receiptNo || '—'],
                  ['شمارهٔ سند', receipt.voucherNo || '—'],
                  ['پرداخت‌کننده', receipt.payerName || '—'],
                  ['بانک / شعبه',
                    [receipt.bankName, receipt.branchName].filter(Boolean).join(' — ') || '—'],
                ] as const).map(([k, v]) => (
                  <tr key={k} className="border-b border-slate-200">
                    <td className="py-1 font-bold text-slate-500">{k}</td>
                    <td className="py-1">{v}</td>
                  </tr>
                ))}
                <tr>
                  <td className="py-2 font-black">مبلغ (ریال)</td>
                  <td className="py-2 text-sm font-black tabular-nums">{faNumber(receipt.amount)}</td>
                </tr>
              </tbody>
            </table>
            <p className="mt-3 text-center text-[11px] text-slate-400">
              این رسید پس از ثبت در دفتر مالی صادر شده است.
            </p>
          </div>
          <div className="flex justify-center print:hidden">
            <Button variant="secondary" onClick={() => openPrintStudio()}>
              <span aria-hidden>🖨️</span> چاپ رسید #{faNumber(receipt.ledgerId)}
            </Button>
          </div>
        </>
      )}

      <Card className="print:hidden">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-sm"><span aria-hidden>🧾</span> ثبت پرداخت / فیش بانکی</CardTitle>
          <span className="text-[11px] text-slate-500">فیلد‌های ستاره‌دار الزامی‌اند</span>
        </CardHeader>
        <CardContent>
          <form className="space-y-3"
            onSubmit={(e) => { e.preventDefault(); setMsg(null); submit.mutate(); }}>
            <Msg msg={msg} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              <div>
                <Label htmlFor="fish-type">نوع تراکنش *</Label>
                <select id="fish-type" value={form.transactionType}
                  onChange={(e) => setForm({ ...form, transactionType: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs">
                  <option value="PAYMENT">پرداخت شهریه</option>
                  <option value="POS_PAYMENT">پرداخت کارتخوان (POS)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="fish-deposit">نوع واریز *</Label>
                <select id="fish-deposit" value={form.depositType}
                  onChange={(e) => setForm({ ...form, depositType: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs">
                  {DEPOSIT_TYPES.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="fish-term">نیمسال</Label>
                <select id="fish-term" value={form.termId}
                  onChange={(e) => setForm({ ...form, termId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs">
                  <option value="">بدون نیمسال</option>
                  {terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.termTitle}{t.isCurrent === 1 ? ' (جاری)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              {field('تاریخ واریز (شمسی)', 'depositDate', { dir: 'ltr' })}
              {field('مبلغ (ریال) *', 'amount',
                { dir: 'ltr', inputMode: 'numeric', required: true, placeholder: 'مثلاً ۲۵۰۰۰۰۰۰' })}
              {field('شماره فیش', 'receiptNo', { dir: 'ltr', inputMode: 'numeric' })}
              {field('شماره سند', 'voucherNo', { dir: 'ltr', inputMode: 'numeric' })}
              {field('نام پرداخت‌کننده', 'payerName', { placeholder: 'اگر از طرف مبدأ/طرح است' })}
              {field('کد ملی پرداخت‌کننده', 'payerNationalCode',
                { dir: 'ltr', inputMode: 'numeric' })}
              {field('بانک', 'bankName')}
              {field('شعبه', 'branchName')}
              {field('شماره حساب / کارت', 'accountNo', { dir: 'ltr', inputMode: 'numeric' })}
              {field('شماره کارت پرداخت‌کننده', 'cardNo', { dir: 'ltr', inputMode: 'numeric' })}
              <div className="sm:col-span-3 lg:col-span-6">
                <Label htmlFor="fish-desc">توضیحات</Label>
                <Input id="fish-desc" value={form.description}
                  placeholder="مثلاً پرداخت شهریه نیمسال ۱۴۰۵۱ از طریق بانک ملی"
                  onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={submit.isPending}>
                {submit.isPending ? 'در حال ثبت…' : 'ثبت پرداخت'}
              </Button>
              <span className="text-[11px] text-slate-500">
                پس از ثبت، ردیف در «دفتر مالی» و کارنامهٔ مالی دانشجو ظاهر می‌شود.
              </span>
            </div>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

function ClearanceForm({ studentId, terms, clearedTermIds }: {
  studentId: number; terms: DeskTerm[]; clearedTermIds: Record<string, boolean>;
}) {
  const qc = useQueryClient();
  const [termId, setTermId] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = useMutation({
    mutationFn: (cleared: boolean) => {
      if (!termId) throw new Error('نیمسال را انتخاب کنید.');
      return setTermClearance({ studentId, termId: Number(termId), cleared, note });
    },
    onSuccess: (_r, cleared) => {
      setMsg({ ok: true, text: cleared ? '✅ تسویهٔ نیمسال ثبت شد' : '✅ تسویهٔ نیمسال لغو شد' });
      void qc.invalidateQueries({ queryKey: ['finance-desk-extra', studentId] });
    },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });
  return (
    <div className="rounded-lg border border-slate-200 p-3 print:hidden">
      <h4 className="mb-2 text-xs font-bold"><span aria-hidden>🏦</span> تسویهٔ مالی نیمسال</h4>
      <Msg msg={msg} />
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <Label htmlFor="clear-term">نیمسال</Label>
          <select id="clear-term" value={termId} onChange={(e) => setTermId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs">
            <option value="">انتخاب کنید…</option>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.termTitle}{clearedTermIds[String(t.id)] ? ' ✅ تسویه‌شده' : ''}
                {t.isCurrent === 1 ? ' (جاری)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="clear-note">توضیحات (اختیاری)</Label>
          <Input id="clear-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="flex items-end gap-2">
          <Button disabled={run.isPending} onClick={() => run.mutate(true)}>ثبت تسویه</Button>
          <Button variant="destructive" disabled={run.isPending}
            onClick={() => run.mutate(false)}>لغو تسویه</Button>
        </div>
      </div>
    </div>
  );
}

const REVERSABLE = new Set(['PAYMENT', 'POS_PAYMENT', 'CHARGE']);

function LedgerRecent({ rows, studentId }: { rows: DeskLedgerRow[]; studentId: number }) {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const reverse = useMutation({
    mutationFn: (row: DeskLedgerRow) => recordDeskReversal({
      studentId, termId: row.termId, originalLedgerId: row.id,
      transactionType: row.transactionType, amount, reason,
    }),
    onSuccess: (r, row) => {
      setMsg({
        ok: true,
        text: `✅ برگشتی ${faNumber(Number(amount) || 0)} ریال برای ردیف #${faNumber(row.id)} ثبت شد (ردیف #${faNumber(r.ledgerId)})`,
      });
      setOpenId(null);
      void qc.invalidateQueries({ queryKey: ['admin-student-finance', studentId] });
      void qc.invalidateQueries({ queryKey: ['finance-desk-extra', studentId] });
    },
    onError: (e) => setMsg({ ok: false, text: errText(e) }),
  });
  const openRow = rows.find((r) => r.id === openId) ?? null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm"><span aria-hidden>🧮</span> دفتر مالی — ۳۰ ردیف آخر</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Msg msg={msg} />
        <table className="w-full min-w-[820px] text-right text-xs">
          <caption className="sr-only">آخرین تراکنش‌های دفترچه مالی</caption>
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              {['ثبت', 'واریز', 'نوع', 'واریز از', 'مبلغ (ریال)', 'شرح', 'فیش / بانک', 'اقدام']
                .map((h) => <th key={h} scope="col" className="px-2 py-1.5 font-bold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const canReverse = REVERSABLE.has(r.transactionType) && r.amount > 0;
              const receiptFa = [r.receiptNo ? `فیش ${r.receiptNo}` : null, r.bankName]
                .filter(Boolean).join(' — ') || null;
              return (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-2 py-1.5 text-slate-500">{isoToJalaliFa(r.createdAt)}</td>
                  <td className="px-2 py-1.5 text-slate-500">{isoToJalaliFa(r.depositDate)}</td>
                  <td className="px-2 py-1.5">{TXN_FA[r.transactionType] || r.transactionType}</td>
                  <td className="px-2 py-1.5 text-slate-500">
                    {r.depositType ? (DEPOSIT_FA[r.depositType] || r.depositType) : '—'}
                  </td>
                  <td className={`px-2 py-1.5 font-bold tabular-nums ${r.amount < 0
                    ? 'text-rose-700' : 'text-emerald-700'}`}>{faNumber(r.amount)}</td>
                  <td className="max-w-[220px] truncate px-2 py-1.5 text-slate-600"
                    title={r.description ?? ''}>{r.description || '-'}</td>
                  <td className="px-2 py-1.5 text-slate-500">{receiptFa || '—'}</td>
                  <td className="px-2 py-1.5">
                    {canReverse ? (
                      openId === r.id ? (
                        <Button size="sm" variant="outline" onClick={() => setOpenId(null)}>
                          بستن فرم
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline"
                          className="border-rose-200 bg-rose-50 font-bold text-rose-700"
                          title="برگشتی این ردیف — باید توسط کاربری متفاوت از ثبت‌کننده انجام شود"
                          onClick={() => {
                            setOpenId(r.id); setAmount(String(Math.round(r.amount))); setReason('');
                          }}>
                          <span aria-hidden>↩</span> برگشتی
                        </Button>
                      )
                    ) : <span className="text-slate-300">—</span>}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={8} className="px-2 py-4 text-center text-slate-400">
                هنوز تراکنشی ثبت نشده است.
              </td></tr>
            )}
          </tbody>
        </table>
        {openRow && (
          <form className="mt-3 rounded-lg border border-rose-200 bg-rose-50/40 p-3"
            onSubmit={(e) => { e.preventDefault(); reverse.mutate(openRow); }}>
            <h4 className="mb-2 text-xs font-black text-rose-800">
              <span aria-hidden>↩</span> برگشتی ردیف #{faNumber(openRow.id)} —{' '}
              {TXN_FA[openRow.transactionType] || openRow.transactionType} · مبلغ اصل{' '}
              {faNumber(openRow.amount)} ریال
            </h4>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="rev-amount">مبلغ برگشتی (ریال) *</Label>
                <Input id="rev-amount" type="number" min={1} max={openRow.amount} step={1}
                  required value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="rev-reason">دلیل برگشتی *</Label>
                <Input id="rev-reason" required value={reason}
                  placeholder="مثلاً اشتباه در ثبت مبلغ فیش"
                  onChange={(e) => setReason(e.target.value)} />
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <Button type="submit" variant="destructive" disabled={reverse.isPending}>
                {reverse.isPending ? 'در حال ثبت…' : 'ثبت برگشتی'}
              </Button>
              <span className="text-[11px] text-slate-500">
                مبلغ برگشتی منفی در دفتر ثبت میشود و سقف آن «اصل − برگشتی‌های قبلی» است؛
                به دلیل تفکیک وظایف، ثبتکنندهٔ ردیف اصلی نمیتواند خودش برگشتی بزند.
              </span>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-bold text-slate-400">{label}</span>
      <span className="font-bold text-slate-800">{value || '—'}</span>
    </div>
  );
}

function Kpi({ label, value, tone = 'text-slate-800', bold = false }: {
  label: string; value: string; tone?: string; bold?: boolean;
}) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white px-3 py-2 ${bold
      ? 'ring-1 ring-emerald-300' : ''}`}>
      <p className="text-[11px] font-bold text-slate-500">{label}</p>
      <p className={`mt-0.5 text-sm font-black tabular-nums ${tone}`}>{value}</p>
      <p className="text-[11px] text-slate-400">ریال</p>
    </div>
  );
}

function useDeskData(studentId: number) {
  const finance = useQuery({
    queryKey: ['admin-student-finance', studentId],
    queryFn: () => getStudentFinanceDetail(studentId),
    enabled: studentId > 0,
  });
  const extra = useQuery({
    queryKey: ['finance-desk-extra', studentId],
    queryFn: () => getDeskExtra(studentId),
    enabled: studentId > 0,
  });
  return { finance, extra };
}

function NotFound() {
  return (
    <Card><CardContent className="p-4 text-sm text-rose-700">
      دانشجو یافت نشد یا متعلق به دانشگاه دیگری است.{' '}
      <Link to="/admin/finance/desk" className="font-bold underline">بازگشت به جستجو</Link>
    </CardContent></Card>
  );
}

function PayOnlyDesk({ studentId }: { studentId: number }) {
  const { finance, extra } = useDeskData(studentId);
  if (finance.isLoading || extra.isLoading) return <Skeleton className="h-64 w-full" />;
  if (finance.isError || extra.isError || !finance.data || !extra.data) return <NotFound />;
  const { student, totals } = finance.data.finance;
  const terms = extra.data.terms;
  const currentTerm = terms.find((t) => t.isCurrent === 1) ?? terms[0] ?? null;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="overflow-hidden rounded-2xl border border-emerald-900/20 bg-gradient-to-l from-emerald-700 via-teal-700 to-slate-900 p-4 text-white shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-black sm:text-lg">
              <span aria-hidden>💵</span> ثبت پرداخت سریع — {student.fullName}
            </h1>
            <p className="mt-0.5 text-xs text-emerald-50/90">
              {student.studentCode ? `کد دانشجویی ${student.studentCode}` : 'بدون شمارهٔ دانشجویی'}
              {student.majorTitle ? ` — ${student.majorTitle}` : ''}
              {student.status ? ` — وضعیت: ${student.status}` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/admin/finance/desk"
              className="rounded-lg border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">
              <span aria-hidden>🔍</span> جستجوی جدید
            </Link>
            <Link to={`/admin/finance/desk?student=${studentId}`}
              className="rounded-lg border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">
              <span aria-hidden>📂</span> پروندهٔ کامل
            </Link>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-lg bg-white/10 px-3 py-2">
            <span className="text-emerald-100/80">ماندهٔ بدهی: </span>
            <span className="font-bold tabular-nums">{faNumber(Math.abs(totals.balance))} ریال</span>
          </div>
          <div className="rounded-lg bg-white/10 px-3 py-2">
            <span className="text-emerald-100/80">ناخالص شهریه: </span>
            <span className="font-bold tabular-nums">{faNumber(totals.charges)} ریال</span>
          </div>
          <div className="rounded-lg bg-white/10 px-3 py-2">
            <span className="text-emerald-100/80">وصولی: </span>
            <span className="font-bold tabular-nums">{faNumber(totals.payments)} ریال</span>
          </div>
        </div>
      </div>
      <div id="desk-payment" className="scroll-mt-4">
        <FishPaymentForm studentId={studentId} terms={terms}
          defaultTermId={currentTerm?.id ?? null}
          studentName={student.fullName} studentCode={student.studentCode} />
      </div>
    </div>
  );
}

function StudentDesk({ studentId }: { studentId: number }) {
  const { finance, extra } = useDeskData(studentId);
  if (finance.isLoading || extra.isLoading) return <Skeleton className="h-64 w-full" />;
  if (finance.isError || extra.isError || !finance.data || !extra.data) return <NotFound />;
  const { student, terms: transcript, totals, cheques, loans } = finance.data.finance;
  const terms = extra.data.terms;
  const cleared = extra.data.clearedTermIds;
  const currentTerm = terms.find((t) => t.isCurrent === 1) ?? terms[0] ?? null;
  const balanceTone = totals.balance > 0 ? 'text-rose-700'
    : totals.balance < 0 ? 'text-emerald-700' : 'text-slate-800';
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-emerald-900/20 bg-gradient-to-l from-emerald-700 via-teal-700 to-slate-900 p-4 text-white shadow-lg sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {extra.data.photoUrl ? (
              <img src={extra.data.photoUrl} alt={student.fullName}
                className="h-14 w-14 rounded-xl border border-white/40 object-cover" />
            ) : (
              <span aria-hidden
                className="flex h-14 w-14 items-center justify-center rounded-xl border border-white/40 bg-white/10 text-2xl">👤</span>
            )}
            <div>
              <h1 className="text-lg font-black sm:text-xl">{student.fullName}</h1>
              <p className="mt-0.5 text-xs text-emerald-50/90">
                {student.studentCode ? `کد دانشجویی ${student.studentCode}` : 'بدون شمارهٔ دانشجویی'}
                {student.nationalCode ? ` — کد ملی ${student.nationalCode}` : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/admin/finance/desk"
              className="rounded-lg border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">
              <span aria-hidden>🔍</span> جستجوی جدید
            </Link>
            <Link to={`/admin/finance/student/${studentId}`}
              className="rounded-lg border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">
              <span aria-hidden>📄</span> کارنامهٔ مالی چاپی
            </Link>
          </div>
        </div>
      </div>

      <nav className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs print:hidden"
        aria-label="پرش به بخش">
        <span className="font-bold text-slate-500">پرش به:</span>
        {([
          ['#desk-identity', 'شناسنامه'], ['#desk-balance', 'خلاصهٔ کل'],
          ['#desk-terms', 'نیمسال‌ها'], ['#desk-payment', 'ثبت پرداخت'],
          ['#desk-clearance', 'تسویه'], ['#desk-ledger', 'دفتر مالی'],
          ['#desk-actions', 'تخفیف/چک/وام'],
        ] as const).map(([href, label]) => (
          <a key={href} href={href}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">
            {label}
          </a>
        ))}
      </nav>

      <div id="desk-identity"
        className="grid scroll-mt-4 grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs sm:grid-cols-4 lg:grid-cols-6">
        <Info label="مقطع" value={student.degreeTitle} />
        <Info label="رشتهٔ تحصیلی" value={student.majorTitle} />
        <Info label="دانشکده" value={student.facultyTitle} />
        <Info label="نیمسال ورود"
          value={student.entryTerm ? faDigits(student.entryTerm) : null} />
        <Info label="سال ورود" value={student.entryYear ? faDigits(student.entryYear) : null} />
        <Info label="وضعیت" value={student.status} />
        <Info label="نوع دوره" value={student.courseType} />
        <Info label="سهمیه" value={student.quotaType} />
        <Info label="شمارهٔ پروندهٔ سما" value={extra.data.parvandehNo} />
        <Info label="روش پذیرش" value={student.admissionMethod} />
        <Info label="تاریخ تسویهٔ آخرین نیمسال" value={isoToJalaliFa(extra.data.settlementDate)} />
        <Info label="شمارهٔ پرونده" value={`#${studentId}`} />
      </div>

      <Card id="desk-balance" className="scroll-mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm"><span aria-hidden>💰</span> تراز کل دوره</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            <Kpi label="ناخالص شهریه" value={faNumber(totals.charges)} />
            <Kpi label="تخفیف" value={faNumber(totals.discounts)} tone="text-violet-700" />
            <Kpi label="پوشش بنیاد" value={faNumber(totals.sponsorships)} tone="text-sky-700" />
            <Kpi label="وصولی نقد/POS" value={faNumber(totals.payments)} tone="text-emerald-700" />
            <Kpi label="چک وصول/در جریان"
              value={`${faNumber(totals.chequesCleared)} / ${faNumber(totals.chequesPending)}`}
              tone="text-amber-700" />
            <Kpi label="وام" value={faNumber(totals.loans)} tone="text-indigo-700" />
            <Kpi label={totals.balance > 0 ? 'مانده بدهی' : 'مانده بستانکاری'}
              value={faNumber(Math.abs(totals.balance))} tone={balanceTone} bold />
          </div>
        </CardContent>
      </Card>

      <Card id="desk-terms" className="scroll-mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm"><span aria-hidden>📅</span> تراز کل نیمسال‌ها</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-right text-xs">
            <caption className="sr-only">تراز نیمسال به نیمسال</caption>
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                {['نیمسال', 'وضعیت', 'شارژ', 'تخفیف', 'پوشش', 'وصولی', 'چک (وصول/جاری)',
                  'وام', 'مانده', 'تسویه'].map((h) => (
                    <th key={h} scope="col" className="px-2 py-1.5 font-bold">{h}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {[...transcript].reverse().map((t) => (
                <tr key={t.termId} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-2 py-1.5 font-bold">{t.termTitle}</td>
                  <td className="px-2 py-1.5 text-slate-500">{t.statusTitle || '—'}</td>
                  <td className="px-2 py-1.5 tabular-nums">{faNumber(t.charges)}</td>
                  <td className="px-2 py-1.5 tabular-nums text-violet-700">{faNumber(t.discounts)}</td>
                  <td className="px-2 py-1.5 tabular-nums text-sky-700">{faNumber(t.sponsorships)}</td>
                  <td className="px-2 py-1.5 tabular-nums text-emerald-700">{faNumber(t.payments)}</td>
                  <td className="px-2 py-1.5 tabular-nums text-amber-700">
                    {faNumber(t.chequesCleared)} / {faNumber(t.chequesPending)}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums text-indigo-700">{faNumber(t.loans)}</td>
                  <td className={`px-2 py-1.5 font-bold tabular-nums ${t.balance > 0
                    ? 'text-rose-700' : t.balance < 0 ? 'text-emerald-700' : 'text-slate-600'}`}>
                    {faNumber(t.balance)}
                  </td>
                  <td className="px-2 py-1.5">{cleared[String(t.termId)] ? '✅' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-slate-500">
            ماندهٔ مثبت = بدهی دانشجو · منفی = بستانکاری (پیشپرداخت اضافه)
          </p>
        </CardContent>
      </Card>

      <div id="desk-clearance" className="scroll-mt-4">
        <ClearanceForm studentId={studentId} terms={terms} clearedTermIds={cleared} />
      </div>
      <div id="desk-payment" className="scroll-mt-4">
        <FishPaymentForm studentId={studentId} terms={terms}
          defaultTermId={currentTerm?.id ?? null}
          studentName={student.fullName} studentCode={student.studentCode} />
      </div>
      <div id="desk-ledger" className="scroll-mt-4">
        <LedgerRecent rows={extra.data.recentLedger} studentId={studentId} />
      </div>

      <Card id="desk-actions" className="scroll-mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">تخفیف/چک/وام و پنل عملیاتی</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-2">
            <Link to={`/admin/finance/student/${studentId}/manage`}>
              <Button size="sm" variant="outline">پنل عملیاتی پروندهٔ مالی</Button>
            </Link>
            <Link to="/admin/finance/welfare">
              <Button size="sm" variant="outline">صندوق‌های رفاه و وام</Button>
            </Link>
            <Link to="/admin/finance/rules">
              <Button size="sm" variant="outline">فرمول‌ها و انواع تخفیف/بنیاد</Button>
            </Link>
            <Link to="/admin/finance/student-formula">
              <Button size="sm" variant="outline">فرمول ویژهٔ دانشجو</Button>
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <h4 className="mb-1 font-bold">چک‌ها ({faNumber(cheques.length)})</h4>
              {cheques.length === 0
                ? <p className="text-slate-400">چکی ثبت نشده است.</p>
                : cheques.map((c) => (
                  <p key={c.id} className="border-b border-slate-100 py-1">
                    {c.chequeNo || '—'} · {c.bankName || '—'} · {faNumber(c.amount)} ریال ·{' '}
                    {c.status || '—'} · سررسید {isoToJalaliFa(c.dueDate)}
                  </p>
                ))}
            </div>
            <div>
              <h4 className="mb-1 font-bold">وام‌ها ({faNumber(loans.length)})</h4>
              {loans.length === 0
                ? <p className="text-slate-400">وامی ثبت نشده است.</p>
                : loans.map((l) => (
                  <p key={l.id} className="border-b border-slate-100 py-1">
                    {l.productTitle || l.lender || '—'} · {faNumber(l.amount)} ریال ·{' '}
                    {l.installments ? `${faNumber(l.installments)} قسط · ` : ''}{l.status || '—'}
                  </p>
                ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <div id="desk-manage" className="scroll-mt-4">
        <FinanceStudentManage studentId={studentId} />
      </div>

      <SettingsTiles />
    </div>
  );
}

export function AdminFinanceDeskPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const q = (searchParams.get('q') ?? '').trim();
  const studentParam = Number(searchParams.get('student'));
  const payParam = Number(searchParams.get('pay'));
  const [input, setInput] = useState(q);

  const search = useQuery({
    queryKey: ['finance-desk-search', q],
    queryFn: () => searchDeskStudents(q),
    enabled: !studentParam && !payParam && q.length >= 2,
  });

  useEffect(() => {
    if (search.data && search.data.length === 1) {
      navigate(`/admin/finance/desk?student=${search.data[0].id}`, { replace: true });
    }
  }, [search.data, navigate]);

  if (Number.isFinite(studentParam) && studentParam > 0) {
    return <StudentDesk studentId={studentParam} />;
  }
  if (Number.isFinite(payParam) && payParam > 0) {
    return <PayOnlyDesk studentId={payParam} />;
  }

  const candidates = search.data ?? null;
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-emerald-900/20 bg-gradient-to-l from-emerald-700 via-teal-700 to-slate-900 p-4 text-white shadow-lg sm:p-5">
        <h1 className="text-lg font-black sm:text-xl">
          <span aria-hidden>🎯</span> میز کار مالی کارشناس
        </h1>
        <p className="mt-1 text-xs text-emerald-50/90">
          با شمارهٔ دانشجویی، کد ملی یا نام جستجو کنید تا کل پروندهٔ مالی دانشجو یکجا باز شود.
        </p>
        <form className="mt-3 flex max-w-xl gap-2"
          onSubmit={(e) => { e.preventDefault(); setSearchParams(input.trim() ? { q: input.trim() } : {}); }}>
          <Input value={input} autoFocus
            placeholder="شمارهٔ دانشجویی / کد ملی / نام و نام خانوادگی…"
            className="bg-white/95 text-slate-800"
            onChange={(e) => setInput(e.target.value)} />
          <Button type="submit" variant="secondary" className="shrink-0 font-black">
            <span aria-hidden>🔍</span> جستجو
          </Button>
        </form>
      </div>

      {search.isError && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
          خطا در جستجو: {errText(search.error)}
        </p>
      )}
      {candidates && candidates.length === 0 && (
        <Card><CardContent className="p-3 text-xs text-slate-600">
          نتیجه‌ای برای «{q}» یافت نشد. شمارهٔ دانشجویی کامل یا کد ملی را امتحان کنید.
        </CardContent></Card>
      )}
      {candidates && candidates.length > 1 && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h3 className="text-sm font-black">
              {faNumber(candidates.length)} دانشجو یافت شد — یکی را انتخاب کنید:
            </h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {candidates.map((c) => (
                <div key={c.id}
                  className="rounded-lg border border-slate-200 bg-white p-3 text-xs hover:border-emerald-400">
                  <Link to={`/admin/finance/desk?student=${c.id}`} className="block">
                    <p className="font-bold text-slate-900 hover:text-emerald-700">{c.fullName}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {c.studentCode ? `کد: ${c.studentCode}` : 'بدون شمارهٔ دانشجویی'}
                      {c.nationalCode ? ` — ملی: ${c.nationalCode}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {[c.degreeTitle, c.majorTitle].filter(Boolean).join(' / ') || '—'}
                      {c.entryYear ? ` — ورودی ${faDigits(c.entryYear)}` : ''}
                    </p>
                  </Link>
                  <div className="mt-2 flex gap-1.5">
                    <Link to={`/admin/finance/desk?student=${c.id}`}
                      className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50">
                      <span aria-hidden>📂</span> پروندهٔ کامل
                    </Link>
                    <Link to={`/admin/finance/desk?pay=${c.id}`}
                      className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100">
                      <span aria-hidden>💵</span> پرداخت سریع
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <SettingsTiles />
    </div>
  );
}
