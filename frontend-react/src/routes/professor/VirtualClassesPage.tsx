import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import {
  deleteVirtualClassroom,
  getProfVirtualOfferings,
  joinVirtualClass,
  syncVirtualClassroomStatus,
  upsertVirtualClassroom,
} from '@/lib/virtual-classes-api';

// ═══ /professor/virtual-classes — port of professor/virtual-classes ═══
// Only the term selected in the switcher; merged offerings are one row.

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

export function ProfessorVirtualClassesPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['professor-virtual-classes'],
    queryFn: getProfVirtualOfferings,
  });
  const rows = data ?? [];

  const refresh = () => qc.invalidateQueries({ queryKey: ['professor-virtual-classes'] });

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await fn());
      await refresh();
    } catch (e) {
      setMsg(`✗ ${e instanceof Error ? e.message : 'عملیات ناموفق بود.'}`);
    } finally {
      setBusy(false);
    }
  };

  const save = (offeringId: number) =>
    run(async () => {
      await upsertVirtualClassroom(offeringId, editName);
      setEditId(null);
      return '✓ کلاس آنلاین ذخیره و در سرور بیگ‌بلوباتن ساخته شد.';
    });

  const remove = (id: number) => {
    if (!window.confirm('کلاس آنلاین حذف شود؟ (جلسه در سرور کلاس مجازی باقی می‌ماند.)')) return;
    void run(async () => {
      await deleteVirtualClassroom(id);
      return '✓ حذف شد.';
    });
  };

  const syncOne = (id: number) =>
    run(async () => {
      const r = await syncVirtualClassroomStatus(id);
      return r.updated > 0
        ? `✓ وضعیت از سرور کلاس مجازی خوانده شد (${faNumber(r.updated)} کلاس).`
        : 'وضعیتی از سرور کلاس مجازی دریافت نشد؛ تنظیمات/دسترسی BBB را بررسی کنید.';
    });

  const join = async (meetingId: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const url = await joinVirtualClass(meetingId);
      if (url && /^https?:\/\//i.test(url)) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        setMsg('✗ ورود به کلاس ناموفق بود.');
      }
    } catch (e) {
      setMsg(`✗ ${e instanceof Error ? e.message : 'ورود به کلاس ناموفق بود.'}`);
    } finally {
      setBusy(false);
    }
  };

  const definedCount = rows.filter((r) => !!r.classroom).length;
  const pendingCount = rows.length - definedCount;
  const runningCount = rows.filter((r) => r.classroom?.isRunning).length;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Card>
        <CardContent className="pt-4">
          <h1 className="text-base font-black sm:text-lg">
            <span aria-hidden="true">📡</span> کلاس‌های آنلاین من (بیگ‌بلوباتن)
          </h1>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            فقط کلاس‌های <b>نیم‌سال انتخاب‌شده در سوئیچر بالا</b> نمایش داده می‌شوند. برای هر ارائه، یک کلاس آنلاین
            تعریف کنید تا دانشجویان آن را در داشبورد خود ببینند و با یک کلیک وارد شوند. «شروع جلسه» اتاق مدیریت
            جلسه را برای شما باز می‌کند.
          </p>
          <Link
            to="/professor/virtual-classes/recordings"
            className="mt-2 inline-block rounded-lg bg-indigo-50 px-3 py-1.5 text-[11px] font-bold text-indigo-900 hover:bg-indigo-100 dark:bg-indigo-950 dark:text-indigo-200"
          >
            <span aria-hidden="true">🎬</span> آرشیو ضبط‌های کلاس‌های من
          </Link>
        </CardContent>
      </Card>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : isError ? (
        <Card>
          <CardContent className="p-4 text-sm font-bold text-rose-700">
            {error instanceof Error ? error.message : 'دریافت کلاس‌های آنلاین ناموفق بود.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {msg ? (
            <Card>
              <CardContent className="px-4 py-2.5 text-xs font-bold">{msg}</CardContent>
            </Card>
          ) : null}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'کل کلاس‌های این نیمسال', value: rows.length, cls: 'border-border bg-card' },
              { label: 'کلاس آنلاین تعریف‌شده', value: definedCount, cls: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' },
              { label: 'در انتظار تعریف', value: pendingCount, cls: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200' },
              { label: 'در حال برگزاری', value: runningCount, cls: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200' },
            ].map((s) => (
              <div key={s.label} className={`rounded-xl border p-3 text-center ${s.cls}`}>
                <div className="text-lg font-black">{faNumber(s.value)}</div>
                <div className="mt-0.5 text-[11px] font-bold opacity-80">{s.label}</div>
              </div>
            ))}
          </div>

          <Card>
            <CardContent className="overflow-x-auto pt-4">
              <table className="w-full border-collapse text-xs">
                <caption className="sr-only">جدول کلاس‌های مجازی</caption>
                <thead>
                  <tr className="bg-slate-900 text-center text-white">
                    <th scope="col" className="border border-slate-800 p-2.5">درس / گروه</th>
                    <th scope="col" className="border border-slate-800 p-2.5">دانشجو</th>
                    <th scope="col" className="border border-slate-800 p-2.5">وضعیت کلاس آنلاین</th>
                    <th scope="col" className="border border-slate-800 p-2.5">عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-6 text-center font-bold text-muted-foreground">
                        در این نیم‌سال کلاسی برای شما ثبت نشده است.
                      </td>
                    </tr>
                  ) : null}
                  {rows.map((r) => (
                    <tr key={r.offeringId} className="border-t border-border text-center">
                      <td className="p-2.5 text-right font-extrabold">
                        <span className="ml-1 font-mono text-[11px] text-indigo-900 dark:text-indigo-300">
                          {r.courseCode}
                        </span>
                        {r.courseTitle}
                        <span className="mr-1 text-[11px] text-muted-foreground">
                          {r.mergedGroupNumbers
                            ? `— کلاس ادغامی (گروه‌های ${r.mergedGroupNumbers.map((n) => faNumber(n)).join('، ')})`
                            : `— گروه ${faNumber(r.groupNumber)}`}
                        </span>
                      </td>
                      <td className="p-2.5 font-bold">{faNumber(r.enrolledCount)}</td>
                      <td className="p-2.5">
                        {r.classroom ? (
                          <div className="space-y-0.5">
                            <div className="font-bold">{r.classroom.name}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {r.classroom.isRunning ? (
                                <span className="animate-pulse font-black text-rose-600">
                                  ● در حال برگزاری ({faNumber(r.classroom.participantCount)} نفر)
                                </span>
                              ) : (
                                'برگزار نشده'
                              )}
                              {r.classroom.recordingsCount > 0 ? (
                                <span className="mr-1">· {faNumber(r.classroom.recordingsCount)} ضبط</span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-muted-foreground/80">
                              آخرین همگام‌سازی: {fmtDate(r.classroom.lastSyncedAt)}
                            </div>
                          </div>
                        ) : (
                          <span className="font-bold text-muted-foreground">تعریف نشده</span>
                        )}
                      </td>
                      <td className="p-2.5">
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          {editId === r.offeringId ? (
                            <>
                              <input
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder={`${r.courseCode} — ${r.courseTitle}`}
                                className="w-44 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-bold"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void save(r.offeringId)}
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-extrabold text-white disabled:opacity-50"
                              >
                                {busy ? '…' : '💾 ذخیره'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setEditId(null)}
                                className="rounded-lg bg-muted px-2 py-1.5 text-[11px] font-bold"
                                aria-label="بستن"
                              >
                                <span aria-hidden="true">✕</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setEditId(r.offeringId);
                                  setEditName(r.classroom?.name ?? `${r.courseCode} — ${r.courseTitle}`);
                                }}
                                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-extrabold text-white disabled:opacity-50"
                              >
                                {r.classroom ? '✏️ ویرایش' : '➕ تعریف کلاس آنلاین'}
                              </button>
                              {r.classroom ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void join(r.classroom!.meetingId)}
                                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-extrabold text-white disabled:opacity-50"
                                  >
                                    {busy ? '…' : '🎥 ورود / شروع جلسه'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void syncOne(r.classroom!.id)}
                                    className="rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-950 disabled:opacity-50"
                                    title="خواندن وضعیت از سرور کلاس مجازی"
                                  >
                                    <span aria-hidden="true">🔄</span> همگام‌سازی
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => remove(r.classroom!.id)}
                                    className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-extrabold text-white disabled:opacity-50"
                                  >
                                    <span aria-hidden="true">🗑</span> حذف
                                  </button>
                                </>
                              ) : null}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          <p className="text-[11px] leading-6 text-muted-foreground">
            پس از تعریف کلاس، دانشجویان آن را در داشبورد خود می‌بینند و با یک کلیک وارد می‌شوند. «ورود / شروع جلسه» اتاق کلاس را در سرور بیگ‌بلوباتن باز می‌کند و «همگام‌سازی» وضعیت (در حال برگزاری/تعداد حاضرین/ضبط‌ها) را از همان سرور می‌خواند.
          </p>
        </div>
      )}
    </div>
  );
}
