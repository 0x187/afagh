// ═══ Finance desk embedded editing — port of Next FinanceStudentClient ═══
// Discount / sponsorship / cheque / loan / formula+enhanced editing for one
// student, embedded in the finance desk and the manage route. Server enforces
// caps, segregation of duties and status transitions; errors surface verbatim.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { faNumber, toEnDigits } from '@/lib/fa';
import {
  addDeskCheque, addDeskDiscount, addDeskLoan, addDeskSponsorship,
  chargeDeskFormula, chargeSpecialTerm, clearDeskCheque, previewSpecialTerm, deleteDeskCheque, deleteDeskDiscount,
  deleteDeskLoan, deleteDeskSponsorship, getDeskManage, reviewDeskLoan,
  setDeskChequeStatus, setDeskDiscountStatus, setDeskLoanStatus,
  setDeskSponsorshipStatus, type DeskManage,
} from '@/lib/finance-desk-manage-api';
import { isoToJalaliFa, jalaliInputToIso } from '@/lib/finance-wave-c-api';
import { adjustLedger } from '@/lib/admin-api';

const errText = (e: unknown) => (e instanceof Error ? e.message : 'عملیات ناموفق بود.');
const parseRial = (s: string): number => {
  const d = toEnDigits(s).replace(/[^0-9]/g, '');
  return d ? Number(d) : 0;
};
const parseNum = (s: string): number | null => {
  const d = toEnDigits(s).replace(/[^0-9.]/g, '');
  if (!d) return null;
  const n = Number(d);
  return Number.isFinite(n) ? n : null;
};

const STATUS_FA: Record<string, string> = {
  PENDING: 'در انتظار', APPROVED: 'تأییدشده', REJECTED: 'ردشده',
  CONFIRMED: 'تأییدشده', PAID: 'پرداخت‌شده', CLEARED: 'وصول‌شده',
  BOUNCED: 'برگشتی', RETURNED: 'برگشت به دانشجو', CANCELLED: 'لغوشده',
  ACTIVE: 'فعال', SETTLED: 'تسویه‌شده',
};
const APPLIES_FA: Record<string, string> = {
  FIXED: 'شهریهٔ ثابت', VARIABLE: 'شهریهٔ متغیر', BOTH: 'هر دو', TOTAL: 'کل شهریه',
};

type Tab = 'discount' | 'sponsorship' | 'cheque' | 'loan' | 'formula';
const TABS: { key: Tab; label: string }[] = [
  { key: 'discount', label: '🎁 تخفیف‌ها' },
  { key: 'sponsorship', label: '🏛️ بنیاد / اسپانسر' },
  { key: 'cheque', label: '🧾 چک‌ها' },
  { key: 'loan', label: '🏦 وام‌ها' },
  { key: 'formula', label: '🧮 فرمول و دفتر' },
];

