'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setTermClearanceAction } from './actions';

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500';
const btnCls =
  'rounded-lg px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50';

export default function ClearanceForm(props: {
  studentId: number;
  terms: { id: number; termTitle: string; isCurrent: number | null }[];
  /** وضعیت فعلی تسویه هر ترم — کلید termId */
  clearedTermIds: Record<number, boolean>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function run(e: React.FormEvent<HTMLFormElement>, cleared: boolean) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const f = new FormData(form);
    const termId = Number(f.get('termId'));
    const note = String(f.get('note') ?? '').trim();
    if (!termId) {
      setMsg({ ok: false, text: 'نیمسال را انتخاب کنید.' });
      return;
    }
    setMsg(null);
    startTransition(async () => {
      const r = await setTermClearanceAction({ studentId: props.studentId, termId, cleared, note });
      if (r.ok) {
        setMsg({ ok: true, text: cleared ? '✅ تسویهٔ نیمسال ثبت شد' : '✅ تسویهٔ نیمسال لغو شد' });
        router.refresh();
      } else {
        setMsg({ ok: false, text: r.error || 'عملیات ناموفق بود' });
      }
    });
  }

  return (
    <form onSubmit={(e) => run(e, true)} className="rounded-lg border border-slate-200 p-3 print:hidden">
      <h4 className="mb-2 text-xs font-bold text-slate-800"><span aria-hidden="true">🏦</span> تسویهٔ مالی نیمسال</h4>
      {msg && (
        <p className={`mb-2 rounded-lg px-3 py-2 text-xs font-bold ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {msg.text}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-2xs font-medium text-slate-600">
          نیمسال
          <select name="termId" className={inputCls} defaultValue="">
            <option value="">انتخاب کنید…</option>
            {props.terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.termTitle}{props.clearedTermIds[t.id] ? ' ✅ تسویه‌شده' : ''}{t.isCurrent === 1 ? ' (جاری)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-2xs font-medium text-slate-600 sm:col-span-2">
          توضیحات (اختیاری)
          <input name="note" className={inputCls} />
        </label>
        <div className="flex items-end gap-2">
          <button type="submit" disabled={pending} className={`${btnCls} bg-emerald-700 hover:bg-emerald-800`}>
            ثبت تسویه
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={(e) => {
              const form = e.currentTarget.closest('form');
              if (form) run({ preventDefault: () => {}, currentTarget: form } as React.FormEvent<HTMLFormElement>, false);
            }}
            className={`${btnCls} bg-rose-600 hover:bg-rose-700`}
          >
            لغو تسویه
          </button>
        </div>
      </div>
    </form>
  );
}
