'use client';

import { useMemo, useState, useTransition } from 'react';
import JalaliDateTimeInput from '@/components/JalaliDateTimeInput';
import { useRouter } from 'next/navigation';
import { formatJalaliDateTime } from '@/lib/calendar';
import { TERM_WINDOW_AUDIENCES, TERM_WINDOW_KIND_LABELS, TERM_WINDOW_KINDS } from '@/lib/term-windows-core';
import { saveTermWindowAction, toggleTermWindowAction } from './actions';

type TermRow = { id: number; termCode: string; title: string; isCurrent: boolean };
type WindowRow = {
  id: number;
  termId: number;
  kind: string;
  title: string;
  audience: string;
  startsAt: string;
  endsAt: string;
  allowAdminOverride: boolean;
  isActive: boolean;
};

type Props = {
  universityName: string;
  terms: TermRow[];
  selectedTermId: number | null;
  kindFilter: string;
  windows: WindowRow[];
};

const KIND_LABELS: Record<string, string> = { ...TERM_WINDOW_KIND_LABELS };
const AUDIENCE_LABELS: Record<string, string> = {
  STUDENT: 'دانشجو',
  STAFF: 'کارکنان/مدیران',
  ALL: 'همه',
};

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function nowLocalInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function emptyForm(termId: number | null) {
  return {
    id: undefined as number | undefined,
    termId: termId ?? 0,
    kind: 'ENROLL',
    title: '',
    audience: 'STUDENT',
    startsAt: nowLocalInput(),
    endsAt: nowLocalInput(),
    allowAdminOverride: true,
    isActive: true,
  };
}