export function FinanceStudentManage({ studentId }: { studentId: number }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('discount');
  const [notice, setNotice] = useState<string | null>(null);
  const manage = useQuery({
    queryKey: ['finance-desk-manage', studentId],
    queryFn: () => getDeskManage(studentId),
  });
  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      setNotice('✅ عملیات با موفقیت انجام شد.');
      qc.invalidateQueries({ queryKey: ['finance-desk-manage', studentId] });
      qc.invalidateQueries({ queryKey: ['finance-desk'] });
      qc.invalidateQueries({ queryKey: ['admin-student-finance', studentId] });
    },
    onError: (e) => setNotice(`⚠️ ${errText(e)}`),
  });
  const act = (fn: () => Promise<unknown>) => run.mutate(fn);
  const confirmAct = (msg: string, fn: () => Promise<unknown>) => {
    if (window.confirm(msg)) act(fn);
  };

  if (manage.isLoading) return <Skeleton className="h-64 w-full" />;
  if (manage.isError || !manage.data) {
    return (
      <Card><CardContent className="p-4 text-sm text-rose-700">
        بارگذاری پنل عملیاتی ناموفق بود: {errText(manage.error)}
      </CardContent></Card>
    );
  }
  const m = manage.data;
  const busy = run.isPending;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">🛠️ پنل عملیاتی پروندهٔ مالی (ویرایش تعبیه‌شده)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="بخش‌های پنل عملیاتی">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${tab === t.key
                ? 'border-emerald-700 bg-emerald-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
              {t.label}
            </button>
          ))}
        </div>
        {notice && (
          <p role="status" className={`rounded-lg border px-3 py-2 text-xs font-bold ${
            notice.startsWith('✅')
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'}`}>{notice}</p>
        )}
        {tab === 'discount' && <DiscountTab m={m} busy={busy} act={act} confirmAct={confirmAct} />}
        {tab === 'sponsorship' && <SponsorshipTab m={m} busy={busy} act={act} confirmAct={confirmAct} />}
        {tab === 'cheque' && <ChequeTab m={m} busy={busy} act={act} confirmAct={confirmAct} />}
        {tab === 'loan' && <LoanTab m={m} busy={busy} act={act} confirmAct={confirmAct} />}
        {tab === 'formula' && <FormulaTab m={m} busy={busy} act={act} confirmAct={confirmAct} />}
      </CardContent>
    </Card>
  );
}

