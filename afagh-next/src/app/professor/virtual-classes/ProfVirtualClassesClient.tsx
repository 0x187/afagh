'use client';
import { useState, useTransition } from 'react';
import { faNum } from '@/app/admin/curriculum/curriculum-core';
import {
  upsertVirtualClassroomAction,
  deleteVirtualClassroomAction,
  syncVirtualClassStatusAction,
  listMyVirtualOfferings,
  type ProfOfferingRow,
} from './actions';
import { joinVirtualClassAction } from '@/lib/moodle-bbb-actions';
import MobileCardList from '@/components/MobileCardList';
import { formatJalaliDateTime } from '@/lib/calendar';
import { askConfirm, notify } from '@/lib/ui-feedback';

const fmtDate = (s: string | null) => (s ? formatJalaliDateTime(s) : '—');

export default function ProfVirtualClassesClient({ rows: initial }: { rows: ProfOfferingRow[] }) {
  const [rows, setRows] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');

  /** به‌روزرسانی داده‌ها بدون رفرش کامل صفحه (حفظ اسکرول و وضعیت رابط) */
  const refresh = async () => {
    const r = await listMyVirtualOfferings();
    if (r.ok) setRows(r.rows);
  };

  const save = (offeringId: number) => {
    startTransition(async () => {
      const r = await upsertVirtualClassroomAction(offeringId, editName);
      if (r.ok) { setMsg('✓ کلاس آنلاین ذخیره و در سرور بیگ‌بلوباتن ساخته شد.'); setEditId(null); await refresh(); }
      else setMsg(`✗ ${r.error}`);
    });
  };

  const remove = async (id: number) => {
    const ok = await askConfirm({ title: 'حذف کلاس آنلاین', body: 'کلاس آنلاین حذف شود؟ (جلسه در سرور کلاس مجازی باقی می‌ماند.)', confirmText: 'حذف کن', danger: true });
    if (!ok) return;
    startTransition(async () => {
      const r = await deleteVirtualClassroomAction(id);
      if (r.ok) { setMsg('✓ حذف شد.'); await refresh(); }
      else setMsg(`✗ ${r.error}`);
    });
  };

  const syncOne = (id: number) => {
    startTransition(async () => {
      const r = await syncVirtualClassStatusAction(id);
      if (r.ok) {
        const text = (r.updated ?? 0) > 0
          ? `✓ وضعیت از سرور کلاس مجازی خوانده شد (${faNum(r.updated ?? 0)} کلاس).`
          : 'وضعیتی از سرور کلاس مجازی دریافت نشد؛ تنظیمات/دسترسی BBB را بررسی کنید.';
        setMsg(text);
        if ((r.updated ?? 0) > 0) notify(text, 'success');
        else notify(text, 'error');
        await refresh();
      } else {
        const text = `✗ ${r.error}`;
        setMsg(text);
        notify(text, 'error');
      }
    });
  };

  const join = (meetingId: string) => {
    startTransition(async () => {
      const r = await joinVirtualClassAction({ meetingId });
      if (r.ok && r.url) {
        window.open(r.url, '_blank', 'noopener,noreferrer');
      } else {
        const text = `✗ ${r.error || 'ورود به کلاس ناموفق بود.'}`;
        setMsg(text);
        notify(text, 'error');
      }
    });
  };

  const groupLabel = (r: ProfOfferingRow) =>
    r.mergedGroupNumbers ? `کلاس ادغامی (گروه‌های ${r.mergedGroupNumbers.map(faNum).join('، ')})` : `گروه ${faNum(r.groupNumber)}`;

  const renderStatus = (r: ProfOfferingRow) => (
    r.classroom ? (
      <div className="space-y-0.5">
        <div className="font-bold text-slate-800">{r.classroom.name}</div>
        <div className="text-3xs text-slate-500">
          {r.classroom.isRunning ? <span className="text-rose-600 font-black animate-pulse">● در حال برگزاری ({faNum(r.classroom.participantCount)} نفر)</span> : 'برگزار نشده'}
          {r.classroom.recordingsCount > 0 && <span className="mr-1">· {faNum(r.classroom.recordingsCount)} ضبط</span>}
        </div>
        <div className="text-3xs text-slate-400">
          آخرین همگام‌سازی: {fmtDate(r.classroom.lastSyncedAt)}
        </div>
      </div>
    ) : (
      <span className="text-slate-400 font-bold">تعریف نشده</span>
    )
  );

  const renderRowActions = (r: ProfOfferingRow) => (
    <div className="flex flex-wrap items-center justify-center gap-1.5">
      {editId === r.offeringId ? (
        <>
          <input
            value={editName}
            onChange={e => setEditName(e.target.value)}
            placeholder={r.courseCode + ' — ' + r.courseTitle}
            className="border border-slate-300 rounded-lg px-2 py-1 text-2xs font-bold w-44 max-w-full"
          />
          <button disabled={pending} onClick={() => save(r.offeringId)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-extrabold text-2xs disabled:opacity-50">
            {pending ? '…' : <><span aria-hidden="true">{"💾"}</span>{" ذخیره"}</>}
          </button>
          <button disabled={pending} onClick={() => setEditId(null)} className="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-700 font-bold text-2xs" aria-label="بستن"> <span aria-hidden="true">✕</span> </button>
        </>
      ) : (
        <>
          <button
            disabled={pending}
            onClick={() => { setEditId(r.offeringId); setEditName(r.classroom?.name ?? `${r.courseCode} — ${r.courseTitle}`); }}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-extrabold text-2xs disabled:opacity-50"
          >
            {r.classroom ? <><span aria-hidden="true">{"✏️"}</span>{" ویرایش"}</> : <><span aria-hidden="true">{"➕"}</span>{" تعریف کلاس آنلاین"}</>}
          </button>
          {r.classroom && (
            <>
              <button disabled={pending} onClick={() => join(r.classroom!.meetingId)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-extrabold text-2xs disabled:opacity-50">
                {pending ? '…' : <><span aria-hidden="true">{"🎥"}</span>{" ورود / شروع جلسه"}</>}
              </button>
              <button disabled={pending} onClick={() => syncOne(r.classroom!.id)} className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-extrabold text-2xs disabled:opacity-50" title="خواندن وضعیت از سرور کلاس مجازی">
                <span aria-hidden="true">🔄</span> همگام‌سازی
              </button>
              <button disabled={pending} onClick={() => remove(r.classroom!.id)} className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-extrabold text-2xs disabled:opacity-50">
                <span aria-hidden="true">🗑</span> حذف
              </button>
            </>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      {msg && <div className="card text-xs font-bold text-slate-700">{msg}</div>}

      <div className="card overflow-x-auto mc-desktop">
        <table className="w-full text-xs rt border-collapse">
              <caption className="sr-only">جدول کلاس‌های مجازی</caption>
          <thead>
            <tr className="bg-slate-900 text-white text-center">
              <th scope="col" className="p-2.5 border border-slate-800">درس / گروه</th>
              <th scope="col" className="p-2.5 border border-slate-800">دانشجو</th>
              <th scope="col" className="p-2.5 border border-slate-800">وضعیت کلاس آنلاین</th>
              <th scope="col" className="p-2.5 border border-slate-800">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={4} className="p-6 text-center text-slate-500 font-bold">در این نیم‌سال کلاسی برای شما ثبت نشده است.</td></tr>
            )}
            {rows.map(r => (
              <tr key={r.offeringId} className="text-center border-t border-slate-200">
                <td className="p-2.5 text-right font-extrabold text-slate-900">
                  <span className="font-mono text-2xs text-indigo-900 ml-1">{r.courseCode}</span>
                  {r.courseTitle}
                  <span className="text-3xs text-slate-500 mr-1">
                    {r.mergedGroupNumbers ? `— کلاس ادغامی (گروه‌های ${r.mergedGroupNumbers.map(faNum).join('، ')})` : `— گروه ${faNum(r.groupNumber)}`}
                  </span>
                </td>
                <td className="p-2.5 font-bold">{faNum(r.enrolledCount)}</td>
                <td className="p-2.5">{renderStatus(r)}</td>
                <td className="p-2.5">{renderRowActions(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* نمای موبایل: کارتِ جمع‌وجور به‌ازای هر درس (الگوی حضور و غیاب) */}
      <MobileCardList
        rows={rows}
        getKey={(r) => r.offeringId}
        columns={[
          { key: 'courseCode', label: 'درس', title: true, render: (r) => `${r.courseCode} — ${r.courseTitle}` },
          { key: 'group', label: 'گروه', subtitle: true, render: (r) => groupLabel(r) },
          { key: 'enrolledCount', label: 'دانشجو', render: (r) => faNum(r.enrolledCount) },
          { key: 'status', label: 'وضعیت کلاس آنلاین', render: (r) => renderStatus(r) },
        ]}
        renderActions={(r) => renderRowActions(r)}
        empty={<div className="mc-empty">در این نیم‌سال کلاسی برای شما ثبت نشده است.</div>}
      />

      <p className="text-2xs text-slate-500 leading-6">
        پس از تعریف کلاس، دانشجویان آن را در داشبورد خود می‌بینند و با یک کلیک وارد می‌شوند. «ورود / شروع جلسه» اتاق کلاس را در سرور بیگ‌بلوباتن باز می‌کند و «همگام‌سازی» وضعیت (در حال برگزاری/تعداد حاضرین/ضبط‌ها) را از همان سرور می‌خواند.
      </p>
    </div>
  );
}