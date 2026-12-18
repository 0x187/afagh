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
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4">
        <div className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-xl font-bold text-white">!</div>
          <h1 className="text-lg font-bold">تغییر رمز عبور</h1>
          <p className="text-xs text-slate-500">برای امنیت حساب شما، لازم است یک رمز جدید انتخاب کنید.</p>
        </div>
        <input className="input text-left" dir="ltr" type="password" placeholder="رمز فعلی" value={current} onChange={e => setCurrent(e.target.value)} />
        <input className="input text-left" dir="ltr" type="password" placeholder="رمز جدید" value={next} onChange={e => setNext(e.target.value)} />
        <input className="input text-left" dir="ltr" type="password" placeholder="تکرار رمز جدید" value={confirm} onChange={e => setConfirm(e.target.value)} />
        {err && <ErrorNotice message={err.message} nextStep={err.nextStep} />}
        {ok && <p className="rounded-xl bg-emerald-50 p-2 text-center text-sm text-emerald-700 dark:border dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">رمز عبور با موفقیت تغییر کرد. در حال انتقال...</p>}
        <button className="btn-primary w-full" disabled={busy || !current || !next || !confirm}>{busy ? 'در حال ثبت...' : 'ثبت رمز جدید'}</button>
      </form>
    </main>
  );
}