type Act = (fn: () => Promise<unknown>) => void;
type ConfirmAct = (msg: string, fn: () => Promise<unknown>) => void;
interface TabProps { m: DeskManage; busy: boolean; act: Act; confirmAct: ConfirmAct }

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-[11px]">{label}</Label>
      {children}
    </div>
  );
}
const selectCls = 'h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm';
function TermSelect({ m, value, onChange, required }: {
  m: DeskManage; value: string; onChange: (v: string) => void; required?: boolean;
}) {
  return (
    <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{required ? '— انتخاب نیمسال —' : 'همهٔ نیمسال‌ها'}</option>
      {m.terms.map((t) => (
        <option key={t.id} value={t.id}>{t.termTitle}{t.isCurrent ? ' (جاری)' : ''}</option>
      ))}
    </select>
  );
}
function StatusBadge({ status }: { status: string }) {
  const tone = ['APPROVED', 'CONFIRMED', 'PAID', 'CLEARED', 'ACTIVE', 'SETTLED'].includes(status)
    ? 'bg-emerald-100 text-emerald-800'
    : ['REJECTED', 'BOUNCED', 'CANCELLED'].includes(status)
      ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800';
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${tone}`}>
      {STATUS_FA[status] ?? status}
    </span>
  );
}
function Empty({ text }: { text: string }) {
  return <p className="py-3 text-center text-xs text-slate-400">{text}</p>;
}
const termTitle = (m: DeskManage, id: number | null) =>
  id ? (m.terms.find((t) => t.id === id)?.termTitle ?? `#${id}`) : 'همهٔ نیمسال‌ها';

// ── Discount ────────────────────────────────────────────────────────────────
function DiscountTab({ m, busy, act, confirmAct }: TabProps) {
  const [typeId, setTypeId] = useState('');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [termId, setTermId] = useState('');
  const [appliesTo, setAppliesTo] = useState('BOTH');
  const [reason, setReason] = useState('');
  const type = m.discountTypes.find((t) => t.id === Number(typeId));
  const kind = type?.kind === 'FIXED' ? 'FIXED' : 'PERCENT';
  return (
    <div className="space-y-3">
      <form className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => addDeskDiscount({
            studentId: m.studentId,
            termId: termId ? Number(termId) : null,
            discountTypeId: Number(typeId), kind,
            percent: kind === 'PERCENT' ? parseNum(percent) : null,
            amount: kind === 'FIXED' ? parseRial(amount) : null,
            appliesTo, reason,
          }));
        }}>
        <Field label="نوع تخفیف">
          <select required className={selectCls} value={typeId}
            onChange={(e) => setTypeId(e.target.value)}>
            <option value="">— انتخاب نوع —</option>
            {m.discountTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}{t.maxPercent != null ? ` (سقف ${faNumber(t.maxPercent)}٪)` : ''}
                {t.requiresApproval ? ' — نیازمند تأیید' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="شیوه (از نوع تخفیف)">
          <Input disabled value={kind === 'FIXED' ? 'مبلغ ثابت (ریال)' : 'درصدی'} />
        </Field>
        {kind === 'PERCENT' ? (
          <Field label={`درصد${type?.maxPercent != null ? ` (حداکثر ${faNumber(type.maxPercent)})` : ''}`}>
            <Input required inputMode="decimal" value={percent}
              onChange={(e) => setPercent(e.target.value)} placeholder="مثلاً ۲۰" />
          </Field>
        ) : (
          <Field label="مبلغ (ریال)">
            <Input required inputMode="numeric" value={amount}
              onChange={(e) => setAmount(e.target.value)} placeholder="مثلاً ۵٬۰۰۰٬۰۰۰" />
          </Field>
        )}
        <Field label={kind === 'FIXED' ? 'نیمسال (الزامی برای مبلغ ثابت)' : 'نیمسال'}>
          <TermSelect m={m} value={termId} onChange={setTermId} required={kind === 'FIXED'} />
        </Field>
        <Field label="اعمال بر">
          <select className={selectCls} value={appliesTo}
            onChange={(e) => setAppliesTo(e.target.value)}>
            {Object.entries(APPLIES_FA).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="دلیل / توضیح">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <Button type="submit" size="sm" disabled={busy || !typeId}>ثبت تخفیف</Button>
        </div>
      </form>
      {m.discounts.length === 0 ? <Empty text="تخفیفی ثبت نشده است." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-right text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-500">
              {['نوع', 'مقدار', 'نیمسال', 'اعمال بر', 'وضعیت', 'عملیات'].map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-bold">{h}</th>))}
            </tr></thead>
            <tbody>
              {m.discounts.map((d) => (
                <tr key={d.id} className="border-b border-slate-100">
                  <td className="px-2 py-1.5 font-bold">{d.typeTitle ?? '—'}
                    {d.reason ? <span className="block font-normal text-slate-400">{d.reason}</span> : null}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">
                    {d.kind === 'PERCENT' ? `${faNumber(d.percent)}٪` : `${faNumber(d.amount)} ریال`}
                  </td>
                  <td className="px-2 py-1.5">{termTitle(m, d.termId)}</td>
                  <td className="px-2 py-1.5">{APPLIES_FA[d.appliesTo] ?? d.appliesTo}</td>
                  <td className="px-2 py-1.5"><StatusBadge status={d.status} /></td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {d.status === 'PENDING' && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => act(() => setDeskDiscountStatus(d.id, 'APPROVED'))}>تأیید</Button>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => confirmAct('تخفیف رد شود؟',
                              () => setDeskDiscountStatus(d.id, 'REJECTED'))}>رد</Button>
                        </>
                      )}
                      {d.status !== 'APPROVED' && (
                        <Button size="sm" variant="ghost" disabled={busy}
                          onClick={() => confirmAct('تخفیف حذف شود؟',
                            () => deleteDeskDiscount(d.id))}>حذف</Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        تأیید/رد تخفیف در انتظار باید توسط شخصی غیر از ثبت‌کننده انجام شود؛ تخفیف تأییدشده قابل حذف نیست.
      </p>
    </div>
  );
}

// ── Sponsorship ─────────────────────────────────────────────────────────────
function SponsorshipTab({ m, busy, act, confirmAct }: TabProps) {
  const [sponsorId, setSponsorId] = useState('');
  const [kind, setKind] = useState('PERCENT');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [termId, setTermId] = useState('');
  const [appliesTo, setAppliesTo] = useState('BOTH');
  const [referenceNo, setReferenceNo] = useState('');
  return (
    <div className="space-y-3">
      <form className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => addDeskSponsorship({
            studentId: m.studentId, termId: termId ? Number(termId) : null,
            sponsorId: Number(sponsorId), coverageKind: kind,
            percent: kind === 'PERCENT' ? parseNum(percent) : null,
            amount: kind === 'FIXED' ? parseRial(amount) : null,
            appliesTo, referenceNo,
          }));
        }}>
        <Field label="بنیاد / اسپانسر">
          <select required className={selectCls} value={sponsorId}
            onChange={(e) => setSponsorId(e.target.value)}>
            <option value="">— انتخاب بنیاد —</option>
            {m.sponsors.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </Field>
        <Field label="شیوهٔ پوشش">
          <select className={selectCls} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="PERCENT">درصدی</option>
            <option value="FIXED">مبلغ ثابت (ریال)</option>
          </select>
        </Field>
        {kind === 'PERCENT' ? (
          <Field label="درصد پوشش">
            <Input required inputMode="decimal" value={percent}
              onChange={(e) => setPercent(e.target.value)} />
          </Field>
        ) : (
          <Field label="مبلغ (ریال)">
            <Input required inputMode="numeric" value={amount}
              onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}
        <Field label="نیمسال"><TermSelect m={m} value={termId} onChange={setTermId} /></Field>
        <Field label="اعمال بر">
          <select className={selectCls} value={appliesTo}
            onChange={(e) => setAppliesTo(e.target.value)}>
            {Object.entries(APPLIES_FA).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="شمارهٔ مرجع / نامه">
          <Input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <Button type="submit" size="sm" disabled={busy || !sponsorId}>ثبت پوشش</Button>
        </div>
      </form>
      {m.sponsorships.length === 0 ? <Empty text="پوشش بنیادی ثبت نشده است." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-right text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-500">
              {['بنیاد', 'مقدار', 'نیمسال', 'مرجع', 'وضعیت', 'عملیات'].map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-bold">{h}</th>))}
            </tr></thead>
            <tbody>
              {m.sponsorships.map((s) => (
                <tr key={s.id} className="border-b border-slate-100">
                  <td className="px-2 py-1.5 font-bold">{s.sponsorTitle ?? '—'}</td>
                  <td className="px-2 py-1.5 tabular-nums">
                    {s.coverageKind === 'PERCENT'
                      ? `ثابت ${faNumber(s.fixedPercent)}٪ · متغیر ${faNumber(s.variablePercent)}٪`
                      : `${faNumber(s.amount)} ریال`}
                  </td>
                  <td className="px-2 py-1.5">{termTitle(m, s.termId)}</td>
                  <td className="px-2 py-1.5">{s.referenceNo ?? '—'}</td>
                  <td className="px-2 py-1.5"><StatusBadge status={s.status} /></td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {s.status === 'PENDING' && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => act(() => setDeskSponsorshipStatus(s.id, 'CONFIRMED'))}>تأیید</Button>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => confirmAct('پوشش رد شود؟',
                              () => setDeskSponsorshipStatus(s.id, 'REJECTED'))}>رد</Button>
                        </>
                      )}
                      {(s.status === 'PENDING' || s.status === 'CONFIRMED') && (
                        <Button size="sm" variant="outline" disabled={busy}
                          onClick={() => act(() => setDeskSponsorshipStatus(s.id, 'PAID'))}>پرداخت‌شده</Button>
                      )}
                      {s.status !== 'CONFIRMED' && s.status !== 'PAID' && (
                        <Button size="sm" variant="ghost" disabled={busy}
                          onClick={() => confirmAct('پوشش حذف شود؟',
                            () => deleteDeskSponsorship(s.id))}>حذف</Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        پوشش با وضعیت «در انتظار» ثبت می‌شود و تأیید/پرداخت آن باید توسط شخصی غیر از ثبت‌کننده باشد.
      </p>
    </div>
  );
}

// ── Cheque ──────────────────────────────────────────────────────────────────
function ChequeTab({ m, busy, act, confirmAct }: TabProps) {
  const [chequeNo, setChequeNo] = useState('');
  const [bankName, setBankName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [amount, setAmount] = useState('');
  const [dueJalali, setDueJalali] = useState('');
  const [termId, setTermId] = useState('');
  const [note, setNote] = useState('');
  return (
    <div className="space-y-3">
      <form className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const iso = jalaliInputToIso(dueJalali);
          if (!iso) { window.alert('تاریخ سررسید را به‌صورت شمسی وارد کنید؛ مثلاً 1404/09/15'); return; }
          act(() => addDeskCheque({
            studentId: m.studentId, termId: termId ? Number(termId) : null,
            chequeNo, bankName, branchCode, amount: parseRial(amount),
            dueDate: iso, note,
          }));
        }}>
        <Field label="شمارهٔ چک">
          <Input required value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
        </Field>
        <Field label="بانک">
          <Input value={bankName} onChange={(e) => setBankName(e.target.value)} />
        </Field>
        <Field label="کد شعبه">
          <Input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} />
        </Field>
        <Field label="مبلغ (ریال)">
          <Input required inputMode="numeric" value={amount}
            onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="سررسید (شمسی)">
          <Input required dir="ltr" value={dueJalali} placeholder="1404/09/15"
            onChange={(e) => setDueJalali(e.target.value)} />
        </Field>
        <Field label="نیمسال"><TermSelect m={m} value={termId} onChange={setTermId} /></Field>
        <Field label="یادداشت">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <Button type="submit" size="sm" disabled={busy}>ثبت چک</Button>
        </div>
      </form>
      {m.cheques.length === 0 ? <Empty text="چکی ثبت نشده است." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-right text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-500">
              {['شمارهٔ چک', 'بانک', 'مبلغ', 'سررسید', 'نیمسال', 'وضعیت', 'عملیات'].map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-bold">{h}</th>))}
            </tr></thead>
            <tbody>
              {m.cheques.map((c) => (
                <tr key={c.id} className="border-b border-slate-100">
                  <td className="px-2 py-1.5 font-bold" dir="ltr">{c.chequeNo}</td>
                  <td className="px-2 py-1.5">{c.bankName ?? '—'}{c.branchCode ? ` (${c.branchCode})` : ''}</td>
                  <td className="px-2 py-1.5 tabular-nums">{faNumber(c.amount)} ریال</td>
                  <td className="px-2 py-1.5">{isoToJalaliFa(c.dueDate)}</td>
                  <td className="px-2 py-1.5">{termTitle(m, c.termId)}</td>
                  <td className="px-2 py-1.5"><StatusBadge status={c.status} /></td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {c.status !== 'CLEARED' && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => confirmAct(
                              `چک ${c.chequeNo} به مبلغ ${faNumber(c.amount)} ریال وصول و در دفتر مالی ثبت شود؟`,
                              () => clearDeskCheque(c.id))}>وصول</Button>
                          {c.status !== 'BOUNCED' && (
                            <Button size="sm" variant="outline" disabled={busy}
                              onClick={() => confirmAct('چک برگشتی ثبت شود؟',
                                () => setDeskChequeStatus(c.id, 'BOUNCED'))}>برگشتی</Button>
                          )}
                          {c.status !== 'PENDING' && (
                            <Button size="sm" variant="outline" disabled={busy}
                              onClick={() => act(() => setDeskChequeStatus(c.id, 'PENDING'))}>در جریان</Button>
                          )}
                          {c.status !== 'RETURNED' && (
                            <Button size="sm" variant="outline" disabled={busy}
                              onClick={() => confirmAct('چک به دانشجو برگشت داده شود؟',
                                () => setDeskChequeStatus(c.id, 'RETURNED'))}>برگشت به دانشجو</Button>
                          )}
                          <Button size="sm" variant="ghost" disabled={busy}
                            onClick={() => confirmAct('چک حذف شود؟',
                              () => deleteDeskCheque(c.id))}>حذف</Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        وصول چک هم‌زمان یک ردیف پرداخت در دفتر مالی ثبت می‌کند؛ چک وصول‌شده قابل تغییر یا حذف نیست.
      </p>
    </div>
  );
}

// ── Loan ────────────────────────────────────────────────────────────────────
const LARGE_LOAN = 100_000_000;
function LoanTab({ m, busy, act, confirmAct }: TabProps) {
  const [productId, setProductId] = useState('');
  const [fundId, setFundId] = useState('');
  const [lender, setLender] = useState('');
  const [loanCode, setLoanCode] = useState('');
  const [amount, setAmount] = useState('');
  const [installments, setInstallments] = useState('');
  const [firstDue, setFirstDue] = useState('');
  const [termId, setTermId] = useState('');
  const [note, setNote] = useState('');
  const product = m.loanProducts.find((p) => p.id === Number(productId));
  return (
    <div className="space-y-3">
      <form className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const iso = firstDue ? jalaliInputToIso(firstDue) : '';
          if (firstDue && !iso) { window.alert('تاریخ اولین قسط را شمسی وارد کنید؛ مثلاً 1404/09/15'); return; }
          act(() => addDeskLoan({
            studentId: m.studentId, termId: termId ? Number(termId) : null,
            loanProductId: productId ? Number(productId) : null,
            welfareFundId: fundId ? Number(fundId) : null,
            lender: lender || (product?.title ?? ''), loanCode,
            amount: parseRial(amount),
            installments: installments ? parseNum(installments) : null,
            firstDueDate: iso ?? '', note,
          }));
        }}>
        <Field label="محصول وام (اختیاری)">
          <select className={selectCls} value={productId}
            onChange={(e) => setProductId(e.target.value)}>
            <option value="">— بدون محصول —</option>
            {m.loanProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}{p.maxAmount ? ` (سقف ${faNumber(p.maxAmount)} ریال)` : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="صندوق رفاه (اختیاری)">
          <select className={selectCls} value={fundId} onChange={(e) => setFundId(e.target.value)}>
            <option value="">— بدون صندوق —</option>
            {m.welfareFunds.map((f) => (
              <option key={f.id} value={f.id}>{f.title}</option>
            ))}
          </select>
        </Field>
        <Field label="وام‌دهنده">
          <Input required={!product} value={lender} onChange={(e) => setLender(e.target.value)}
            placeholder={product ? product.title : 'نام بانک / صندوق'} />
        </Field>
        <Field label="مبلغ (ریال)">
          <Input required inputMode="numeric" value={amount}
            onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="تعداد اقساط">
          <Input inputMode="numeric" value={installments}
            onChange={(e) => setInstallments(e.target.value)} />
        </Field>
        <Field label="اولین قسط (شمسی)">
          <Input dir="ltr" value={firstDue} placeholder="1404/09/15"
            onChange={(e) => setFirstDue(e.target.value)} />
        </Field>
        <Field label="کد وام">
          <Input value={loanCode} onChange={(e) => setLoanCode(e.target.value)} />
        </Field>
        <Field label="نیمسال"><TermSelect m={m} value={termId} onChange={setTermId} /></Field>
        <Field label="یادداشت">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <Button type="submit" size="sm" disabled={busy}>ثبت وام</Button>
        </div>
      </form>
      {m.loans.length === 0 ? <Empty text="وامی ثبت نشده است." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-right text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-500">
              {['وام‌دهنده / محصول', 'صندوق رفاه', 'مبلغ', 'اقساط', 'نیمسال', 'وضعیت', 'عملیات'].map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-bold">{h}</th>))}
            </tr></thead>
            <tbody>
              {m.loans.map((l) => (
                <tr key={l.id} className="border-b border-slate-100">
                  <td className="px-2 py-1.5 font-bold">
                    {l.productTitle ?? l.lender}
                    {l.loanCode ? <span className="block font-normal text-slate-400">کد {l.loanCode}</span> : null}
                  </td>
                  <td className="px-2 py-1.5">{l.welfareFundTitle ?? '—'}</td>
                  <td className="px-2 py-1.5 tabular-nums">{faNumber(l.amount)} ریال</td>
                  <td className="px-2 py-1.5 tabular-nums">
                    {l.installments ? faNumber(l.installments) : '—'}
                    {l.firstDueDate ? ` · از ${isoToJalaliFa(l.firstDueDate)}` : ''}
                  </td>
                  <td className="px-2 py-1.5">{termTitle(m, l.termId)}</td>
                  <td className="px-2 py-1.5"><StatusBadge status={l.status} /></td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {l.status === 'ACTIVE' && l.amount > LARGE_LOAN && (
                        <Button size="sm" variant="outline" disabled={busy}
                          title="بازبینی وام بزرگ پیش از تسویه (شخصی غیر از ثبت‌کننده)"
                          onClick={() => act(() => reviewDeskLoan(l.id))}>بازبینی</Button>
                      )}
                      {l.status === 'ACTIVE' && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => confirmAct('وام تسویه‌شده ثبت شود؟',
                              () => setDeskLoanStatus(l.id, 'SETTLED'))}>تسویه</Button>
                          <Button size="sm" variant="outline" disabled={busy}
                            onClick={() => confirmAct('وام لغو شود؟',
                              () => setDeskLoanStatus(l.id, 'CANCELLED'))}>لغو</Button>
                        </>
                      )}
                      {l.status !== 'SETTLED' && (
                        <Button size="sm" variant="ghost" disabled={busy}
                          onClick={() => confirmAct('وام حذف شود؟',
                            () => deleteDeskLoan(l.id))}>حذف</Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        تغییر وضعیت وام باید توسط شخصی غیر از ثبت‌کننده باشد؛ تسویهٔ وام بالای {faNumber(LARGE_LOAN)} ریال
        نیازمند بازبینی قبلی شخص سومی است.
      </p>
    </div>
  );
}

// ── Formula / enhanced / manual ledger ──────────────────────────────────────
function FormulaTab({ m, busy, act, confirmAct }: TabProps) {
  const current = m.terms.find((t) => t.isCurrent) ?? m.terms[0];
  const [termId, setTermId] = useState(current ? String(current.id) : '');
  const [ledgerType, setLedgerType] = useState('CHARGE');
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerDesc, setLedgerDesc] = useState('');
  const specialQ = useQuery({
    queryKey: ['special-term', m.studentId, termId],
    queryFn: () => previewSpecialTerm(m.studentId, Number(termId)),
    enabled: !!termId,
  });
  const special = specialQ.data?.preview;
  const f = m.formula?.formulaId ? m.formula : null;
  const en = m.enhanced;
  const showEnhanced = en && (en.fixedCoefficient !== 1 || en.variableCoefficient !== 1
    || en.subjectFeesTotal !== 0 || en.overrideReason);
  return (
    <div className="space-y-3">
      {showEnhanced && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs">
          <h4 className="mb-2 font-black text-indigo-900">
            ⚙️ شهریهٔ پیشرفتهٔ نیمسال جاری ({en.termTitle})
          </h4>
          <div className="grid gap-2 sm:grid-cols-3">
            <p>ثابت: {faNumber(en.fixed)} × ضریب {faNumber(en.fixedCoefficient)} ={' '}
              <b className="tabular-nums">{faNumber(en.fixedAfterCoefficient)} ریال</b></p>
            <p>متغیر: {faNumber(en.variable)} × ضریب {faNumber(en.variableCoefficient)} ={' '}
              <b className="tabular-nums">{faNumber(en.variableAfterCoefficient)} ریال</b></p>
            <p>مبالغ موضوعی: +{faNumber(en.subjectAdditive)} / −{faNumber(en.subjectDeductive)} ={' '}
              <b className="tabular-nums">{faNumber(en.subjectFeesTotal)} ریال</b></p>
          </div>
          <p className="mt-2 font-black">جمع شهریهٔ پیشرفته:{' '}
            <span className="tabular-nums">{faNumber(en.total)} ریال</span></p>
          {en.overrideReason && (
            <p className="mt-1 text-indigo-700">فرمول ویژهٔ دانشجو: {en.overrideReason}</p>
          )}
        </div>
      )}
      {f ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <h4 className="mb-2 font-black">
            🧮 فرمول شهریهٔ نیمسال جاری ({f.termTitle}) — «{f.title}»
            {f.mode === 'override' ? ' (ویژهٔ دانشجو)' : ''}
          </h4>
          <div className="grid gap-2 sm:grid-cols-3">
            <p>نظری: {faNumber(f.theoryUnits)} واحد × {faNumber(f.theoryRate)}</p>
            <p>عملی: {faNumber(f.practicalUnits)} واحد × {faNumber(f.practicalRate)}</p>
            <p>عمومی: {faNumber(f.generalUnits)} واحد × {faNumber(f.generalRate)}</p>
            <p>ثابت فرمول: <b className="tabular-nums">{faNumber(f.fixedAmount)} ریال</b></p>
            <p>متغیر فرمول: <b className="tabular-nums">{faNumber(f.variableAmount)} ریال</b></p>
            <p>جمع: <b className="tabular-nums">{faNumber(f.total)} ریال</b></p>
          </div>
        </div>
      ) : (
        <Empty text="برای نیمسال جاری فرمول شهریه‌ای یافت نشد." />
      )}
      <form className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!termId) return;
          confirmAct('شهریه بر اساس فرمول در دفتر مالی شارژ شود؟',
            () => chargeDeskFormula(m.studentId, Number(termId)));
        }}>
        <Field label="شارژ شهریه بر اساس فرمول — نیمسال">
          <TermSelect m={m} value={termId} onChange={setTermId} required />
        </Field>
        <div className="flex items-end">
          <Button type="submit" size="sm" disabled={busy || !termId}>شارژ فرمولی</Button>
        </div>
      </form>
      {special?.special && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
          <h4 className="mb-1 font-black text-amber-900">
            وضعیت ویژهٔ نیمسال: «{special.special.statusTitle}»
            {special.exempt ? ' — معاف از سیستم شهریه (مبلغ صورتحساب صفر)' : ''}
          </h4>
          <p>{special.special.note}</p>
          <p className="mt-1">مبلغ فرمول: <b className="tabular-nums">
            {faNumber(special.special.charge.total)} ریال</b></p>
          <Button type="button" size="sm" className="mt-2" disabled={busy || !termId}
            onClick={() => confirmAct('فاکتور وضعیت ویژه در دفتر مالی صادر/به‌روز شود؟',
              () => chargeSpecialTerm(m.studentId, Number(termId)))}>
            صدور فاکتور وضعیت ویژه
          </Button>
        </div>
      )}
      <form className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!termId) return;
          act(() => adjustLedger({
            studentId: m.studentId, transactionType: ledgerType,
            amount: parseRial(ledgerAmount), description: ledgerDesc,
          }));
        }}>
        <Field label="ثبت دستی در دفتر — نیمسال">
          <TermSelect m={m} value={termId} onChange={setTermId} required />
        </Field>
        <Field label="نوع">
          <select className={selectCls} value={ledgerType}
            onChange={(e) => setLedgerType(e.target.value)}>
            <option value="CHARGE">بدهی (شارژ)</option>
            <option value="PAYMENT">پرداخت</option>
            <option value="CREDIT">اعتبار</option>
            <option value="DISCOUNT_FIXED">تخفیف ثابت</option>
          </select>
        </Field>
        <Field label="مبلغ (ریال)">
          <Input required inputMode="numeric" value={ledgerAmount}
            onChange={(e) => setLedgerAmount(e.target.value)} />
        </Field>
        <Field label="توضیح">
          <Input value={ledgerDesc} onChange={(e) => setLedgerDesc(e.target.value)} />
        </Field>
        <div className="flex items-end">
          <Button type="submit" size="sm" variant="outline" disabled={busy || !termId}>
            ثبت در دفتر
          </Button>
        </div>
      </form>
    </div>
  );
}
