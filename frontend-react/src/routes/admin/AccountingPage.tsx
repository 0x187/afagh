// ═══ GL accounting — port of admin/accounting (AccountingClient) ═══
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Fragment, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber, faRial, toEnDigits } from '@/lib/fa';
import {
  getAccountingPage, glBackfill, glClosePeriod, glCreateAccount, glManualVoucher,
  glOpeningBalance, glReopenPeriod, glReverseVoucher, glSaveRule, glSetAccountFlag,
  isoToJalaliFa, jalaliInputToIso, parseRialInput, todayJalaliInput,
  type AccountingPageData, type GlAccount, type GlBackfillResult, type GlLineInput,
  type GlReconciliation, type GlVoucher,
} from '@/lib/finance-wave-c-api';

const ACCOUNT_TYPE_FA: Record<string, string> = {
  ASSET: 'دارایی', LIABILITY: 'بدهی', EQUITY: 'سرمایه', REVENUE: 'درآمد', EXPENSE: 'هزینه',
};
const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const;
const SIDE_FA: Record<string, string> = { DEBIT: 'بدهکار', CREDIT: 'بستانکار' };
const VOUCHER_STATUS_FA: Record<string, string> = { POSTED: 'ثبت‌شده', REVERSED: 'برگشت‌خورده', DRAFT: 'پیش‌نویس' };
const SOURCE_FA: Record<string, string> = {
  LEDGER: 'دفتر دانشجو', MANUAL: 'دستی', OPENING: 'افتتاحیه', PAYROLL: 'حقوق و دستمزد',
  EXPENSE: 'هزینه', CONTRACTOR: 'پیمانکار', BACKFILL: 'بازسازی',
};
const PERIOD_STATUS_FA: Record<string, string> = { OPEN: 'باز', CLOSED: 'بسته' };
const EVENT_TYPES: { key: string; label: string }[] = [
  { key: 'TUITION_FIXED', label: 'شهریهٔ ثابت' },
  { key: 'TUITION_VARIABLE', label: 'شهریهٔ متغیر' },
  { key: 'TUITION_CHARGE', label: 'شهریه (موتور یکپارچه)' },
  { key: 'CHARGE', label: 'شارژ دستی' },
  { key: 'PAYMENT', label: 'پرداخت' },
  { key: 'POS_PAYMENT', label: 'پرداخت کارت‌خوان' },
  { key: 'POS_REFUND', label: 'برگشت کارت‌خوان' },
  { key: 'CREDIT', label: 'بستانکاری' },
  { key: 'LOAN', label: 'وام' },
  { key: 'SPONSORSHIP', label: 'پوشش بنیاد' },
  { key: 'DISCOUNT_FIXED', label: 'تخفیف شهریهٔ ثابت' },
  { key: 'DISCOUNT_VARIABLE', label: 'تخفیف شهریهٔ متغیر' },
  { key: 'SUBJECT_ADDITIVE', label: 'افزایش موضوعی' },
  { key: 'SUBJECT_DEDUCTIVE', label: 'کاهش موضوعی' },
  { key: 'TUITION_ADJUST_INC', label: 'تعدیل افزایشی شهریه' },
  { key: 'TUITION_ADJUST_DEC', label: 'تعدیل کاهشی شهریه' },
  { key: 'TUITION_BATES', label: 'تخفیف سما (بیتس)' },
  { key: 'TUITION_BATES_FIXED', label: 'تخفیف ثابت (سما)' },
  { key: 'TUITION_BATES_VARIABLE', label: 'تخفیف متغیر (سما)' },
  { key: 'TUITION_BATES_AMOUNT', label: 'تخفیف مبلغی (سما)' },
];

type TabKey = 'accounts' | 'rules' | 'periods' | 'vouchers' | 'rebuild' | 'opening';
const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: 'accounts', label: 'حساب‌ها', icon: '🗂️' },
  { key: 'rules', label: 'قواعد نگاشت', icon: '🔗' },
  { key: 'periods', label: 'دوره‌ها', icon: '🗓️' },
  { key: 'vouchers', label: 'اسناد', icon: '🧾' },
  { key: 'rebuild', label: 'بازسازی', icon: '🔄' },
  { key: 'opening', label: 'ماندهٔ افتتاحیه', icon: '🏁' },
];

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-xs';

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'rose' | 'amber' | 'emerald' }) {
  const cls = tone === 'rose' ? 'text-rose-700' : tone === 'amber' ? 'text-amber-700' : tone === 'emerald' ? 'text-emerald-700' : '';
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={`text-sm font-black ${cls}`}>{value}</div>
    </div>
  );
}

