'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { changePasswordAction } from '@/app/login/actions';
import ErrorNotice from '@/components/ui/ErrorNotice';

/**
 * تغییر رمز عبور اجباری (mustChangePassword).
 */
export default function ChangePasswordPage() {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<{ message: string; nextStep?: string } | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setErr(null);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (next !== confirm) {
      setErr({ message: 'تکرار رمز عبور جدید با رمز جدید یکسان نیست.', nextStep: 'هر دو فیلد رمز جدید را دقیقاً یکسان وارد کنید.' });
      return;
    }
    setBusy(true);
    const res = await changePasswordAction(current, next).catch(() => null);
    setBusy(false);
    if (!res) {
      setErr({ message: 'ارتباط با سامانه برقرار نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' });
      return;
    }
    if (!res.ok) {
      setErr({ message: res.error || 'تغییر رمز انجام نشد.', nextStep: (res as any).nextStep || 'رمز فعلی و رمز جدید را بررسی کنید.' });
      return;
    }
    setOk(true);
    setTimeout(() => { router.replace('/'); router.refresh(); }, 900);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4" aria-busy={busy}>
        <div className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-xl font-bold text-white" aria-hidden="true">!</div>
          <h1 className="text-lg font-bold">تغییر رمز عبور</h1>
          <p className="text-xs text-slate-500">برای امنیت حساب شما، لازم است یک رمز جدید انتخاب کنید.</p>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-700">رمز فعلی</span>
          <input className="input text-left" dir="ltr" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} aria-describedby={err ? 'change-password-error' : undefined} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-700">رمز جدید</span>
          <input className="input text-left" dir="ltr" type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} aria-describedby={err ? 'change-password-error' : undefined} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-700">تکرار رمز جدید</span>
          <input className="input text-left" dir="ltr" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} aria-describedby={err ? 'change-password-error' : undefined} />
        </label>
        {err && <div id="change-password-error"><ErrorNotice message={err.message} nextStep={err.nextStep} /></div>}
        {ok && <p role="status" className="rounded-xl bg-emerald-50 p-2 text-center text-sm text-emerald-700 dark:border dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">رمز عبور با موفقیت تغییر کرد. در حال انتقال...</p>}
        <button className="btn-primary w-full" disabled={busy || !current || !next || !confirm}>{busy ? 'در حال ثبت...' : 'ثبت رمز جدید'}</button>
      </form>
    </main>
  );
}
