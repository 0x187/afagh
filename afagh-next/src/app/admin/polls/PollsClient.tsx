'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  adminDeletePollAction,
  adminSavePollAction,
  adminSetPollStatusAction,
} from './actions';
import { formatJalaliDateTime } from '@/lib/calendar';
import {
  POLL_AUDIENCES,
  POLL_KINDS,
  POLL_RESULTS_VISIBILITIES,
  type PollAudience,
  type PollKind,
  type ResultsVisibility,
} from '@/lib/polls-core';
import type { PollDto } from '@/lib/polls';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type FormState = {
  id: number | null;
  title: string;
  description: string;
  kind: PollKind;
  audience: PollAudience;
  showResults: ResultsVisibility;
  maxChoices: number;
  startsAt: string;
  endsAt: string;
  createOpen: boolean;
  options: string[];
};

const EMPTY_FORM: FormState = {
  id: null,
  title: '',
  description: '',
  kind: 'POLL',
  audience: 'STUDENT',
  showResults: 'AFTER_CLOSE',
  maxChoices: 1,
  startsAt: '',
  endsAt: '',
  createOpen: false,
  options: ['', ''],
};

const PHASE_BADGE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-600 border-slate-300',
  SCHEDULED: 'bg-amber-50 text-amber-800 border-amber-200',
  OPEN: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  ENDED: 'bg-slate-100 text-slate-600 border-slate-300',
  CLOSED: 'bg-sky-50 text-sky-800 border-sky-300',
};

const PHASE_LABEL: Record<string, string> = {
  DRAFT: 'پیش‌نویس',
  SCHEDULED: 'زمان‌بندی‌شده',
  OPEN: 'باز',
  ENDED: 'پایان‌یافته',
  CLOSED: 'بسته',
};

const KIND_LABEL = (k: string) => POLL_KINDS.find(x => x.value === k)?.label ?? 'نظرسنجی';
const AUDIENCE_LABEL = (a: string) => POLL_AUDIENCES.find(x => x.value === a)?.label ?? '—';

