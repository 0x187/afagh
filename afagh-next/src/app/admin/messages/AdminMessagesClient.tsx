'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { adminSendMessageCenterAction } from '@/lib/message-center-actions';
import {
  MESSAGE_BODY_MAX,
  MESSAGE_CENTER_AUDIENCES,
  MESSAGE_TITLE_MAX,
  type MessageCenterAudience,
} from '@/lib/message-center-core';
import type { AdminMessagesPage } from '@/lib/message-center';

function formatFa(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const AUDIENCE_LABEL: Record<string, string> = Object.fromEntries(
  MESSAGE_CENTER_AUDIENCES.map(a => [a.value, a.label]),
);

export default function AdminMessagesClient({ data }: { data: AdminMessagesPage }) {
  const router = useRouter();
  const [audience, setAudience] = useState<MessageCenterAudience>('ALL');
  const [targetUserId, setTargetUserId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await adminSendMessageCenterAction({
        title,
        body,
        audience,
        targetUserId: audience === 'USER' ? targetUserId : undefined,
      });
      if (!res.ok) {
        setError(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')));
        return;
      }
      setMessage(`پیام با موفقیت برای ${res.recipientCount.toLocaleString('fa-IR')} گیرنده ارسال شد.`);
      setTitle('');
      setBody('');
      setTargetUserId('');
      router.refresh();
    });
  };

  const inputCls =
    'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500';

  return (
    <div className="space-y-4" dir="rtl">
      <div className="card p-4 sm:p-5">
        <h1 className="text-lg font-extrabold text-slate-900">مرکز پیام یکپارچه</h1>
        <p className="mt-1 text-xs leading-6 text-slate-500">
          ارسال پیام و اطلاعیه به دانشجویان، اساتید یا یک کاربر مشخص در محدودهٔ دانشگاه فعال.
          وضعیت تحویل و خوانده‌شدن پیام‌ها در فهرست پایین قابل پیگیری است.
        </p>
      </div>

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-extrabold text-slate-900">ارسال پیام / اطلاعیه</h2>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-600">مخاطب</span>
            <select
              className={inputCls}
              value={audience}
              onChange={e => setAudience(e.target.value as MessageCenterAudience)}
              disabled={pending}
            >
              {MESSAGE_CENTER_AUDIENCES.map(a => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </label>

          {audience === 'USER' && (
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-600">شناسهٔ کاربر</span>
              <input
                dir="ltr"
                inputMode="numeric"
                className={inputCls}
                value={targetUserId}
                onChange={e => setTargetUserId(e.target.value)}
                placeholder="مثلاً 123"
                disabled={pending}
              />
            </label>
          )}
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-600">عنوان</span>
          <input
            className={inputCls}
            value={title}
            onChange={e => setTitle(e.target.value)}
            maxLength={MESSAGE_TITLE_MAX}
            placeholder="عنوان پیام"
            disabled={pending}
          />
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-600">متن پیام</span>
          <textarea
            className={`${inputCls} min-h-28 leading-7`}
            value={body}
            onChange={e => setBody(e.target.value)}
            maxLength={MESSAGE_BODY_MAX}
            placeholder="متن پیام یا اطلاعیه را بنویسید…"
            disabled={pending}
          />
        </label>

        {error && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
            {message}
          </p>
        )}

        <button
          type="button"
          onClick={submit}
          disabled={pending}
          className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {pending ? 'در حال ارسال…' : 'ارسال پیام'}
        </button>
      </div>

      <div className="card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-slate-900">پیام‌های ارسال‌شده</h2>
          <span className="text-xs font-bold text-slate-500">
            مجموع: {data.total.toLocaleString('fa-IR')}
          </span>
        </div>

        {data.items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-500">
            هنوز پیامی ارسال نشده است.
          </p>
        ) : (
          <ul className="space-y-3">
            {data.items.map(item => (
              <li key={item.id} className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-slate-900" dir="auto">{item.title}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {AUDIENCE_LABEL[item.audience] ?? item.audience} · {formatFa(item.createdAt)}
                    </p>
                  </div>
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-800">
                    {item.delivery.label}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-slate-700" dir="auto">{item.body}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
                  <span className="rounded-lg bg-slate-100 px-2 py-1 text-slate-700">
                    گیرندگان: {item.delivery.total.toLocaleString('fa-IR')}
                  </span>
                  <span className="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-800">
                    خوانده‌شده: {item.delivery.read.toLocaleString('fa-IR')} ({item.delivery.readPercent.toLocaleString('fa-IR')}٪)
                  </span>
                  <span className="rounded-lg bg-amber-50 px-2 py-1 text-amber-800">
                    خوانده‌نشده: {item.delivery.unread.toLocaleString('fa-IR')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {data.totalPages > 1 && (
          <nav className="flex items-center justify-between gap-2 pt-2" aria-label="صفحه‌بندی پیام‌ها">
            {data.hasPrev ? (
              <Link prefetch={false}
                href={`/admin/messages?page=${data.page - 1}`}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                صفحهٔ قبل
              </Link>
            ) : (
              <span className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-400">صفحهٔ قبل</span>
            )}
            <span className="text-xs font-bold text-slate-600">
              صفحهٔ {data.page.toLocaleString('fa-IR')} از {data.totalPages.toLocaleString('fa-IR')}
            </span>
            {data.hasNext ? (
              <Link prefetch={false}
                href={`/admin/messages?page=${data.page + 1}`}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                صفحهٔ بعد
              </Link>
            ) : (
              <span className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-400">صفحهٔ بعد</span>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
