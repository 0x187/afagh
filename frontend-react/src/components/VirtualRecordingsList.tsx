import { useState } from 'react';

import { Card, CardContent } from '@/components/ui/card';
import { faDigits, faNumber } from '@/lib/fa';
import { openVirtualRecording, type VirtualRecording } from '@/lib/virtual-classes-api';

// ═══ Recordings table — port of components/VirtualRecordingsList ═══
// Opening goes through the audited open endpoint; the raw URL from the
// list payload is never linked directly.

function fmtDate(s: string | null): string {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return faDigits(s.slice(0, 16).replace('T', ' '));
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      calendar: 'persian',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return faDigits(s.slice(0, 16).replace('T', ' '));
  }
}

export function VirtualRecordingsList({ rows }: { rows: VirtualRecording[] }) {
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const open = async (id: number) => {
    setOpeningId(id);
    setMsg(null);
    try {
      const url = await openVirtualRecording(id);
      if (url && /^https?:\/\//i.test(url)) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        setMsg('نشانی پخش ضبط نامعتبر است.');
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'خطا در باز کردن ضبط کلاس مجازی.');
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="space-y-3">
      {msg ? (
        <Card>
          <CardContent className="px-4 py-2.5 text-xs font-bold text-rose-700">{msg}</CardContent>
        </Card>
      ) : null}
      <Card>
        <CardContent className="overflow-x-auto pt-4">
          {rows.length === 0 ? (
            <p className="p-6 text-center text-xs font-bold text-muted-foreground">
              هنوز ضبط قابل مشاهده‌ای برای شما ثبت نشده است.
            </p>
          ) : (
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">ضبط‌های جلسات کلاس مجازی</caption>
              <thead>
                <tr className="bg-slate-900 text-center text-white">
                  <th scope="col" className="border border-slate-800 p-2.5">عنوان جلسه</th>
                  <th scope="col" className="border border-slate-800 p-2.5">تاریخ ضبط</th>
                  <th scope="col" className="border border-slate-800 p-2.5">مدت</th>
                  <th scope="col" className="border border-slate-800 p-2.5">بازدید</th>
                  <th scope="col" className="border border-slate-800 p-2.5">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border text-center">
                    <td className="border border-border/60 p-2.5 text-right font-extrabold">
                      {r.sessionTitle}
                    </td>
                    <td className="whitespace-nowrap border border-border/60 p-2.5 text-muted-foreground">
                      {fmtDate(r.recordedAt)}
                    </td>
                    <td className="whitespace-nowrap border border-border/60 p-2.5">
                      {faNumber(r.durationMinutes)} دقیقه
                    </td>
                    <td className="border border-border/60 p-2.5">{faNumber(r.viewsCount)}</td>
                    <td className="border border-border/60 p-2.5">
                      <button
                        type="button"
                        disabled={openingId === r.id}
                        onClick={() => void open(r.id)}
                        className="rounded-lg bg-indigo-900 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-indigo-950 disabled:opacity-50"
                      >
                        {openingId === r.id ? '… در حال آماده‌سازی' : '▶ پخش ضبط'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