export default function PollsClient({ items }: { items: PollDto[] }) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const startEdit = (it: PollDto) => {
    setError(null);
    setMessage(null);
    setForm({
      id: it.id,
      title: it.title,
      description: it.description,
      kind: it.kind,
      audience: it.audience,
      showResults: it.showResults,
      maxChoices: it.maxChoices,
      startsAt: toLocalInput(it.startsAt),
      endsAt: toLocalInput(it.endsAt),
      createOpen: false,
      options: it.options.length > 0 ? it.options.map(o => o.title) : ['', ''],
    });
  };

  const setOption = (i: number, v: string) =>
    setForm(f => ({ ...f, options: f.options.map((t, idx) => (idx === i ? v : t)) }));

  const submit = () => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await adminSavePollAction({
        id: form.id ?? undefined,
        title: form.title,
        description: form.description,
        kind: form.kind,
        audience: form.audience,
        showResults: form.showResults,
        maxChoices: Number(form.maxChoices),
        status: form.id ? undefined : form.createOpen ? 'OPEN' : 'DRAFT',
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : '',
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : '',
        options: form.options,
      });
      if (!res.ok) {
        setError(res.error || 'خطا در انجام عملیات.');
        return;
      }
      setMessage(form.id ? 'رأی‌گیری ویرایش شد.' : 'رأی‌گیری ثبت شد.');
      setForm(EMPTY_FORM);
      router.refresh();
    });
  };

  const changeStatus = (it: PollDto, next: 'OPEN' | 'CLOSED') => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await adminSetPollStatusAction(it.id, next);
      if (!res.ok) {
        setError(res.error || 'تغییر وضعیت انجام نشد.');
        return;
      }
      setMessage(next === 'OPEN' ? 'رأی‌گیری منتشر شد.' : 'رأی‌گیری بسته شد.');
      router.refresh();
    });
  };

  const remove = (it: PollDto) => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await adminDeletePollAction(it.id);
      if (!res.ok) {
        setError(res.error || 'حذف انجام نشد.');
        return;
      }
      setMessage('رأی‌گیری حذف شد.');
      if (form.id === it.id) setForm(EMPTY_FORM);
      router.refresh();
    });
  };

  const inputCls =
    'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-500';

  const editing = form.id !== null ? items.find(i => i.id === form.id) ?? null : null;
  const windowLocked = editing ? !editing.editableWindow : false;
  const optionsLocked = editing ? !editing.editableOptions : false;

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <h1 className="text-lg font-extrabold text-slate-900">نظرسنجی و انتخابات</h1>
        <p className="mt-1 text-sm text-slate-600">
          رأی‌گیری با پنجرهٔ زمانی، مخاطب و سقفِ انتخاب. رأی‌ها یک‌باره و ناشناس‌اند: نتایج فقط تجمیعی نمایش داده می‌شود و شناسهٔ رأی‌دهنده در هیچ خروجی نمی‌آید.
        </p>
      </div>

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="font-extrabold text-slate-900">{form.id ? 'ویرایش رأی‌گیری' : 'رأی‌گیری جدید'}</h2>
        {error ? (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</div>
        ) : null}
        {message ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
        ) : null}
        {windowLocked ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            بازهٔ زمانیِ رأی‌گیریِ منتشرشده فقط در پیش‌نویس قابل ویرایش است.
          </div>
        ) : null}
        {optionsLocked ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            پس از ثبتِ اولین رأی، گزینه‌ها قفل می‌شوند و دیگر قابل ویرایش نیستند.
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-2">
          <label className="block md:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-600">عنوان</span>
            <input
              value={form.title}
              onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
              maxLength={200}
              className={inputCls}
              placeholder="مثلاً انتخاب نمایندهٔ شورای دانشجویی"
            />
          </label>
          <label className="block md:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-600">توضیح (اختیاری)</span>
            <textarea
              value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              rows={3}
              maxLength={2000}
              className={inputCls}
              placeholder="شرح کوتاهِ رأی‌گیری برای مخاطب..."
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">نوع</span>
            <select
              value={form.kind}
              onChange={e => setForm(f => ({ ...f, kind: e.target.value as PollKind }))}
              className={inputCls}
            >
              {POLL_KINDS.map(k => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">مخاطب</span>
            <select
              value={form.audience}
              onChange={e => setForm(f => ({ ...f, audience: e.target.value as PollAudience }))}
              className={inputCls}
            >
              {POLL_AUDIENCES.map(a => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">نحوهٔ نمایش نتایج</span>
            <select
              value={form.showResults}
              onChange={e => setForm(f => ({ ...f, showResults: e.target.value as ResultsVisibility }))}
              className={inputCls}
            >
              {POLL_RESULTS_VISIBILITIES.map(v => (
                <option key={v.value} value={v.value}>{v.label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">سقفِ انتخاب (تعداد گزینه‌ای که هر نفر می‌تواند بزند)</span>
            <input
              type="number"
              min={1}
              max={10}
              value={form.maxChoices}
              onChange={e => setForm(f => ({ ...f, maxChoices: Number(e.target.value) }))}
              className={inputCls}
              dir="ltr"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">زمان شروع</span>
            <input
              type="datetime-local"
              value={form.startsAt}
              onChange={e => setForm(f => ({ ...f, startsAt: e.target.value }))}
              className={inputCls}
              disabled={windowLocked}
              dir="ltr"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">زمان پایان</span>
            <input
              type="datetime-local"
              value={form.endsAt}
              onChange={e => setForm(f => ({ ...f, endsAt: e.target.value }))}
              className={inputCls}
              disabled={windowLocked}
              dir="ltr"
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600">گزینه‌ها (دست‌کم ۲ مورد)</span>
            <button
              type="button"
              disabled={pending || optionsLocked}
              onClick={() => setForm(f => ({ ...f, options: [...f.options, ''] }))}
              className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
            >
              + افزودن گزینه
            </button>
          </div>
          {form.options.map((t, i) => (
            <div key={i} className="flex gap-2">
              <input
                value={t}
                onChange={e => setOption(i, e.target.value)}
                maxLength={200}
                disabled={optionsLocked}
                className={inputCls}
                placeholder={`گزینهٔ ${i + 1}`}
              />
              <button
                type="button"
                disabled={pending || optionsLocked || form.options.length <= 2}
                onClick={() => setForm(f => ({ ...f, options: f.options.filter((_, idx) => idx !== i) }))}
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                حذف
              </button>
            </div>
          ))}
        </div>

        {!form.id ? (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.createOpen}
              onChange={e => setForm(f => ({ ...f, createOpen: e.target.checked }))}
              className="h-4 w-4"
            />
            <span className="text-sm font-bold text-slate-700">بلافاصله منتشر شود (در پنجرهٔ زمانی)</span>
          </label>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={submit}
            className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50"
          >
            {pending ? 'در حال ذخیره...' : form.id ? 'ذخیرهٔ تغییرات' : 'ثبت رأی‌گیری'}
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
        <h2 className="mb-3 font-extrabold text-slate-900">رأی‌گیری‌های دانشگاه</h2>
        {items.length === 0 ? (
          <p className="text-sm text-slate-500">هنوز رأی‌گیری‌ای ثبت نشده است.</p>
        ) : (
          <ul className="space-y-3">
            {items.map(it => (
              <li key={it.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-extrabold text-slate-900">
                      <span>{it.title}</span>
                      <span className={`rounded-lg border px-2 py-0.5 text-2xs font-extrabold ${PHASE_BADGE[it.phase] ?? PHASE_BADGE.DRAFT}`}>
                        {PHASE_LABEL[it.phase] ?? '—'}
                      </span>
                      <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-2xs font-bold text-slate-600">
                        {KIND_LABEL(it.kind)} · {AUDIENCE_LABEL(it.audience)}
                      </span>
                    </p>
                    {it.description ? (
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-6 text-slate-600">{it.description}</p>
                    ) : null}
                    <p className="mt-1 text-xs font-bold text-slate-500">
                      از {it.startsAt ? formatJalaliDateTime(it.startsAt) : '—'} تا {it.endsAt ? formatJalaliDateTime(it.endsAt) : '—'}
                      {' · '}سقف انتخاب: {it.maxChoices}
                      {' · '}نتایج: {POLL_RESULTS_VISIBILITIES.find(v => v.value === it.showResults)?.label ?? '—'}
                    </p>

                    <div className="mt-2 space-y-1">
                      {it.options.map(o => (
                        <div key={o.id} className="flex items-center gap-2 text-xs">
                          <span className="min-w-0 flex-1 truncate font-bold text-slate-700">{o.title}</span>
                          <span className="w-24 shrink-0 rounded-lg bg-slate-100 px-2 py-0.5 text-center font-mono text-slate-600" dir="ltr">
                            {it.resultsVisible ? `${o.votes} (${o.percent}%)` : '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 text-2xs font-bold text-slate-500">
                      {it.resultsVisible ? `مجموع رأی‌ها: ${it.totalVotes}` : 'نتایج هنوز نمایش داده نمی‌شود'}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => startEdit(it)}
                      className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                    >
                      ویرایش
                    </button>
                    {it.status === 'DRAFT' ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => changeStatus(it, 'OPEN')}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        انتشار
                      </button>
                    ) : null}
                    {it.status === 'OPEN' || it.status === 'CLOSED' ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => changeStatus(it, it.status === 'OPEN' ? 'CLOSED' : 'OPEN')}
                        className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                      >
                        {it.status === 'OPEN' ? 'بستن' : 'بازگشایی'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={pending || !it.deletable}
                      onClick={() => remove(it)}
                      title={it.deletable ? 'حذف پیش‌نویس' : 'فقط پیش‌نویسِ بدون رأی قابل حذف است'}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
