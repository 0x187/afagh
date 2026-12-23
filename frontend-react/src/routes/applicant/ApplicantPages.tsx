// ═══ Wave D applicant portal pages (public, OTP auth) — port of
// afagh-next applicant/, applicant/receipt, applicant/receipt/print-forms ═══
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  applicantAccess, applicantLogout, applicantVerify, generateApplicantPrintForm,
  getApplicantReceipt, getApplicantSession, saveApplicantStep, submitApplicant,
  type ApplicantSessionView,
} from '@/lib/comms-api';
import { faDigits, toEnDigits } from '@/lib/fa';
import { Field, Msg, StatusBadge, selectCls, textareaCls } from '@/routes/comms/comms-ui';

const STEPS = ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'FOREIGN', 'CONFIRM'] as const;
const STEP_LABEL: Record<string, string> = {
  IDENTITY: 'اطلاعات هویتی',
  EDUCATION: 'اطلاعات آموزشی',
  SUPPLEMENTARY: 'اطلاعات تکمیلی و تماس اضطراری',
  FOREIGN: 'اطلاعات اتباع خارجی',
  CONFIRM: 'تأیید نهایی و پذیرش‌ها',
};

function Shell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10 dark:bg-slate-950" dir="rtl">
      <div className={`mx-auto w-full space-y-5 ${wide ? 'max-w-4xl' : 'max-w-2xl'}`}>{children}</div>
    </main>
  );
}

// ── Public access (request code + verify) ────────────────────────────────────

