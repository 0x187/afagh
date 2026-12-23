import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { apiPost } from '@/lib/api';

// ═══ /id — gate scanner entry (port of app/id/page.tsx) ═══
// Two real paths: the printed secure token, or a student-code lookup
// (administrative/guard roles only, enforced server-side). The camera
// frame is decorative in the reference too — no scanner library.

type LookupResult = { ok: boolean; found?: boolean; token?: string; fullName?: string };

export function IdScannerPage() {
  const navigate = useNavigate();
  const [inputToken, setInputToken] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const openToken = (token: string) => {
    if (!token) return;
    navigate(`/id/${encodeURIComponent(token)}`);
  };

  const handleFindByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = studentCode.trim();
    if (!code) return;
    setBusy(true);
    setMessage('');
    try {
      const res = await apiPost<LookupResult>('/public/id/lookup', { studentCode: code });
      if (!res.found || !res.token) {
        setMessage(`برای شمارهٔ دانشجویی «${code}» کارتی صادر نشده است.`);
        return;
      }
      openToken(res.token);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'خطا در استعلام.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-4 text-slate-100" dir="rtl">
      <div className="w-full max-w-md space-y-6 rounded-3xl border border-indigo-900/60 bg-slate-900 p-6 text-center shadow-2xl sm:p-8">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-tr from-indigo-700 to-indigo-500 text-2xl font-black text-white shadow-lg shadow-indigo-600/40">
          <span aria-hidden="true">🛡️</span>
        </div>

        <div>
          <h1 className="text-lg font-black text-white sm:text-xl">اپلیکیشن حراست و گیت ورود دانشگاه</h1>
          <p className="mt-1 text-xs font-bold text-indigo-300">استعلام برخط کارت دانشجویی از پایگاه دادهٔ مرکزی</p>
        </div>

        <div className="group relative flex h-48 w-full flex-col items-center justify-center space-y-2 overflow-hidden rounded-2xl border-2 border-dashed border-indigo-500/60 bg-slate-950">
          <div className="absolute inset-x-8 top-1/2 h-0.5 animate-pulse bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <span className="text-3xl"><span aria-hidden="true">📷</span></span>
          <span className="text-xs font-bold text-slate-400">بارکد کارت دانشجویی را در کادر قرار دهید</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            openToken(inputToken.trim());
          }}
          className="space-y-2"
        >
          <input
            type="text"
            placeholder="توکن امنیتی چاپ‌شده روی کارت"
            value={inputToken}
            onChange={(e) => setInputToken(e.target.value)}
            className="w-full rounded-xl border border-indigo-700/60 bg-slate-950 p-3 text-center font-mono text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-indigo-400"
            dir="ltr"
          />
          <button type="submit" className="w-full rounded-xl bg-indigo-600 py-3 text-xs font-black text-white shadow-lg transition hover:bg-indigo-500">
            <span aria-hidden="true">🔍</span> بررسی وضعیت کارت در پایگاه داده
          </button>
        </form>

        <form onSubmit={handleFindByCode} className="space-y-2 border-t border-slate-800 pt-4">
          <span className="block text-xs font-bold text-slate-400">اگر بارکد خوانده نشد، با شمارهٔ دانشجویی استعلام بگیرید:</span>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="شمارهٔ دانشجویی"
              value={studentCode}
              onChange={(e) => setStudentCode(e.target.value)}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-center font-mono text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-400"
              dir="ltr"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-slate-800 px-4 text-xs font-bold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
            >
              {busy ? <span aria-hidden="true">⏳</span> : 'استعلام'}
            </button>
          </div>
          {message ? <p className="text-[11px] font-bold text-amber-300">{message}</p> : null}
        </form>

        <div className="border-t border-slate-800 pt-3 text-[11px] leading-5 text-slate-500">
          کارت‌ها از مسیر «امور دانشجویی ← صدور کارت» صادر می‌شوند. کارت باطل/مفقود/منقضی و دانشجوی دارای بدهی مالی
          به‌صورت سیستمی قرمز می‌شوند.
        </div>

        <Link to="/" className="block text-xs text-indigo-400 hover:underline">← بازگشت به سامانه</Link>
      </div>
    </div>
  );
}
