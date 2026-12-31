import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { Printer, ReceiptText, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { FinancialTranscript } from '@/components/FinancialTranscript';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber, faRial } from '@/lib/fa';
import { getFinance, type FinanceData } from '@/lib/student-api';
import { getPaymentConfig, parseAmountInput, startPayment, type PaymentKind } from '@/lib/payment-api';
import { toJalaliDisplay } from '@/lib/finance-transcript';

// ═══ Student finance — port of student/finance + student/finance/transcript.
// Payment policy/history + online gateway start (Go internal/payment,
// /api/v2/payment/start|config; callback returns ?pay=success|failed|cancelled).
// When no gateway is configured the pay action is disabled with a clear
// message — never a dead button. ═══

const PAYMENT_STATUS_FA: Record<string, string> = {
  INITIATED: 'آغاز شده', REDIRECTED: 'ارسال به درگاه', VERIFIED: 'تأیید و ثبت شده',
  FAILED: 'ناموفق', CANCELLED: 'لغو شده', EXPIRED: 'منقضی شده',
};

function PaymentPanel({ data, payResult }: { data: FinanceData; payResult: string | null }) {
  const state = data.paymentState;
  const [busy, setBusy] = useState<PaymentKind | null>(null);
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const config = useQuery({
    queryKey: ['payment-config'],
    queryFn: getPaymentConfig,
    staleTime: 60_000,
  });
  const configured = config.data?.configured ?? false;
  const amounts: { kind: PaymentKind; label: string; amount: number }[] = state ? [
    { kind: 'FIXED' as const, label: 'پرداخت شهریه ثابت ترم جاری', amount: Math.max(0, state.currentFixedTuition ? state.currentFixedTuition - state.fixedPaid : 0) },
    { kind: 'ADVANCE' as const, label: 'پرداخت علی‌الحساب شهریه', amount: Math.max(0, state.advanceRequired ? state.advanceRequired - state.advancePaid : 0) },
    { kind: 'BALANCE' as const, label: 'پرداخت بخشی از بدهی معوقه قبلی', amount: Math.max(0, state.previousDebt) },
  ].filter((x) => x.amount > 0) : [];

  async function start(kind: PaymentKind, max: number) {
    setError(null);
    if (!data.paymentTermId) {
      setError('ترم فعال برای پرداخت مشخص نیست. صفحه را تازه‌سازی کنید یا با آموزش تماس بگیرید.');
      return;
    }
    const raw = amountInputs[kind];
    const amount = raw != null && raw.trim() !== '' ? parseAmountInput(raw) : max;
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('مبلغ واردشده معتبر نیست. یک مبلغ عددی بزرگ‌تر از صفر وارد کنید.');
      return;
    }
    if (amount > max) {
      setError(`مبلغ واردشده بیشتر از مبلغ قابل پرداخت است. حداکثر مبلغ قابل پرداخت ${faRial(max)} است.`);
      return;
    }
    if (amount < max && !window.confirm(
      `شما می‌خواهید ${faRial(amount)} از ${faRial(max)} را پرداخت کنید. مبلغ باقی‌مانده (${faRial(max - amount)}) همچنان بدهکار خواهد ماند. آیا ادامه می‌دهید؟`,
    )) return;
    setBusy(kind);
    try {
      const res = await startPayment({ kind, termId: data.paymentTermId, amount });
      if (!res.redirectUrl) throw new Error('شروع پرداخت انجام نشد. لطفاً دوباره تلاش کنید.');
      window.location.assign(res.redirectUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ارتباط با سامانه پرداخت برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
      setBusy(null);
    }
  }

  return (
    <section className="no-print space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <h2 className="text-sm font-bold">پرداخت آنلاین شهریه</h2>
      <p className="text-xs text-muted-foreground">
        ترم: {data.paymentTermTitle || '-'} — وضعیت قفل/مجاز بودن انتخاب واحد:{' '}
        <b className={!state ? 'text-slate-500' : state.allowed ? 'text-emerald-700' : 'text-rose-700'}>
          {!state ? 'نامشخص' : state.allowed ? 'مجاز' : 'نیاز به اقدام مالی'}
        </b>
      </p>
      {payResult === 'success' ? <p className="rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800">پرداخت با موفقیت ثبت شد. وضعیت مالی شما به‌روزرسانی شده است.</p> : null}
      {payResult === 'failed' ? <p className="rounded-lg bg-rose-50 p-2 text-xs text-rose-800">پرداخت ناموفق بود. اگر مبلغی از حساب شما کسر شده، وضعیت را با آموزش یا امور مالی بررسی کنید.</p> : null}
      {payResult === 'cancelled' ? <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">پرداخت لغو شد و مبلغی ثبت نشد.</p> : null}
      {!data.paymentTermId ? <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">ترم فعال مشخص نیست. برای پرداخت، صفحه را تازه‌سازی کنید یا با آموزش تماس بگیرید.</p> : null}
      {state?.error ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-bold">{state.error}</p>
          <p className="mt-1">اگر این پیام را واضح نمی‌دانید، صفحه را تازه‌سازی کنید یا با امور مالی/آموزش تماس بگیرید.</p>
        </div>
      ) : null}
      {error ? <p className="rounded-lg bg-rose-50 p-2 text-xs font-bold text-rose-800">{error}</p> : null}
      {!config.isLoading && !configured ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900">
          {config.data?.message || 'درگاه پرداخت پیکربندی نشده است؛ پرداخت آنلاین در حال حاضر فعال نیست. لطفاً به مدیر سامانه یا امور مالی اطلاع دهید.'}
        </p>
      ) : null}
      {amounts.length === 0 ? (
        <p className="text-xs text-muted-foreground">در حال حاضر بدهی قابل پرداختی برای شما ثبت نشده است.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-3">
          {amounts.map((x) => {
            const raw = amountInputs[x.kind] ?? '';
            const preview = raw.trim() === '' ? x.amount : parseAmountInput(raw);
            const invalid = raw.trim() !== '' && (!Number.isFinite(preview) || preview <= 0 || preview > x.amount);
            return (
              <div key={x.kind} className="rounded-lg border border-border p-3">
                <p className="text-xs font-bold">{x.label}</p>
                <p className="mt-1 text-xs text-muted-foreground">مبلغ قابل پرداخت: <b className="text-foreground">{faRial(x.amount)}</b></p>
                <label className="mt-2 block">
                  <span className="mb-1 block text-[10px] font-bold text-muted-foreground">مبلغ دلخواه (ریال)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={raw}
                    disabled={!configured}
                    onChange={(e) => setAmountInputs((prev) => ({ ...prev, [x.kind]: e.target.value }))}
                    placeholder={faNumber(x.amount)}
                    aria-label={`مبلغ پرداخت ${x.label}`}
                    className={`w-full rounded-lg border px-2 py-1.5 text-left font-mono text-xs outline-none transition focus:ring-2 disabled:opacity-50 ${invalid ? 'border-rose-400 focus:ring-rose-200' : 'border-border focus:ring-emerald-100'}`}
                  />
                </label>
                {invalid ? <p className="mt-1 text-[10px] font-bold text-rose-700">مبلغ باید بزرگ‌تر از صفر و حداکثر {faRial(x.amount)} باشد.</p> : null}
                <button
                  type="button"
                  disabled={!configured || config.isLoading || busy !== null || invalid || !data.paymentTermId}
                  onClick={() => void start(x.kind, x.amount)}
                  className="mt-2 w-full rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {config.isLoading ? 'در حال بررسی درگاه…' : !configured ? 'پرداخت آنلاین فعال نیست' : busy === x.kind ? 'در حال انتقال به درگاه…' : `پرداخت ${faRial(Number.isFinite(preview) && preview > 0 ? preview : x.amount)}`}
                </button>
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">پس از پرداخت، نتیجه از طریق درگاه بانک بررسی می‌شود و وضعیت مالی به‌روزرسانی خواهد شد.</p>
    </section>
  );
}

function PaymentHistory({ rows }: { rows: FinanceData['paymentHistory'] }) {
  return (
    <section className="no-print rounded-xl border border-border bg-card p-4 shadow-xs">
      <h2 className="text-sm font-bold">🧾 تراکنش‌های پرداخت آنلاین من</h2>
      {rows.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">هنوز پرداخت آنلاینی ثبت نشده است.</p> : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b text-right text-muted-foreground"><th className="p-2">تاریخ</th><th className="p-2">توضیح</th><th className="p-2">مبلغ (ریال)</th><th className="p-2">وضعیت</th><th className="p-2">کد پیگیری</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-2">{toJalaliDisplay(r.createdAt)}</td>
                  <td className="p-2">{r.description || 'پرداخت آنلاین شهریه'}</td>
                  <td className="p-2">{faNumber(Math.round(r.amount))}</td>
                  <td className={`p-2 font-bold ${r.status === 'VERIFIED' ? 'text-emerald-700' : r.status === 'FAILED' || r.status === 'CANCELLED' ? 'text-rose-700' : 'text-amber-700'}`}>{PAYMENT_STATUS_FA[r.status ?? ''] ?? r.status ?? '—'}</td>
                  <td className="max-w-40 truncate p-2 font-mono" dir="ltr" title={r.bankRefId || r.authority || undefined}>{r.bankRefId || r.authority || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function transcriptStudent(data: FinanceData) {
  return {
    fullName: data.student.fullName,
    studentCode: data.student.studentCode,
    parvandehNo: data.student.parvandehNo,
    nationalCode: data.student.nationalCode,
    majorTitle: data.student.majorTitle,
    majorCode: data.student.majorCode,
    degreeTitle: data.student.degreeTitle,
    degreeCode: data.student.degreeCode,
    entryYear: data.student.entryYear,
    entryTerm: data.student.entryTerm,
    status: data.student.status,
    statusCode: data.student.statusCode,
    facultyTitle: data.student.facultyTitle,
    quotaType: data.student.quotaType,
    quotaCode: data.student.quotaCode,
    courseType: data.student.courseType,
    courseTypeCode: data.student.courseTypeCode,
    tuitionType: data.student.tuitionType,
    admissionMethod: data.student.admissionMethod,
    entryDate: data.student.entryDate,
    settlementDate: data.student.settlementDate,
    photoUrl: data.student.photoUrl,
    birthCertNo: data.student.birthCertNo,
    birthDate: data.student.birthDate,
  };
}

function VerifyBlock({ data }: { data: FinanceData }) {
  if (!data.qr) return undefined;
  return (
    <div className="flex items-center gap-3 rounded border border-slate-400 bg-slate-50 p-2">
      <div className="size-20 shrink-0" dangerouslySetInnerHTML={{ __html: data.qr.svg }} />
      <div className="text-[9px] leading-4">
        <p className="font-black">رمز استعلام اصالت</p>
        <p className="text-slate-600">اعتبار تا: {faDigits(data.qr.expiresAt)}</p>
        <p className="text-slate-500" dir="ltr">{data.qr.url}</p>
      </div>
    </div>
  );
}

export function StudentFinancePage() {
  const [params, setParams] = useSearchParams();
  const record = params.get('record') ? Number(params.get('record')) : null;
  const [printing, setPrinting] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['student-finance', record],
    queryFn: () => getFinance({ record }),
    staleTime: 30_000,
  });

  function doPrint() {
    setPrinting(true);
    window.setTimeout(() => {
      openPrintStudio();
      setPrinting(false);
    }, 60);
  }

  if (isLoading) {
    return <div className="space-y-4"><Skeleton className="h-24 w-full" /><Skeleton className="h-[60vh] w-full" /></div>;
  }
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت اطلاعات مالی ناموفق بود.</CardContent></Card>;
  }


  return (
    <div className="space-y-4">
      {data.records.length > 1 ? (
        <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 text-xs shadow-xs">
          <span className="font-bold text-muted-foreground">پروندهٔ مالی (مقطع):</span>
          {data.records.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set('record', String(r.id));
                setParams(next, { replace: true });
              }}
              className={`rounded-lg border px-2.5 py-1 font-bold transition ${
                r.id === data.activeRecordId ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'border-border text-muted-foreground hover:bg-muted'
              }`}
            >
              {r.degreeTitle ?? 'مقطع نامشخص'} · <span className="font-mono" dir="ltr">{faDigits(r.studentCode)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            <ReceiptText className="size-4.5" aria-hidden />
          </span>
          <div>
            <h1 className="text-sm font-bold">امور مالی من</h1>
            <p className="text-[11px] text-muted-foreground">کارنامهٔ مالی ترم‌به‌ترم، چک‌ها و وام‌ها</p>
          </div>
        </div>
        <Button size="sm" onClick={doPrint} disabled={printing}>
          <Printer className="size-4" aria-hidden /> چاپ کارنامهٔ مالی
        </Button>
      </div>

      <PaymentPanel data={data} payResult={params.get('pay')} />
      <PaymentHistory rows={data.paymentHistory} />

      {data.dueSoon.length > 0 ? (
        <div className="no-print rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/50">
          <p className="flex items-center gap-2 text-sm font-bold text-amber-900 dark:text-amber-100">
            <TriangleAlert className="size-4" aria-hidden /> چک در شرف سررسید
          </p>
          <ul className="mt-1.5 space-y-1 text-xs text-amber-900 dark:text-amber-100">
            {data.dueSoon.map((c) => (
              <li key={c.id}>
                چک شمارهٔ {faDigits(c.chequeNo || '—')}{c.bankName ? ` بانک ${c.bankName}` : ''} به مبلغ {faRial(c.amount)} —{' '}
                {c.overdue ? (
                  <b className="text-rose-700 dark:text-rose-300">از سررسید گذشته است</b>
                ) : c.daysLeft === 0 ? (
                  <b>امروز سررسید می‌شود</b>
                ) : (
                  <span>{faNumber(c.daysLeft ?? 0)} روز تا سررسید</span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] text-amber-800 dark:text-amber-200">لطفاً پیش از سررسید نسبت به تأمین موجودی اقدام کنید تا چک برگشت نخورد.</p>
        </div>
      ) : null}

      {data.notifications.length > 0 ? (
        <Card className="no-print">
          <CardContent className="space-y-1.5 p-4">
            <h2 className="border-b border-border/60 pb-2 text-sm font-bold">پیام‌های مالی</h2>
            {data.notifications.map((n) => (
              <p key={n.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>{n.text || n.event}</span>
                <span className="text-[10px] text-muted-foreground">
                  {n.dateMs ? faDigits(new Date(n.dateMs).toLocaleDateString('fa-IR')) : '—'}
                </span>
              </p>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card className="no-print">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="text-sm font-bold">🧾 کارنامه مالی</h2>
            <p className="text-xs text-muted-foreground">صورت وضعیت مالی ترم‌به‌ترم (قابل چاپ)</p>
          </div>
          <Button asChild size="sm"><Link to={`/student/finance/transcript${record ? `?record=${record}` : ''}`}>مشاهدهٔ کارنامه مالی</Link></Button>
        </CardContent>
      </Card>
    </div>
  );
}


export function StudentFinanceTranscriptPage() {
  const [params, setParams] = useSearchParams();
  const record = params.get('record') ? Number(params.get('record')) : null;
  const [printing, setPrinting] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['student-finance', record],
    queryFn: () => getFinance({ record }),
    staleTime: 30_000,
  });
  function doPrint() {
    setPrinting(true);
    openPrintStudio(); setPrinting(false);
  }
  if (isLoading) return <div className="space-y-4"><Skeleton className="h-24 w-full" /><Skeleton className="h-[60vh] w-full" /></div>;
  if (isError || !data) return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت اطلاعات مالی ناموفق بود.</CardContent></Card>;
  return (
    <div className="space-y-4">
      {data.records.length > 1 ? (
        <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 text-xs shadow-xs">
          <span className="font-bold text-muted-foreground">پروندهٔ مالی (مقطع):</span>
          {data.records.map((r) => (
            <button key={r.id} type="button" onClick={() => { const next = new URLSearchParams(params); next.set('record', String(r.id)); setParams(next, { replace: true }); }}
              className={`rounded-lg border px-2.5 py-1 font-bold transition ${r.id === data.activeRecordId ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'border-border text-muted-foreground hover:bg-muted'}`}>
              {r.degreeTitle ?? 'مقطع نامشخص'} · <span className="font-mono" dir="ltr">{faDigits(r.studentCode)}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div>
          <h1 className="text-sm font-bold">🧾 کارنامه مالی</h1>
          <p className="text-[11px] text-muted-foreground">صورت وضعیت مالی ترم‌به‌ترم (قابل چاپ)</p>
        </div>
        <Button size="sm" onClick={doPrint} disabled={printing}><Printer className="size-4" aria-hidden /> چاپ کارنامهٔ مالی</Button>
      </div>
      {data.approval ? (
        <p className="no-print rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">
          ✅ این کارنامه تأیید کارشناس امور مالی را دارد و نسخهٔ دارای رمز استعلام (QR) در چاپ شما درج می‌شود.
          {data.approval.trackingCode ? ` کد رهگیری: ${faDigits(data.approval.trackingCode)}` : ''}
        </p>
      ) : (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p>⚠️ این نسخه غیرقابل استناد است. برای چاپ معتبر با رمز استعلام (QR)، درخواست تأیید کارنامهٔ مالی ثبت کنید تا کارشناس امور مالی آن را تأیید کند.</p>
          <Button asChild size="sm" variant="outline"><Link to="/student/requests?process=FINANCE_STATEMENT">ثبت درخواست تأیید</Link></Button>
        </div>
      )}
      <div className="print-area">
        <FinancialTranscript
          student={transcriptStudent(data)}
          terms={data.terms}
          totals={data.totals}
          universityTitle={data.university.title}
          logoUrl={data.university.logoUrl}
          issuedAt={faDigits(data.issuedAt)}
          scopeLabel={data.selectedTermTitle ? `جمع نیمسال ${data.selectedTermTitle}` : undefined}
          official={!!data.approval}
          cheques={data.cheques}
          loans={data.loans}
          verifyBlock={<VerifyBlock data={data} />}
        />
      </div>
    </div>
  );
}