function AccessForms() {
  const qc = useQueryClient();
  const [nationalCode, setNationalCode] = useState('');
  const [portalCode, setPortalCode] = useState('');
  const [otp, setOtp] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const accessMut = useMutation({
    mutationFn: () => applicantAccess(toEnDigits(nationalCode)),
    onSuccess: (r) => setMsg(r.message),
    onError: (e: Error) => setMsg(e.message),
  });
  const verifyMut = useMutation({
    mutationFn: () => applicantVerify(toEnDigits(nationalCode), portalCode, toEnDigits(otp)),
    onSuccess: () => {
      setMsg('وارد پرتال داوطلب شدید.');
      void qc.invalidateQueries({ queryKey: ['applicant-session'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  return (
    <>
      <header className="rounded-3xl border border-border bg-card p-6 text-center shadow-sm">
        <h1 className="text-lg font-black">پرتال خودخدمت داوطلب</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          با کد ملی، کد دسترسی و کد تأیید پیامکی وارد شوید و اطلاعات ثبت‌نام را تکمیل کنید.
        </p>
      </header>
      <Msg text={msg} />
      <div className="grid gap-5 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">دریافت کد دسترسی</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="کد ملی">
              <Input value={nationalCode} onChange={(e) => setNationalCode(e.target.value)}
                className="mt-1 h-9 font-mono" dir="ltr" inputMode="numeric" maxLength={10} placeholder="۱۰ رقم" />
            </Field>
            <Button size="sm" disabled={accessMut.isPending} onClick={() => accessMut.mutate()}>دریافت کد</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">ورود به پرتال</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="کد ملی">
              <Input value={nationalCode} onChange={(e) => setNationalCode(e.target.value)}
                className="mt-1 h-9 font-mono" dir="ltr" inputMode="numeric" maxLength={10} placeholder="۱۰ رقم" />
            </Field>
            <Field label="کد دسترسی">
              <Input value={portalCode} onChange={(e) => setPortalCode(e.target.value)}
                className="mt-1 h-9 font-mono" dir="ltr" placeholder="مثال: AP-12AB34CD" />
            </Field>
            <Field label="کد تأیید">
              <Input value={otp} onChange={(e) => setOtp(e.target.value)}
                className="mt-1 h-9 font-mono" dir="ltr" inputMode="numeric" maxLength={6} placeholder="کد ۶ رقمی" />
            </Field>
            <Button size="sm" disabled={verifyMut.isPending} onClick={() => verifyMut.mutate()}>ورود</Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

// ── Step wizard ──────────────────────────────────────────────────────────────

function StepWizard({ view }: { view: ApplicantSessionView }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requested = (params.get('step') ?? '').toUpperCase();
  let step: string = (STEPS as readonly string[]).includes(requested) ? requested : view.next || 'CONFIRM';
  if (step === 'FOREIGN' && !view.form.isForeignNational) {
    step = view.next && view.next !== 'FOREIGN' ? view.next : 'CONFIRM';
  }
  const stepIndex = STEPS.indexOf(step as (typeof STEPS)[number]);
  const [msg, setMsg] = useState<string | null>(null);
  const [mobile, setMobile] = useState('');
  const [supp, setSupp] = useState({ ...view.form });
  const [foreign, setForeign] = useState({
    nationality: view.form.nationality, passportNo: view.form.passportNo,
    permitNo: view.form.permitNo, residenceCountry: view.form.residenceCountry,
  });
  const [checks, setChecks] = useState({ accepted: false, ackLock: false, dpiaAccepted: false, privacyAccepted: false });
  useEffect(() => { setSupp({ ...view.form }); }, [view.form]);

  const saveMut = useMutation({
    mutationFn: ({ s, payload }: { s: string; payload: Record<string, unknown> }) => saveApplicantStep(s, payload),
    onSuccess: async (r) => {
      setMsg(r.next ? 'مرحله ذخیره شد.' : 'همهٔ مراحل تکمیل شد. اطلاعات را ثبت نهایی کنید.');
      await qc.invalidateQueries({ queryKey: ['applicant-session'] });
      setParams({ step: r.next || 'CONFIRM' });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const submitMut = useMutation({
    mutationFn: submitApplicant,
    onSuccess: () => navigate('/applicant/receipt'),
    onError: (e: Error) => setMsg(e.message),
  });
  const logoutMut = useMutation({
    mutationFn: applicantLogout,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['applicant-session'] }),
  });
  const check = (key: keyof typeof checks, label: string) => (
    <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={checks[key]} onChange={(e) => setChecks({ ...checks, [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <>
      <header className="rounded-3xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-black">تکمیل اطلاعات ثبت‌نام</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              کد ملی: <span dir="ltr" className="font-mono">{view.maskedNationalCode}</span>
              {' · '}موبایل: <span dir="ltr" className="font-mono">{view.maskedMobile}</span>
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => logoutMut.mutate()}>خروج</Button>
        </div>
        <div className="mt-5 flex gap-1.5" aria-label="مراحل ثبت‌نام">
          {STEPS.map((s, i) => (
            <div key={s} className="flex-1">
              <div className={`h-1.5 rounded-full ${i <= stepIndex ? 'bg-indigo-700' : 'bg-slate-200 dark:bg-slate-700'}`} />
              <p className={`mt-1 text-center text-[11px] ${i === stepIndex ? 'font-black text-indigo-900 dark:text-indigo-200' : 'text-muted-foreground'}`}>
                {STEP_LABEL[s]}{view.completed.includes(s) ? ' ✓' : ''}
              </p>
            </div>
          ))}
        </div>
      </header>
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{STEP_LABEL[step]}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {step === 'IDENTITY' ? (
            <>
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-muted-foreground dark:bg-slate-800/60">
                <p>نام و نام خانوادگی ثبت‌شده: <b className="text-foreground">{view.fullName || '—'}</b></p>
                <p className="mt-1">کد ملی: <span dir="ltr" className="font-mono">{view.maskedNationalCode}</span> (قفل)</p>
                <p className="mt-1">در صورت مغایرت با آموزش تماس بگیرید.</p>
              </div>
              <Field label="شمارهٔ موبایل">
                <Input value={mobile} onChange={(e) => setMobile(e.target.value)} className="mt-1 h-9 font-mono"
                  dir="ltr" inputMode="numeric" maxLength={11} placeholder={view.maskedMobile} />
              </Field>
              <Button size="sm" disabled={saveMut.isPending}
                onClick={() => saveMut.mutate({ s: 'IDENTITY', payload: { mobile: toEnDigits(mobile) } })}>ذخیره و ادامه</Button>
            </>
          ) : null}

          {step === 'EDUCATION' ? (
            <>
              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-muted-foreground dark:bg-slate-800/60">
                اطلاعات آموزشی از پروندهٔ سنجش خوانده می‌شود و قابل تغییر توسط داوطلب نیست. با تأیید این مرحله، صحت آن را می‌پذیرید.
              </p>
              <Button size="sm" disabled={saveMut.isPending}
                onClick={() => saveMut.mutate({ s: 'EDUCATION', payload: {} })}>تأیید اطلاعات آموزشی</Button>
            </>
          ) : null}

          {step === 'SUPPLEMENTARY' ? (
            <>
              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-muted-foreground dark:bg-slate-800/60">
                این اطلاعات را خودتان وارد می‌کنید و تا پیش از ثبت نهایی قابل ویرایش است. نشانی و تماس اضطراری برای اطلاع‌رسانی و پیگیری پرونده استفاده می‌شود.
              </p>
              <Field label="نشانی محل سکونت">
                <textarea value={supp.address} maxLength={300} rows={2} className={textareaCls}
                  onChange={(e) => setSupp({ ...supp, address: e.target.value })} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="کد پستی (۱۰ رقم)">
                  <Input value={supp.postalCode} maxLength={10} dir="ltr" inputMode="numeric" className="mt-1 h-9 font-mono"
                    onChange={(e) => setSupp({ ...supp, postalCode: e.target.value })} />
                </Field>
                <Field label="نام پدر">
                  <Input value={supp.fatherName} maxLength={100} className="mt-1 h-9"
                    onChange={(e) => setSupp({ ...supp, fatherName: e.target.value })} />
                </Field>
                <Field label="نام مادر">
                  <Input value={supp.motherName} maxLength={100} className="mt-1 h-9"
                    onChange={(e) => setSupp({ ...supp, motherName: e.target.value })} />
                </Field>
                <Field label="نسبت تماس اضطراری (اختیاری)">
                  <Input value={supp.emergencyContactRelation} maxLength={50} className="mt-1 h-9"
                    onChange={(e) => setSupp({ ...supp, emergencyContactRelation: e.target.value })} />
                </Field>
                <Field label="نام تماس اضطراری">
                  <Input value={supp.emergencyContactName} maxLength={100} className="mt-1 h-9"
                    onChange={(e) => setSupp({ ...supp, emergencyContactName: e.target.value })} />
                </Field>
                <Field label="موبایل تماس اضطراری">
                  <Input value={supp.emergencyContactPhone} maxLength={11} dir="ltr" inputMode="numeric" className="mt-1 h-9 font-mono"
                    onChange={(e) => setSupp({ ...supp, emergencyContactPhone: e.target.value })} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={supp.isForeignNational}
                  onChange={(e) => setSupp({ ...supp, isForeignNational: e.target.checked })} />
                دانشجوی بین‌المللی / تابعیت غیرایرانی دارم.
              </label>
              <Button size="sm" disabled={saveMut.isPending}
                onClick={() => saveMut.mutate({
                  s: 'SUPPLEMENTARY',
                  payload: {
                    address: supp.address, postalCode: toEnDigits(supp.postalCode),
                    fatherName: supp.fatherName, motherName: supp.motherName,
                    emergencyContactName: supp.emergencyContactName,
                    emergencyContactPhone: toEnDigits(supp.emergencyContactPhone),
                    emergencyContactRelation: supp.emergencyContactRelation,
                    isForeignNational: supp.isForeignNational,
                  },
                })}>ذخیره و ادامه</Button>
            </>
          ) : null}

          {step === 'FOREIGN' ? (
            <>
              <p className="rounded-xl bg-slate-50 p-3 text-xs leading-6 text-muted-foreground dark:bg-slate-800/60">
                اطلاعات اتباع خارجی برای تشکیل پرونده و هماهنگی مجوز تحصیل ضروری است.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="تابعیت">
                  <Input value={foreign.nationality} maxLength={60} className="mt-1 h-9"
                    onChange={(e) => setForeign({ ...foreign, nationality: e.target.value })} />
                </Field>
                <Field label="شمارهٔ پاسپورت">
                  <Input value={foreign.passportNo} maxLength={30} dir="ltr" className="mt-1 h-9 font-mono"
                    onChange={(e) => setForeign({ ...foreign, passportNo: e.target.value })} />
                </Field>
                <Field label="شمارهٔ مجوز اقامت/تحصیل">
                  <Input value={foreign.permitNo} maxLength={30} dir="ltr" className="mt-1 h-9 font-mono"
                    onChange={(e) => setForeign({ ...foreign, permitNo: e.target.value })} />
                </Field>
                <Field label="کشور محل اقامت">
                  <Input value={foreign.residenceCountry} maxLength={60} className="mt-1 h-9"
                    onChange={(e) => setForeign({ ...foreign, residenceCountry: e.target.value })} />
                </Field>
              </div>
              <Button size="sm" disabled={saveMut.isPending}
                onClick={() => saveMut.mutate({ s: 'FOREIGN', payload: { ...foreign } })}>ذخیره و ادامه</Button>
            </>
          ) : null}

          {step === 'CONFIRM' ? (
            <>
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold leading-6 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                پس از ثبت نهایی، اطلاعات قفل می‌شود و کد رهگیری صادر می‌گردد. دیگر امکان ویرایش نخواهید داشت.
                پرونده برای بازبینی به آموزش ارسال می‌شود و شمارهٔ دانشجویی تنها پس از تأیید نهایی آموزش تخصیص داده می‌شود.
              </div>
              <div className="rounded-xl border border-border bg-slate-50 p-3 text-xs leading-6 text-muted-foreground dark:bg-slate-800/60">
                <p><b className="text-foreground">ارزیابی اثر حفاظت داده (DPIA) — نسخهٔ applicant-dpia-v1:</b> داده‌های هویتی و تماس شما رمزنگاری و فقط برای فرایند پذیرش و با دسترسی محدود پردازش می‌شود؛ فیلدهای حساس در نمایش اداری ماسک می‌شوند.</p>
                <p className="mt-1"><b className="text-foreground">سیاست حفظ حریم خصوصی — نسخهٔ applicant-privacy-v1:</b> با ثبت نهایی، پردازش داده‌ها برای پذیرش، صدور شمارهٔ دانشجویی و اطلاع‌رسانی‌های مرتبط را می‌پذیرید.</p>
              </div>
              <div className="space-y-3">
                {check('accepted', 'صحت اطلاعات هویتی، آموزشی و تکمیلی را تأیید می‌کنم.')}
                {check('ackLock', 'قفل شدن اطلاعات پس از ثبت نهایی را می‌پذیرم.')}
                {check('dpiaAccepted', 'مطالعه و پذیرش ارزیابی اثر حفاظت داده (DPIA) را تأیید می‌کنم.')}
                {check('privacyAccepted', 'سیاست حفظ حریم خصوصی را مطالعه و می‌پذیرم.')}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={saveMut.isPending}
                  onClick={() => saveMut.mutate({ s: 'CONFIRM', payload: { ...checks } })}>ذخیرهٔ تأییدیه</Button>
                {!view.next ? (
                  <Button size="sm" disabled={submitMut.isPending} onClick={() => submitMut.mutate()}>
                    ثبت نهایی و صدور کد رهگیری
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>
      {view.trackingCode ? (
        <Link to="/applicant/receipt" className="text-xs font-bold text-indigo-700 hover:underline dark:text-indigo-300">
          مشاهده و چاپ رسید ثبت‌نام
        </Link>
      ) : null}
    </>
  );
}

export function ApplicantPortalPage() {
  const navigate = useNavigate();
  const { data: view, isLoading, isError } = useQuery({
    queryKey: ['applicant-session'], queryFn: getApplicantSession, retry: false,
  });
  useEffect(() => {
    if (view?.isLocked) navigate('/applicant/receipt', { replace: true });
  }, [view?.isLocked, navigate]);
  if (isLoading) return <Shell><Skeleton className="h-72 w-full" /></Shell>;
  if (isError) return <Shell><Msg text="دریافت وضعیت پرونده ناموفق بود." /></Shell>;
  if (!view) return <Shell wide><AccessForms /></Shell>;
  return <Shell><StepWizard view={view} /></Shell>;
}

// ── Receipt ──────────────────────────────────────────────────────────────────

export function ApplicantReceiptPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['applicant-receipt'], queryFn: getApplicantReceipt, retry: false,
  });
  if (isLoading) return <Shell><Skeleton className="h-72 w-full" /></Shell>;
  if (isError || !data) {
    return (
      <Shell>
        <Msg text={(error as Error | null)?.message ?? 'رسید ثبت اطلاعات یافت نشد.'} />
        <Link to="/applicant" className="text-xs font-bold text-indigo-700 hover:underline dark:text-indigo-300">
          بازگشت به پرتال داوطلب
        </Link>
      </Shell>
    );
  }
  const r = data;
  return (
    <Shell>
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button size="sm" onClick={() => window.print()}>چاپ رسید</Button>
        <Link to="/applicant/receipt/print-forms">
          <Button size="sm" variant="outline">چاپ فرم‌های ثبت‌نام، تعهد و تأییدیه</Button>
        </Link>
        <Link to="/applicant">
          <Button size="sm" variant="outline">بازگشت به پرتال</Button>
        </Link>
      </div>
      <article className="rounded-3xl border border-border bg-card p-6 shadow-sm">
        <h1 className="text-center text-base font-black">{r.meta.title}</h1>
        <p className="mt-1 text-center text-xs text-muted-foreground">{r.meta.universityTitle}</p>
        <dl className="mt-5 grid gap-2 text-xs sm:grid-cols-2">
          <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <dt className="text-muted-foreground">کد رهگیری</dt>
            <dd className="font-mono font-bold" dir="ltr">{r.meta.trackingCode}</dd>
          </div>
          <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <dt className="text-muted-foreground">تاریخ صدور</dt><dd className="font-bold">{r.meta.jalali}</dd>
          </div>
          <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <dt className="text-muted-foreground">نام داوطلب</dt><dd className="font-bold">{r.fullName || '—'}</dd>
          </div>
          <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <dt className="text-muted-foreground">کد ملی</dt>
            <dd className="font-mono font-bold" dir="ltr">{r.maskedNationalCode}</dd>
          </div>
          <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <dt className="text-muted-foreground">موبایل</dt>
            <dd className="font-mono font-bold" dir="ltr">{r.maskedMobile}</dd>
          </div>
          <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
            <dt className="text-muted-foreground">وضعیت ثبت</dt><dd className="font-bold">{r.stage.label}</dd>
          </div>
        </dl>
        <div className="mt-4 rounded-xl border border-border p-3 text-xs">
          <p className="font-bold">وضعیت بازبینی آموزش: {r.reviewStage.label}</p>
          <p className="mt-1 text-muted-foreground">{r.reviewStage.description}</p>
        </div>
        <div className="mt-4">
          <p className="text-xs font-bold">مراحل تکمیل‌شده</p>
          <ul className="mt-2 space-y-1 text-xs">
            {r.steps.filter((s) => s.applicable).map((s) => (
              <li key={s.key} className="flex items-center gap-2">
                <StatusBadge label={s.done ? 'تکمیل‌شده' : 'ناتمام'} tone={s.done ? 'ok' : 'warn'} />
                {STEP_LABEL[s.key] ?? s.key}
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-8 grid gap-6 text-xs sm:grid-cols-2">
          <p>امضای داوطلب: ____________________</p>
          <p>تأیید آموزش: ____________________</p>
        </div>
        <p className="mt-6 text-center text-[11px] text-muted-foreground">
          نسخهٔ {faDigits(r.meta.version)} — در صورت مغایرت با آموزش تماس بگیرید.
        </p>
      </article>
    </Shell>
  );
}

// ── Print forms ──────────────────────────────────────────────────────────────

const PRINT_KINDS = [
  { kind: 'REGISTRATION', label: 'فرم ثبت‌نام' },
  { kind: 'COMMITMENT', label: 'تعهدنامه' },
  { kind: 'CONFIRMATION', label: 'تأییدیه' },
];

export function ApplicantPrintFormsPage() {
  const [params] = useSearchParams();
  const [kind, setKind] = useState('REGISTRATION');
  const [copy, setCopy] = useState(params.get('copy')?.toUpperCase() === 'UNOFFICIAL' ? 'UNOFFICIAL' : 'OFFICIAL');
  const [msg, setMsg] = useState<string | null>(null);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['applicant-print-form', kind, copy],
    queryFn: () => generateApplicantPrintForm(kind, copy),
    retry: false,
  });
  useEffect(() => { setMsg(null); }, [kind, copy]);
  return (
    <Shell>
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <Field label="نوع فرم">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={selectCls}>
            {PRINT_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </Field>
        <Field label="نسخه">
          <select value={copy} onChange={(e) => setCopy(e.target.value)} className={selectCls}>
            <option value="OFFICIAL">نسخهٔ رسمی</option>
            <option value="UNOFFICIAL">نسخهٔ غیررسمی (ماسک‌شده)</option>
          </select>
        </Field>
        <Button size="sm" onClick={() => window.print()}>چاپ فرم</Button>
        <Link to="/applicant/receipt">
          <Button size="sm" variant="outline">بازگشت به رسید</Button>
        </Link>
      </div>
      <Msg text={msg} />
      {isLoading ? <Skeleton className="h-72 w-full" /> : null}
      {isError ? <Msg text={(error as Error | null)?.message ?? 'تولید فرم چاپی ناموفق بود.'} /> : null}
      {data ? (
        <article className="relative overflow-hidden rounded-3xl border border-border bg-card p-6 shadow-sm">
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-center text-sm font-black text-slate-200/70 dark:text-slate-700/40" aria-hidden>
            {data.meta.watermarkText}
          </p>
          <div className="relative">
            <h1 className="text-center text-base font-black">{data.meta.title}</h1>
            <p className="mt-1 text-center text-xs text-muted-foreground">
              {data.meta.universityTitle} — {data.meta.copyLabel} — {data.meta.generatedAtJalali}
            </p>
            {data.meta.intro ? <p className="mt-4 text-xs leading-6">{data.meta.intro}</p> : null}
            <dl className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
              {data.rows.map((row) => (
                <div key={row.key} className="flex justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="font-bold">{faDigits(row.value)}</dd>
                </div>
              ))}
            </dl>
            {data.meta.clauses.length ? (
              <ol className="mt-4 list-decimal space-y-1 ps-5 text-xs leading-6">
                {data.meta.clauses.map((clause, i) => <li key={i}>{clause}</li>)}
              </ol>
            ) : null}
            {data.meta.hint ? <p className="mt-3 text-[11px] text-muted-foreground">{data.meta.hint}</p> : null}
            <div className="mt-8 grid gap-6 text-xs sm:grid-cols-2">
              {data.meta.signatureLabels.map((label) => (
                <p key={label}>{label}: ____________________</p>
              ))}
            </div>
          </div>
        </article>
      ) : null}
    </Shell>
  );
}