export default function TermWindowsClient({ universityName, terms, selectedTermId, kindFilter, windows }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [form, setForm] = useState(() => emptyForm(selectedTermId));
  const [showForm, setShowForm] = useState(false);

  const selectedTerm = useMemo(() => terms.find((t) => t.id === selectedTermId) ?? null, [terms, selectedTermId]);

  function pushFilter(nextTermId: number | null, nextKind: string) {
    const p = new URLSearchParams();
    if (nextTermId) p.set('termId', String(nextTermId));
    if (nextKind && nextKind !== 'ALL') p.set('kind', nextKind);
    const qs = p.toString();
    router.push(qs ? `/admin/term-windows?${qs}` : '/admin/term-windows');
  }

  function openCreate() {
    setForm(emptyForm(selectedTermId));
    setShowForm(true);
    setMsg(null);
  }

  function openEdit(w: WindowRow) {
    setForm({
      id: w.id,
      termId: w.termId,
      kind: w.kind,
      title: w.title,
      audience: w.audience,
      startsAt: toLocalInputValue(w.startsAt),
      endsAt: toLocalInputValue(w.endsAt),
      allowAdminOverride: w.allowAdminOverride,
      isActive: w.isActive,
    });
    setShowForm(true);
    setMsg(null);
  }

  function submit() {
    setMsg(null);
    startTransition(async () => {
      const res = await saveTermWindowAction({
        id: form.id,
        termId: Number(form.termId),
        kind: form.kind,
        title: form.title,
        audience: form.audience,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        allowAdminOverride: form.allowAdminOverride,
        isActive: form.isActive,
      });
      if (!res.ok) {
        setMsg({ type: 'err', text: res.error ?? 'خطا در ذخیره پنجره.' });
        return;
      }
      setMsg({ type: 'ok', text: form.id ? 'پنجره با موفقیت ویرایش شد.' : 'پنجره با موفقیت ایجاد شد.' });
      setShowForm(false);
      router.refresh();
    });
  }

  function toggle(w: WindowRow) {
    setMsg(null);
    startTransition(async () => {
      const res = await toggleTermWindowAction({ id: w.id, isActive: !w.isActive });
      if (!res.ok) {
        setMsg({ type: 'err', text: res.error ?? 'خطا در تغییر وضعیت.' });
        return;
      }
      setMsg({ type: 'ok', text: w.isActive ? 'پنجره غیرفعال شد.' : 'پنجره فعال شد.' });
      router.refresh();
    });
  }

  return (
    <div className="p-4 md:p-6 space-y-4" dir="rtl">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-gray-900">پنجره‌های تقویم آموزشی</h1>
          <p className="text-sm text-gray-500 mt-1">
            مدیریت بازه‌های زمانی ثبت‌نام و فرآیندهای آموزشی {universityName ? `— ${universityName}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm hover:bg-blue-700"
        >
          پنجرهٔ جدید
        </button>
      </div>

      <div className="bg-white border rounded-xl p-4 flex flex-wrap gap-3 items-end">
        <label className="text-sm">
          <div className="mb-1 text-gray-600">ترم</div>
          <select
            className="border rounded-lg px-3 py-2 min-w-[220px]"
            value={selectedTermId ?? ''}
            onChange={(e) => pushFilter(e.target.value ? Number(e.target.value) : null, kindFilter)}
          >
            <option value="">انتخاب ترم…</option>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.termCode} — {t.title}{t.isCurrent ? ' (جاری)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <div className="mb-1 text-gray-600">نوع پنجره</div>
          <select
            className="border rounded-lg px-3 py-2 min-w-[180px]"
            value={kindFilter}
            onChange={(e) => pushFilter(selectedTermId, e.target.value)}
          >
            <option value="ALL">همه انواع</option>
            {TERM_WINDOW_KINDS.map((k) => (
              <option key={k} value={k}>{KIND_LABELS[k]}</option>
            ))}
          </select>
        </label>
        <div className="text-xs text-gray-500 mr-auto">
          {selectedTerm ? `ترم انتخاب‌شده: ${selectedTerm.termCode}` : 'ترمی انتخاب نشده است.'}
        </div>
      </div>

      {msg && (
        <div className={`rounded-lg px-4 py-3 text-sm ${msg.type === 'ok' ? 'bg-green-50 text-green-800 border border-green-200' : 'bg-red-50 text-red-800 border border-red-200'}`}>
          {msg.text}
        </div>
      )}

      {showForm && (
        <div className="bg-white border rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-gray-900">{form.id ? 'ویرایش پنجره' : 'ایجاد پنجرهٔ جدید'}</h2>
            <button type="button" className="text-sm text-gray-500 hover:text-gray-700" onClick={() => setShowForm(false)}>بستن</button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="text-sm">
              <div className="mb-1 text-gray-600">ترم</div>
              <select className="border rounded-lg px-3 py-2 w-full" value={form.termId} onChange={(e) => setForm({ ...form, termId: Number(e.target.value) })}>
                <option value={0}>انتخاب ترم…</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>{t.termCode} — {t.title}</option>
                ))}
              </select>
            </label>

            <label className="text-sm">
              <div className="mb-1 text-gray-600">نوع پنجره</div>
              <select className="border rounded-lg px-3 py-2 w-full" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                {TERM_WINDOW_KINDS.map((k) => (
                  <option key={k} value={k}>{KIND_LABELS[k]}</option>
                ))}
              </select>
            </label>

            <label className="text-sm">
              <div className="mb-1 text-gray-600">مخاطب</div>
              <select className="border rounded-lg px-3 py-2 w-full" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
                {TERM_WINDOW_AUDIENCES.map((a) => (
                  <option key={a} value={a}>{AUDIENCE_LABELS[a]}</option>
                ))}
              </select>
            </label>

            <label className="text-sm md:col-span-2 lg:col-span-1">
              <div className="mb-1 text-gray-600">عنوان</div>
              <input className="border rounded-lg px-3 py-2 w-full" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="مثلاً ثبت‌نام اصلی نیمسال" />
            </label>

            <label className="text-sm">
              <div className="mb-1 text-gray-600">شروع</div>
              <JalaliDateTimeInput className="w-full" value={form.startsAt} onChange={(v) => setForm({ ...form, startsAt: v })} />
            </label>

            <label className="text-sm">
              <div className="mb-1 text-gray-600">پایان</div>
              <JalaliDateTimeInput className="w-full" value={form.endsAt} onChange={(v) => setForm({ ...form, endsAt: v })} />
            </label>
          </div>

          <div className="flex flex-wrap gap-6 text-sm">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={form.allowAdminOverride} onChange={(e) => setForm({ ...form, allowAdminOverride: e.target.checked })} />
              <span>اجازهٔ عبور ادمین (override)</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
              <span>فعال</span>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <button type="button" disabled={pending} onClick={submit} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm hover:bg-blue-700 disabled:opacity-50">
              {pending ? 'در حال ذخیره…' : 'ذخیره'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 rounded-lg border text-sm hover:bg-gray-50">انصراف</button>
            <span className="text-xs text-gray-500">زمان‌ها به وقت محلی سرور/مرورگر ذخیره می‌شوند.</span>
          </div>
        </div>
      )}

      <div className="bg-white border rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b bg-gray-50 text-sm font-medium text-gray-700">
          پنجره‌های ثبت‌شده ({windows.length.toLocaleString('fa-IR')})
        </div>
        {windows.length === 0 ? (
          <div className="p-8 text-center text-sm text-gray-500">
            پنجره‌ای برای این فیلتر ثبت نشده است.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">پنجره‌های زمانی ترم</caption>
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th scope="col" className="text-right px-4 py-3 font-medium">نوع</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">عنوان</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">مخاطب</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">شروع</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">پایان</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">Override ادمین</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">وضعیت</th>
                  <th scope="col" className="text-right px-4 py-3 font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {windows.map((w) => (
                  <tr key={w.id} className="border-t align-top">
                    <td className="px-4 py-3 whitespace-nowrap">{KIND_LABELS[w.kind] ?? w.kind}</td>
                    <th scope="row" className="px-4 py-3 font-normal text-right">{w.title}</th>
                    <td className="px-4 py-3 whitespace-nowrap">{AUDIENCE_LABELS[w.audience] ?? w.audience}</td>
                    <td className="px-4 py-3 whitespace-nowrap" title={new Date(w.startsAt).toLocaleString('fa-IR')}>{formatJalaliDateTime(w.startsAt)}</td>
                    <td className="px-4 py-3 whitespace-nowrap" title={new Date(w.endsAt).toLocaleString('fa-IR')}>{formatJalaliDateTime(w.endsAt)}</td>
                    <td className="px-4 py-3">{w.allowAdminOverride ? 'بله' : 'خیر'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-1 rounded text-xs ${w.isActive ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                        {w.isActive ? 'فعال' : 'غیرفعال'}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button type="button" className="text-blue-600 hover:underline" onClick={() => openEdit(w)}>ویرایش</button>
                        <button type="button" className="text-amber-700 hover:underline" disabled={pending} onClick={() => toggle(w)}>
                          {w.isActive ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="text-xs text-gray-500 bg-amber-50 border border-amber-100 rounded-lg p-3 leading-6">
        قاعدهٔ گیت: اگر برای یک نوع پنجره (با مخاطب مطابق) هیچ ردیف فعالی ثبت نشده باشد، دسترسی مانند قبل باز می‌ماند. اگر ردیف فعال وجود داشته باشد، فقط در بازهٔ زمانی همان ردیف‌ها اجازه داده می‌شود؛ در غیر این صورت پیام بسته‌بودن همراه با بازهٔ مجاز نمایش داده می‌شود. تداخل بازه‌های فعالِ هم‌نوع پذیرفته نمی‌شود.
      </div>
    </div>
  );
}
