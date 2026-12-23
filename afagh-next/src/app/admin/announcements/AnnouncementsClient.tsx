'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { adminDeleteAnnouncementAction, adminSaveAnnouncementAction } from './actions';
import { ANNOUNCEMENT_AUDIENCES, type AnnouncementAudience, type AnnouncementDto } from '@/lib/announcements-core';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatFa(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

type FormState = {
  id: number | null;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
};

const EMPTY_FORM: FormState = {
  id: null,
  title: '',
  body: '',
  audience: 'ALL',
  startsAt: '',
  endsAt: '',
  isActive: true,
};

export default function AnnouncementsClient({ items }: { items: AnnouncementDto[] }) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const now = Date.now();
  const statusOf = (it: AnnouncementDto) => {
    if (!it.isActive) return { label: 'غیرفعال', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    const start = it.startsAt ? new Date(it.startsAt).getTime() : 0;
    const end = it.endsAt ? new Date(it.endsAt).getTime() : 0;
    if (now < start) return { label: 'زمان‌بندی‌شده', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    if (now > end) return { label: 'پایان‌یافته', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    return { label: 'فعال', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  };

  const startEdit = (it: AnnouncementDto) => {
    setError(null);
    setMessage(null);
    setForm({
      id: it.id,
      title: it.title,
      body: it.body,
      audience: it.audience,
      startsAt: toLocalInput(it.startsAt),
      endsAt: toLocalInput(it.endsAt),
      isActive: it.isActive,
    });
  };

  const submit = () => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await adminSaveAnnouncementAction({
        id: form.id ?? undefined,
        title: form.title,
        body: form.body,
        audience: form.audience,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : '',
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : '',
        isActive: form.isActive,
      });
      if (!res.ok) {
        setError(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
        return;
      }
      setMessage(form.id ? 'اعلان ویرایش شد.' : 'اعلان ثبت شد.');
      setForm(EMPTY_FORM);
      router.refresh();
    });
  };

  const remove = (id: number) => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await adminDeleteAnnouncementAction(id);
      if (!res.ok) {
        setError(((res.error || 'حذف انجام نشد.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
        return;
      }
      setMessage('اعلان حذف شد.');
      if (form.id === id) setForm(EMPTY_FORM);
      router.refresh();
    });
  };

  const inputCls =
    'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500';

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <h1 className="text-lg font-extrabold text-slate-900">اعلان‌های زمان‌بندی‌شده</h1>
        <p className="mt-1 text-sm text-slate-600">
          پیام‌های زمان‌بندی‌شده برای دانشجویان یا اساتید (مثلاً بازهٔ حذف‌و‌اضافه یا معرفی به استاد). نمایش فقط در بازهٔ زمانی تعیین‌شده و برای دانشگاه فعال است.
        </p>
      </div>

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="font-extrabold text-slate-900">{form.id ? 'ویرایش اعلان' : 'اعلان جدید'}</h2>
        {error ? (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</div>
        ) : null}
        {message ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-2">
          <label className="block md:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-600">عنوان</span>
            <input
              value={form.title}
              onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
              maxLength={200}
              className={inputCls}
              placeholder="مثلاً بازهٔ حذف و اضافه ترم جاری"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-600">متن اعلان</span>
            <textarea
              value={form.body}
              onChange={e => setForm(f => ({ ...f, body: e.target.value }))}
              rows={4}
              maxLength={5000}
              className={inputCls}
              placeholder="توضیح کامل اعلان برای مخاطب..."
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">مخاطب</span>
            <select
              value={form.audience}
              onChange={e => setForm(f => ({ ...f, audience: e.target.value as AnnouncementAudience }))}
              className={inputCls}
            >
              {ANNOUNCEMENT_AUDIENCES.map(a => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 pt-6">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))}
              className="h-4 w-4"
            />
            <span className="text-sm font-bold text-slate-700">فعال باشد</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">زمان شروع نمایش</span>
            <input
              type="datetime-local"
              value={form.startsAt}
              onChange={e => setForm(f => ({ ...f, startsAt: e.target.value }))}
              className={inputCls}
              dir="ltr"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">زمان پایان نمایش</span>
            <input
              type="datetime-local"
              value={form.endsAt}
              onChange={e => setForm(f => ({ ...f, endsAt: e.target.value }))}
              className={inputCls}
              dir="ltr"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={submit}
            className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50"
          >
            {pending ? 'در حال ذخیره...' : form.id ? 'ذخیرهٔ تغییرات' : 'ثبت اعلان'}
          </button>
          {form.id ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => { setForm(EMPTY_FORM); setError(null); }}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              انصراف از ویرایش
            </button>
          ) : null}
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="mb-3 font-extrabold text-slate-900">اعلان‌های دانشگاه</h2>
        {items.length === 0 ? (
          <p className="text-sm text-slate-500">هنوز اعلانی ثبت نشده است.</p>
        ) : (
          <ul className="space-y-2">
            {items.map(it => {
              const st = statusOf(it);
              return (
                <li key={it.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-slate-900" dir="auto">{it.title}</p>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-6 text-slate-600" dir="auto">{it.body}</p>
                      <p className="mt-2 text-xs font-bold text-slate-500">
                        مخاطب: {ANNOUNCEMENT_AUDIENCES.find(a => a.value === it.audience)?.label ?? it.audience}
                        {' · '}از {formatFa(it.startsAt)} تا {formatFa(it.endsAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-lg border px-2 py-1 text-xs font-extrabold ${st.cls}`}>{st.label}</span>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => startEdit(it)}
                        className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100"
                      >
                        ویرایش
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => remove(it.id)}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100"
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