export function AdminAccountingPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabKey>('accounts');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-accounting'], queryFn: getAccountingPage, staleTime: 10_000,
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin-accounting'] }); };
  const notify = (ok: boolean, text: string) => setMsg({ ok, text });

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error || !data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm text-rose-700">
        {error instanceof Error ? error.message : 'بارگذاری حسابداری ناموفق بود.'}
      </CardContent></Card>
    );
  }
  if (data.locked) {
    return (
      <div className="mx-auto max-w-xl">
        <Card className="border-rose-200 bg-rose-50">
          <CardContent className="p-6 text-center">
            <div className="text-3xl" aria-hidden>🔒</div>
            <h1 className="mt-2 text-sm font-black text-rose-900">دانشگاه فعال مشخص نیست</h1>
            <p className="mt-2 text-xs leading-6 text-rose-800">
              برای ورود به حسابداری، ابتدا باید یک دانشگاهِ واقعی در دامنهٔ دسترسیِ شما انتخاب شود. تا آن زمان هیچ
              دادهٔ مالی خوانده یا نوشته نمی‌شود.
            </p>
            <Link to="/admin" className="mt-4 inline-block rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800">
              بازگشت به داشبورد
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const openPeriods = data.periods.filter((p) => p.status === 'OPEN').length;
  const unbalanced = data.vouchers.filter((v) => Math.round(v.totalDebit) !== Math.round(v.totalCredit)).length;
  const trial = data.trial;

  return (
    <div className="space-y-3">
      <Card className="border-0 bg-gradient-to-l from-indigo-900 via-slate-900 to-slate-950 text-white">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h1 className="text-base font-black sm:text-lg"><span aria-hidden>📒</span> حسابداری و دفتر کل</h1>
            <p className="mt-0.5 max-w-2xl text-xs text-indigo-100">
              کدینگ حساب، قواعدِ نگاشتِ رویداد‌های مالی، دوره‌های ماهانه، اسنادِ دستی و افتتاحیه، و بازسازیِ دفتر کل از
              دفتر مالی دانشجو — همه در یک صفحه.
            </p>
            <p className="mt-1 text-xs"><span aria-hidden>🏛️</span> {data.universityTitle}</p>
          </div>
          <div className="flex gap-4 text-center">
            <div><div className="text-lg font-black">{faNumber(data.accounts.length)}</div><div className="text-[11px] opacity-80">حساب‌ها</div></div>
            <div><div className="text-lg font-black">{faNumber(openPeriods)}</div><div className="text-[11px] opacity-80">دورهٔ باز</div></div>
            <div><div className="text-lg font-black">{faNumber(unbalanced)}</div><div className="text-[11px] opacity-80">سندِ ناتراز (۱۰۰ سند آخر)</div></div>
          </div>
        </CardContent>
      </Card>

      {msg ? (
        <div className={`rounded-xl border px-4 py-2 text-xs ${msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
          {msg.text}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            تراز آزمایشی دورهٔ {trial.periodTitle ? faDigits(trial.periodTitle) : '—'}
            <span className="ms-2 text-[11px] font-normal text-muted-foreground">
              {trial.from ? `${isoToJalaliFa(trial.from)} تا ${isoToJalaliFa(trial.to)}` : 'دوره‌ای برای محاسبهٔ تراز پیدا نشد'}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat label="جمع بدهکار" value={faRial(trial.debit)} />
            <Stat label="جمع بستانکار" value={faRial(trial.credit)} />
            <Stat label="اختلاف" value={faRial(Math.abs(trial.debit - trial.credit))}
              tone={Math.round(trial.debit) === Math.round(trial.credit) ? 'emerald' : 'rose'} />
            <Stat label="حساب‌های دارای گردش" value={faNumber(trial.accountCount)} />
          </div>
          {trial.rows.length ? (
            <div className="flex flex-wrap gap-1.5">
              {trial.rows.map((r) => (
                <Badge key={r.code} variant="secondary" className="text-[11px]">
                  {faDigits(r.code)} {r.name}: {faRial(r.balance)}
                </Badge>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-1" role="tablist" aria-label="بخش‌های حسابداری">
        {TABS.map((t) => (
          <Button key={t.key} size="sm" variant={tab === t.key ? 'default' : 'outline'} role="tab"
            aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
            <span aria-hidden>{t.icon}</span> {t.label}
          </Button>
        ))}
      </div>

      {tab === 'accounts' ? <AccountsTab data={data} onDone={refresh} notify={notify} /> : null}
      {tab === 'rules' ? <RulesTab data={data} onDone={refresh} notify={notify} /> : null}
      {tab === 'periods' ? <PeriodsTab data={data} onDone={refresh} notify={notify} /> : null}
      {tab === 'vouchers' ? <VouchersTab data={data} onDone={refresh} notify={notify} /> : null}
      {tab === 'rebuild' ? <RebuildTab data={data} onDone={refresh} notify={notify} /> : null}
      {tab === 'opening' ? <OpeningTab data={data} onDone={refresh} notify={notify} /> : null}

      <ReconciliationCard reconciliation={data.reconciliation} />
    </div>
  );
}

type TabProps = {
  data: AccountingPageData;
  onDone: () => void;
  notify: (ok: boolean, text: string) => void;
};

function useAction<T>(fn: (v: T) => Promise<unknown>, onDone: () => void, notify: TabProps['notify'], okText: string) {
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { notify(true, okText); onDone(); },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'عملیات ناموفق بود.'),
  });
}

// ── Accounts ──

function AccountsTab({ data, onDone, notify }: TabProps) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('ASSET');
  const [normalSide, setNormalSide] = useState('DEBIT');
  const [parentId, setParentId] = useState('');
  const [isPostable, setIsPostable] = useState(true);
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const create = useAction(
    () => glCreateAccount({
      code, name, type, normalSide,
      parentId: parentId ? Number(parentId) : null, isPostable,
    }),
    onDone, notify, 'حساب جدید ثبت شد.',
  );
  const flag = useMutation({
    mutationFn: (v: { id: number; field: 'isActive' | 'isPostable'; value: boolean }) => glSetAccountFlag(v),
    onSuccess: onDone,
    onError: (e) => notify(false, e instanceof Error ? e.message : 'تغییر وضعیت ناموفق بود.'),
  });

  const byId = useMemo(() => new Map(data.accounts.map((a) => [a.id, a])), [data.accounts]);
  const rows = data.accounts.filter((a) => {
    if (typeFilter && a.type !== typeFilter) return false;
    if (q && !`${a.code} ${a.name}`.includes(toEnDigits(q)) && !a.name.includes(q)) return false;
    return true;
  });

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">افزودن حساب</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-2 md:grid-cols-3 xl:grid-cols-6">
            <div><Label className="text-xs">کد حساب</Label>
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="مثلاً 1102" dir="ltr" /></div>
            <div className="md:col-span-2"><Label className="text-xs">نام حساب</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً حساب‌های دریافتنی دانشجویان — شعبهٔ مرکزی" /></div>
            <div><Label className="text-xs">نوع حساب</Label>
              <select className={selectCls} value={type} onChange={(e) => setType(e.target.value)}>
                {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_FA[t]}</option>)}
              </select></div>
            <div><Label className="text-xs">طرفِ طبیعی</Label>
              <select className={selectCls} value={normalSide} onChange={(e) => setNormalSide(e.target.value)}>
                <option value="DEBIT">بدهکار</option>
                <option value="CREDIT">بستانکار</option>
              </select></div>
            <div><Label className="text-xs">حساب والد (اختیاری)</Label>
              <select className={selectCls} value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">— سطحِ اول —</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{faDigits(a.code)} — {a.name}</option>
                ))}
              </select></div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs font-bold">
              <input type="checkbox" checked={isPostable} onChange={(e) => setIsPostable(e.target.checked)} />
              قابلِ سندزنی باشد (حسابِ برگ)
            </label>
            <Button size="sm" disabled={create.isPending} onClick={() => create.mutate(undefined as never)}>
              افزودن حساب
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">کدینگ حساب‌ها ({faNumber(data.accounts.length)})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Input className="max-w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجوی کد/نام" />
            <select className={`${selectCls} max-w-40`} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">همهٔ انواع</option>
              {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_FA[t]}</option>)}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <caption className="sr-only">فهرست حساب‌های دفتر کل</caption>
              <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
                <th className="p-2">کد</th><th className="p-2">نام</th><th className="p-2">نوع</th>
                <th className="p-2">طرف</th><th className="p-2">والد</th>
                <th className="p-2 text-center">قابلِ سند</th><th className="p-2 text-center">فعال</th>
              </tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} className="border-b border-border/60">
                    <td className="p-2 font-mono">{faDigits(a.code)}</td>
                    <td className="p-2" style={{ paddingInlineStart: `${0.5 + (a.level - 1) * 1}rem` }}>{a.name}</td>
                    <td className="p-2">{ACCOUNT_TYPE_FA[a.type] ?? a.type}</td>
                    <td className="p-2">{SIDE_FA[a.normalSide] ?? a.normalSide}</td>
                    <td className="p-2">{a.parentId ? faDigits(byId.get(a.parentId)?.code ?? '') : '—'}</td>
                    <td className="p-2 text-center">
                      <Button size="sm" variant={a.isPostable ? 'default' : 'outline'} disabled={flag.isPending}
                        onClick={() => flag.mutate({ id: a.id, field: 'isPostable', value: !a.isPostable })}>
                        {a.isPostable ? 'قابلِ سند' : 'تجمیعی'}
                      </Button>
                    </td>
                    <td className="p-2 text-center">
                      <Button size="sm" variant={a.isActive ? 'default' : 'outline'} disabled={flag.isPending}
                        onClick={() => flag.mutate({ id: a.id, field: 'isActive', value: !a.isActive })}>
                        {a.isActive ? 'فعال' : 'غیرفعال'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ── Rules ──

function RulesTab({ data, onDone, notify }: TabProps) {
  const options = useMemo(
    () => data.accounts.filter((a) => a.isActive && a.isPostable), [data.accounts]);
  const byKey = useMemo(() => new Map(data.rules.map((r) => [r.eventKey, r])), [data.rules]);
  const [draft, setDraft] = useState<Record<string, { dr: string; cr: string; active: boolean }>>({});
  const save = useMutation({
    mutationFn: (v: { eventKey: string; debitAccountCode: string; creditAccountCode: string; isActive: boolean }) =>
      glSaveRule(v),
    onSuccess: () => { notify(true, 'قاعدهٔ نگاشت ذخیره شد.'); onDone(); },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'ذخیرهٔ قاعده ناموفق بود.'),
  });

  const valueOf = (key: string) => {
    const d = draft[key];
    if (d) return d;
    const r = byKey.get(key);
    return { dr: r?.debitAccountCode ?? '', cr: r?.creditAccountCode ?? '', active: r?.isActive ?? true };
  };

  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">قواعدِ نگاشتِ رویداد به حساب</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full border-collapse text-right text-xs">
          <caption className="sr-only">قاعده‌های ثبت خودکار سند</caption>
          <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
            <th className="p-2">رویداد (کلید ثابت)</th><th className="p-2">حساب بدهکار</th>
            <th className="p-2">حساب بستانکار</th><th className="p-2 text-center">فعال</th>
            <th className="p-2 text-center">ذخیره</th>
          </tr></thead>
          <tbody>
            {EVENT_TYPES.map((ev) => {
              const v = valueOf(ev.key);
              const exists = byKey.has(ev.key);
              const dirty = Boolean(draft[ev.key]);
              const accountSelect = (side: 'dr' | 'cr') => (
                <select className={selectCls} value={v[side]}
                  onChange={(e) => setDraft((d) => ({ ...d, [ev.key]: { ...valueOf(ev.key), [side]: e.target.value } }))}>
                  <option value="">— انتخاب —</option>
                  {options.map((a) => (
                    <option key={a.id} value={a.code}>{faDigits(a.code)} — {a.name}</option>
                  ))}
                </select>
              );
              return (
                <tr key={ev.key} className="border-b border-border/60">
                  <td className="p-2">
                    <div className="font-bold">{ev.label}</div>
                    <div className="font-mono text-[10px] text-muted-foreground" dir="ltr">{ev.key}</div>
                    {!exists ? <span className="text-[11px] font-bold text-amber-700">تعریف‌نشده</span> : null}
                    {dirty ? <span className="ms-1 text-[11px] font-bold text-indigo-700">• تغییر ذخیره‌نشده</span> : null}
                  </td>
                  <td className="min-w-48 p-2">{accountSelect('dr')}</td>
                  <td className="min-w-48 p-2">{accountSelect('cr')}</td>
                  <td className="p-2 text-center">
                    <input type="checkbox" checked={v.active} aria-label="فعال"
                      onChange={(e) => setDraft((d) => ({ ...d, [ev.key]: { ...valueOf(ev.key), active: e.target.checked } }))} />
                  </td>
                  <td className="p-2 text-center">
                    <Button size="sm" disabled={save.isPending || !v.dr || !v.cr}
                      onClick={() => save.mutate({
                        eventKey: ev.key, debitAccountCode: v.dr, creditAccountCode: v.cr, isActive: v.active,
                      })}>
                      ذخیره
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

// ── Periods ──

function PeriodsTab({ data, onDone, notify }: TabProps) {
  const [target, setTarget] = useState<{ id: number; mode: 'close' | 'reopen'; title: string } | null>(null);
  const [reason, setReason] = useState('');
  const act = useMutation({
    mutationFn: () => (target?.mode === 'close'
      ? glClosePeriod({ periodId: target.id, reason })
      : glReopenPeriod({ periodId: target?.id ?? 0, reason })),
    onSuccess: () => {
      notify(true, target?.mode === 'close' ? 'دوره بسته شد.' : 'دوره بازگشایی شد.');
      setTarget(null); setReason(''); onDone();
    },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'عملیات دوره ناموفق بود.'),
  });

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">دوره‌های مالی ({faNumber(data.periods.length)})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <caption className="sr-only">دوره‌های مالی</caption>
            <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
              <th className="p-2">عنوان دوره</th><th className="p-2">شروع</th><th className="p-2">پایان</th>
              <th className="p-2 text-center">وضعیت</th><th className="p-2">بسته‌شده در</th>
              <th className="p-2 text-center">عملیات</th>
            </tr></thead>
            <tbody>
              {data.periods.map((p) => (
                <tr key={p.id} className="border-b border-border/60">
                  <td className="p-2 font-mono">{faDigits(p.title)}</td>
                  <td className="p-2">{isoToJalaliFa(p.startDate)}</td>
                  <td className="p-2">{isoToJalaliFa(p.endDate)}</td>
                  <td className="p-2 text-center">
                    <Badge variant={p.status === 'OPEN' ? 'default' : 'secondary'}>{PERIOD_STATUS_FA[p.status]}</Badge>
                  </td>
                  <td className="p-2">{p.closedAt ? isoToJalaliFa(p.closedAt) : '—'}</td>
                  <td className="p-2 text-center">
                    {p.status === 'OPEN' ? (
                      <Button size="sm" variant="outline"
                        onClick={() => { setTarget({ id: p.id, mode: 'close', title: p.title }); setReason(''); }}>
                        بستن دوره
                      </Button>
                    ) : data.canReopen ? (
                      <Button size="sm" variant="outline"
                        onClick={() => { setTarget({ id: p.id, mode: 'reopen', title: p.title }); setReason(''); }}>
                        بازگشایی
                      </Button>
                    ) : <span className="text-[11px] text-muted-foreground">فقط مدیر سامانه</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {target ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              {target.mode === 'close' ? 'بستنِ دورهٔ مالی' : 'بازگشاییِ دورهٔ مالی'} — {faDigits(target.title)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div>
              <Label className="text-xs">دلیل (اجباری)</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder="مثلاً: پایان بستنِ حساب‌های ماه و تأییدِ تراز آزمایشی" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={act.isPending || reason.trim().length < 5} onClick={() => act.mutate()}>
                {target.mode === 'close' ? 'بستن دوره' : 'بازگشایی دوره'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setTarget(null)}>انصراف</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

// ── Voucher line editor (manual + opening) ──

type LineDraft = { accountId: string; debit: string; credit: string; description: string };
const emptyLine = (): LineDraft => ({ accountId: '', debit: '', credit: '', description: '' });

function LineEditor({ accounts, lines, setLines }: {
  accounts: GlAccount[]; lines: LineDraft[]; setLines: (l: LineDraft[]) => void;
}) {
  const options = accounts.filter((a) => a.isActive && a.isPostable);
  const dr = lines.reduce((s, l) => s + (parseRialInput(l.debit) ?? 0), 0);
  const cr = lines.reduce((s, l) => s + (parseRialInput(l.credit) ?? 0), 0);
  const diff = dr - cr;
  const patch = (i: number, p: Partial<LineDraft>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <div className="space-y-2">
      {lines.map((l, i) => (
        <div key={i} className="grid gap-2 md:grid-cols-12">
          <div className="md:col-span-5">
            <Label className="text-[11px]">حساب ردیف {faNumber(i + 1)}</Label>
            <select className={selectCls} value={l.accountId}
              onChange={(e) => patch(i, { accountId: e.target.value })}>
              <option value="">— انتخاب حساب —</option>
              {options.map((a) => (
                <option key={a.id} value={a.id}>{faDigits(a.code)} — {a.name}</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <Label className="text-[11px]">بدهکار (ریال)</Label>
            <Input value={l.debit} onChange={(e) => patch(i, { debit: e.target.value })} dir="ltr" inputMode="numeric" />
          </div>
          <div className="md:col-span-2">
            <Label className="text-[11px]">بستانکار (ریال)</Label>
            <Input value={l.credit} onChange={(e) => patch(i, { credit: e.target.value })} dir="ltr" inputMode="numeric" />
          </div>
          <div className="md:col-span-2">
            <Label className="text-[11px]">شرح ردیف</Label>
            <Input value={l.description} onChange={(e) => patch(i, { description: e.target.value })} />
          </div>
          <div className="flex items-end md:col-span-1">
            <Button size="sm" variant="outline" disabled={lines.length <= 2}
              onClick={() => setLines(lines.filter((_, j) => j !== i))}>حذف</Button>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button size="sm" variant="outline" onClick={() => setLines([...lines, emptyLine()])}>افزودن ردیف</Button>
        <span className="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-800">جمع بدهکار: {faRial(dr)}</span>
        <span className="rounded-lg bg-sky-50 px-2 py-1 text-sky-800">جمع بستانکار: {faRial(cr)}</span>
        {diff === 0 && dr > 0
          ? <span className="rounded-lg bg-emerald-700 px-2 py-1 text-white">تراز است ✓</span>
          : <span className="rounded-lg bg-rose-50 px-2 py-1 text-rose-800">
              اختلاف: {faRial(Math.abs(diff))} {diff > 0 ? '(بدهکار بیشتر)' : diff < 0 ? '(بستانکار بیشتر)' : ''}
            </span>}
      </div>
    </div>
  );
}

function toLineInputs(lines: LineDraft[]): GlLineInput[] {
  return lines.map((l) => ({
    accountId: l.accountId ? Number(l.accountId) : null,
    debit: l.debit, credit: l.credit, description: l.description || undefined,
  }));
}

// ── Vouchers ──

function VouchersTab({ data, onDone, notify }: TabProps) {
  const [date, setDate] = useState(todayJalaliInput());
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine(), emptyLine()]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [reverseFor, setReverseFor] = useState<GlVoucher | null>(null);
  const [reason, setReason] = useState('');

  const manual = useMutation({
    mutationFn: () => {
      const iso = jalaliInputToIso(date);
      if (!iso) throw new Error('تاریخِ سند نامعتبر است.');
      return glManualVoucher({ date: iso, description, lines: toLineInputs(lines) });
    },
    onSuccess: (r) => {
      notify(true, `سند دستی شمارهٔ ${faNumber(r.voucherNo)} ثبت شد.`);
      setDescription(''); setLines([emptyLine(), emptyLine()]); onDone();
    },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'ثبت سند ناموفق بود.'),
  });
  const reverse = useMutation({
    mutationFn: () => glReverseVoucher({ voucherId: reverseFor?.id ?? 0, reason }),
    onSuccess: (r) => {
      notify(true, `سند برگشتی شمارهٔ ${faNumber(r.voucherNo)} ثبت شد.`);
      setReverseFor(null); setReason(''); onDone();
    },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'برگشت سند ناموفق بود.'),
  });

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">سند دستی</CardTitle>
          <p className="text-[11px] text-muted-foreground">
            سند باید دست‌کم دو ردیف و تراز باشد؛ هر ردیف دقیقاً یک طرف (بدهکار یا بستانکار). کلیدِ یکتای سند به‌صورت MANUAL:&lt;زمان&gt; ساخته می‌شود.
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="grid gap-2 md:grid-cols-4">
            <div><Label className="text-xs">تاریخِ سند (شمسی)</Label>
              <Input value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" placeholder="1405/01/01" /></div>
            <div className="md:col-span-3"><Label className="text-xs">شرحِ سند</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder="مثلاً: ثبتِ هزینهٔ تعمیرات ساختمان" /></div>
          </div>
          <LineEditor accounts={data.accounts} lines={lines} setLines={setLines} />
          <Button size="sm" disabled={manual.isPending} onClick={() => manual.mutate()}>ثبت سند دستی</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">آخرین اسناد ({faNumber(data.vouchers.length)})</CardTitle>
          <p className="text-[11px] text-muted-foreground">۱۰۰ سندِ آخر به ترتیبِ تاریخِ سند.</p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <caption className="sr-only">آخرین اسناد حسابداری</caption>
            <thead><tr className="border-b border-border bg-muted/60 text-muted-foreground">
              <th className="p-2">شماره</th><th className="p-2">تاریخ</th><th className="p-2">شرح</th>
              <th className="p-2">منبع</th><th className="p-2">بدهکار</th><th className="p-2">بستانکار</th>
              <th className="p-2 text-center">وضعیت</th><th className="p-2 text-center">عملیات</th>
            </tr></thead>
            <tbody>
              {data.vouchers.map((v) => (
                <Fragment key={v.id}>
                  <tr className="border-b border-border/60">
                    <td className="p-2 font-mono">{faNumber(v.voucherNo)}</td>
                    <td className="p-2">{isoToJalaliFa(v.voucherDate)}</td>
                    <td className="p-2">
                      {v.description ?? '—'}
                      <span className="ms-1 text-[11px] text-muted-foreground">({faNumber(v.lineCount)} ردیف)</span>
                    </td>
                    <td className="p-2">{SOURCE_FA[v.source] ?? v.source}</td>
                    <td className="p-2">{faRial(v.totalDebit)}</td>
                    <td className="p-2">{faRial(v.totalCredit)}</td>
                    <td className="p-2 text-center">
                      <Badge variant={v.status === 'POSTED' ? 'default' : 'secondary'}>
                        {VOUCHER_STATUS_FA[v.status] ?? v.status}
                      </Badge>
                    </td>
                    <td className="p-2 text-center">
                      <div className="flex justify-center gap-1">
                        <Button size="sm" variant="outline"
                          onClick={() => setExpanded(expanded === v.id ? null : v.id)}>ردیف‌ها</Button>
                        {v.status === 'POSTED' ? (
                          <Button size="sm" variant="outline"
                            onClick={() => { setReverseFor(v); setReason(''); }}>برگشت</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  {expanded === v.id ? (
                    <tr key={`${v.id}-lines`} className="border-b border-border/60 bg-muted/30">
                      <td colSpan={8} className="p-2">
                        {v.lines.length === 0
                          ? <p className="text-[11px] text-muted-foreground">ردیفی برای این سند ثبت نشده است.</p>
                          : (
                            <ul className="space-y-1">
                              {v.lines.map((l) => (
                                <li key={l.id} className="flex flex-wrap gap-2">
                                  <span className="font-mono">{faDigits(l.accountCode)}</span>
                                  <span>{l.accountName}</span>
                                  {l.debit > 0 ? <span className="font-mono text-rose-700">بدهکار {faRial(l.debit)}</span> : null}
                                  {l.credit > 0 ? <span className="font-mono text-emerald-700">بستانکار {faRial(l.credit)}</span> : null}
                                  {l.description ? <span className="text-muted-foreground">{l.description}</span> : null}
                                  {l.studentLabel ? <span className="text-muted-foreground">{l.studentLabel}</span> : null}
                                  {l.termCode ? <span className="text-muted-foreground">نیمسال {faDigits(l.termCode)}</span> : null}
                                </li>
                              ))}
                            </ul>
                          )}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {reverseFor ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">برگشتِ سند</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <p className="text-xs">
              سند شمارهٔ <span className="font-mono">{faNumber(reverseFor.voucherNo)}</span> با یک سندِ معکوس خنثی می‌شود.
            </p>
            <div>
              <Label className="text-xs">دلیلِ برگشت (اجباری)</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder="مثلاً: ثبتِ اشتباهِ حسابِ بدهکار" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={reverse.isPending || reason.trim().length < 5}
                onClick={() => reverse.mutate()}>ثبت برگشت</Button>
              <Button size="sm" variant="outline" onClick={() => setReverseFor(null)}>انصراف</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

// ── Opening balance ──

function OpeningTab({ data, onDone, notify }: TabProps) {
  const [date, setDate] = useState(todayJalaliInput());
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine(), emptyLine()]);
  const submit = useMutation({
    mutationFn: () => {
      const iso = jalaliInputToIso(date);
      if (!iso) throw new Error('تاریخِ سند افتتاحیه نامعتبر است.');
      return glOpeningBalance({ date: iso, description, lines: toLineInputs(lines) });
    },
    onSuccess: (r) => {
      notify(true, `سند افتتاحیه شمارهٔ ${faNumber(r.voucherNo)} ثبت شد.`);
      setDescription(''); setLines([emptyLine(), emptyLine()]); onDone();
    },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'ثبت سند افتتاحیه ناموفق بود.'),
  });
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">ثبتِ ماندهٔ افتتاحیه</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {data.openingThisMonth ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            در دورهٔ جاری قبلاً سندِ افتتاحیه ثبت شده است. برای اصلاح، ابتدا همان سند را از تبِ «اسناد» برگشت بزنید.
          </p>
        ) : null}
        <div className="grid gap-2 md:grid-cols-4">
          <div><Label className="text-xs">تاریخِ افتتاحیه (شمسی)</Label>
            <Input value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" placeholder="1405/01/01" /></div>
          <div className="md:col-span-3"><Label className="text-xs">شرح (اختیاری)</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder="ماندهٔ افتتاحیه — ابتدای دوره" /></div>
        </div>
        <LineEditor accounts={data.accounts} lines={lines} setLines={setLines} />
        <Button size="sm" disabled={submit.isPending} onClick={() => submit.mutate()}>ثبت ماندهٔ افتتاحیه</Button>
      </CardContent>
    </Card>
  );
}

// ── Rebuild / backfill ──

function RebuildTab({ data, onDone, notify }: TabProps) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [termCode, setTermCode] = useState('');
  const [maxRows, setMaxRows] = useState('2000');
  const [dryResult, setDryResult] = useState<GlBackfillResult | null>(null);
  const [realResult, setRealResult] = useState<GlBackfillResult | null>(null);
  const [recon, setRecon] = useState<GlReconciliation | null>(null);

  const run = useMutation({
    mutationFn: (dryRun: boolean) => {
      const fromIso = from.trim() ? jalaliInputToIso(from) : undefined;
      if (from.trim() && !fromIso) throw new Error('تاریخِ شروع نامعتبر است.');
      const toIso = to.trim() ? jalaliInputToIso(to) : undefined;
      if (to.trim() && !toIso) throw new Error('تاریخِ پایان نامعتبر است.');
      return glBackfill({
        dryRun, confirm: !dryRun,
        fromVoucherDate: fromIso ?? undefined, toVoucherDate: toIso ?? undefined,
        termCode: termCode.trim() || undefined,
        maxRows: Number(toEnDigits(maxRows)) || 2000,
      });
    },
    onSuccess: (r) => {
      if (r.dryRun) { setDryResult(r); notify(true, 'اجرای آزمایشی بازسازی انجام شد.'); }
      else { setRealResult(r); notify(true, 'بازسازی دفتر کل انجام شد.'); onDone(); }
      if (r.reconciliation) setRecon(r.reconciliation);
    },
    onError: (e) => notify(false, e instanceof Error ? e.message : 'اجرای بازسازی ناموفق بود.'),
  });

  const shown = realResult ?? dryResult;
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">بازسازیِ دفتر کل از دفتر دانشجو</CardTitle>
          <p className="text-[11px] text-muted-foreground">
            <span aria-hidden>⏳</span> اجرای واقعی روی دفتر‌های بزرگ ممکن است چند دقیقه طول بکشد. صفحه را نبندید و از دکمه‌های دیگر استفاده نکنید.
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="grid gap-2 md:grid-cols-4">
            <div><Label className="text-xs">از تاریخ سند (شمسی، اختیاری)</Label>
              <Input value={from} onChange={(e) => setFrom(e.target.value)} dir="ltr" placeholder="1404/01/01" /></div>
            <div><Label className="text-xs">تا تاریخ سند (شمسی، اختیاری)</Label>
              <Input value={to} onChange={(e) => setTo(e.target.value)} dir="ltr" placeholder="1404/12/29" /></div>
            <div><Label className="text-xs">کد نیمسال (اختیاری)</Label>
              <Input value={termCode} onChange={(e) => setTermCode(e.target.value)} dir="ltr" placeholder="14041" /></div>
            <div><Label className="text-xs">حداکثر ردیف</Label>
              <Input value={maxRows} onChange={(e) => setMaxRows(e.target.value)} dir="ltr" inputMode="numeric" /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate(true)}>
              اجرای آزمایشی
            </Button>
            <Button size="sm" disabled={run.isPending || !dryResult} onClick={() => run.mutate(false)}>
              اجرای واقعی
            </Button>
            {!dryResult ? <span className="text-[11px] text-muted-foreground">اجرای واقعی پس از یک اجرای آزمایشی فعال می‌شود.</span> : null}
          </div>
        </CardContent>
      </Card>

      {shown ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">{realResult ? 'نتیجهٔ اجرای واقعی' : 'نتیجهٔ اجرای آزمایشی'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <Stat label="اسکن‌شده" value={faNumber(shown.result.scanned)} />
              <Stat label="ثبت‌شده" value={faNumber(shown.result.posted)} tone="emerald" />
              <Stat label="ردشده" value={faNumber(shown.result.skipped)} tone="amber" />
              <Stat label="ناموفق" value={faNumber(shown.result.failed)} tone={shown.result.failed ? 'rose' : 'emerald'} />
            </div>
            <div>
              <h3 className="mb-1 text-xs font-black">انواعِ بدونِ قاعدهٔ نگاشت</h3>
              {shown.result.unmatchedTypes.length === 0
                ? <p className="text-xs text-muted-foreground">همهٔ انواعِ رویداد قاعدهٔ نگاشت داشتند.</p>
                : (
                  <ul className="space-y-0.5 text-xs">
                    {shown.result.unmatchedTypes.map((u) => (
                      <li key={u.transactionType}>
                        <span className="font-mono" dir="ltr">{u.transactionType}</span> — {faNumber(u.rows)} ردیف
                      </li>
                    ))}
                  </ul>
                )}
            </div>
            {shown.result.samples.length ? (
              <div>
                <h3 className="mb-1 text-xs font-black">نمونهٔ خطاها</h3>
                <ul className="space-y-0.5 text-xs text-rose-800">
                  {shown.result.samples.slice(0, 10).map((s) => (
                    <li key={s.ledgerId}>ردیف {faNumber(s.ledgerId)}: {s.error}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <ReconciliationCard reconciliation={recon ?? data.reconciliation} />
    </div>
  );
}

function ReconciliationCard({ reconciliation }: { reconciliation: GlReconciliation | null }) {
  if (!reconciliation) {
    return (
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">مغایرت‌گیریِ دفتر کل</CardTitle></CardHeader>
        <CardContent className="text-xs text-muted-foreground">مغایرت‌گیری در دسترس نیست.</CardContent>
      </Card>
    );
  }
  const problem = reconciliation.unbalancedVouchers > 0 ||
    reconciliation.closedPeriodViolations > 0 || reconciliation.duplicateSourceRefs > 0;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">مغایرت‌گیریِ دفتر کل</CardTitle>
        <p className="text-[11px] text-muted-foreground">
          پس از هر بازسازی، این اعداد باید «صفر» باشند؛ هر عددِ ناصفر یعنی دفتر دانشجو و دفتر کل با هم نمی‌خوانند.
        </p>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="ردیف‌های دفتر دانشجو" value={faNumber(reconciliation.ledgerRows)} />
          <Stat label="اسنادِ ثبت‌شده" value={faNumber(reconciliation.postedVouchers)} />
          <Stat label="ردیفِ بدونِ سند" value={faNumber(reconciliation.unmatchedLedgerRows)}
            tone={reconciliation.unmatchedLedgerRows ? 'amber' : 'emerald'} />
          <Stat label="سندِ ناتراز" value={faNumber(reconciliation.unbalancedVouchers)}
            tone={reconciliation.unbalancedVouchers ? 'rose' : 'emerald'} />
          <Stat label="سند در دورهٔ بسته" value={faNumber(reconciliation.closedPeriodViolations)}
            tone={reconciliation.closedPeriodViolations ? 'rose' : 'emerald'} />
          <Stat label="مرجعِ تکراری" value={faNumber(reconciliation.duplicateSourceRefs)}
            tone={reconciliation.duplicateSourceRefs ? 'rose' : 'emerald'} />
        </div>
        {problem ? (
          <p className="text-xs font-bold text-rose-800">
            <span aria-hidden>⚠</span> مغایرت وجود دارد؛ پیش از بستنِ دوره یا ارائهٔ گزارش‌های رسمی آن را برطرف کنید.
          </p>
        ) : (
          <p className="text-xs font-bold text-emerald-800">✓ دفتر دانشجو و دفتر کل با هم می‌خوانند.</p>
        )}
      </CardContent>
    </Card>
  );
}
