'use client';

import { useState } from 'react';
import { faNum } from '@/app/admin/curriculum/curriculum-core';
import { formatJalaliDateTime } from '@/lib/calendar';
import { openVirtualRecordingAction } from '@/lib/virtual-class-recording-actions';
import { notify } from '@/lib/ui-feedback';

type RecordingItem = {
  id: number;
  classroomId: number;
  offeringId: number;
  sessionTitle: string;
  durationMinutes: number;
  recordedAt: string | null;
  viewsCount: number;
};

const fmtDate = (s: string | null) => (s ? formatJalaliDateTime(s) : '—');

export default function VirtualRecordingsList({ rows }: { rows: RecordingItem[] }) {
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const open = (id: number) => {
    setOpeningId(id);
    setMsg(null);
    void (async () => {
      try {
        const res = await openVirtualRecordingAction(id);
        if (res.ok) {
          window.open(res.url, '_blank', 'noopener,noreferrer');
        } else {
          setMsg(res.error);
          notify(res.error, 'error');
        }
      } catch {
        const text = 'خطا در باز کردن ضبط کلاس مجازی.';
        setMsg(text);
        notify(text, 'error');
      } finally {
        setOpeningId(null);
      }
    })();
  };

  return (
    <div className="space-y-3">
      {msg && <div className="card text-xs font-bold text-rose-700">{msg}</div>}
      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-xs font-bold text-slate-500">
            هنوز ضبط قابل مشاهده‌ای برای شما ثبت نشده است.
          </p>
        ) : (
          <table className="w-full text-xs rt border-collapse">
            <caption className="sr-only">ضبط‌های جلسات کلاس مجازی</caption>
            <thead>
              <tr className="bg-slate-900 text-white text-center">
                <th scope="col" className="p-2.5 border border-slate-800">عنوان جلسه</th>
                <th scope="col" className="p-2.5 border border-slate-800">تاریخ ضبط</th>
                <th scope="col" className="p-2.5 border border-slate-800">مدت</th>
                <th scope="col" className="p-2.5 border border-slate-800">بازدید</th>
                <th scope="col" className="p-2.5 border border-slate-800">عملیات</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="text-center border-t border-slate-200">
                  <td className="p-2.5 text-right font-extrabold text-slate-900">{r.sessionTitle}</td>
                  <td className="p-2.5 text-slate-600 whitespace-nowrap">{fmtDate(r.recordedAt)}</td>
                  <td className="p-2.5 text-slate-700 whitespace-nowrap">{faNum(r.durationMinutes)} دقیقه</td>
                  <td className="p-2.5 text-slate-700">{faNum(r.viewsCount)}</td>
                  <td className="p-2.5">
                    <button
                      type="button"
                      disabled={openingId === r.id}
                      onClick={() => open(r.id)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-900 hover:bg-indigo-950 text-white font-extrabold text-2xs disabled:opacity-50"
                    >
                      {openingId === r.id ? '… در حال آماده‌سازی' : <><span aria-hidden="true">{"▶"}</span>{" پخش ضبط"}</>}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
