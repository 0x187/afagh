import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import {
  applyDuplicateCleanup,
  fixOfferingDrift,
  fixTermDrift,
  getEnrollmentIntegrity,
  previewDuplicateCleanup,
  type IntegrityDuplicateGroup,
} from '@/lib/edu-api';
import { faDigits, faNumber } from '@/lib/fa';

// ═══ Enrollment integrity — port of admin/enrollment-integrity. ═══

type Msg = { text: string; kind: 'ok' | 'error' } | null;
type PreviewData = { groups: number; rowsToDrop: number; sample: IntegrityDuplicateGroup[] };

const STATUS_LABEL: Record<string, string> = {
  REGISTERED: 'ثبت‌شده',
  WAITLISTED: 'لیست انتظار',
  PENDING_COUNCIL: 'در انتظار شورا',
  DROPPED: 'حذف‌شده',
};

const fa = (n: number | null | undefined) => (n == null ? '—' : faNumber(n));
const faDate = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short' }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
};

function statusChip(status: string): string {
  if (status === 'REGISTERED') return 'bg-emerald-100 text-emerald-800';
  if (status === 'WAITLISTED') return 'bg-sky-100 text-sky-800';
  if (status === 'PENDING_COUNCIL') return 'bg-amber-100 text-amber-800';
  return 'bg-slate-200 text-slate-600';
}

function KpiCard({ title, value, hint, tone }: { title: string; value: string; hint: string; tone: string }) {
  return (
    <div className={`rounded-xl border p-3 ${tone}`}>
      <div className="text-xs text-slate-600">{title}</div>
      <div className="mt-1 text-xl font-bold text-slate-800">{value}</div>
      <div className="mt-1 text-[11px] leading-5 text-slate-500">{hint}</div>
    </div>
  );
}

export function AdminEnrollmentIntegrityPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<Msg>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['enrollment-integrity'],
    queryFn: getEnrollmentIntegrity,
    retry: false,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['enrollment-integrity'] });
  const previewMut = useMutation({
    mutationFn: previewDuplicateCleanup,
    onSuccess: (r) => {
      setPreview(r);
      setMsg({
        text: r.groups
          ? `پیش‌نمایش آماده شد: ${fa(r.groups)} گروه تکراری و ${fa(r.rowsToDrop)} ردیفِ قابلِ حذفِ نرم. هنوز هیچ تغییری اعمال نشده است.`
          : 'گروه تکراری فعالی برای پاک‌سازی پیدا نشد.',
        kind: 'ok',
      });
    },
    onError: (e: Error) => {
      setPreview(null);
      setMsg({ text: e.message || 'خطا در ساخت پیش‌نمایش.', kind: 'error' });
    },
  });
  const applyMut = useMutation({
    mutationFn: applyDuplicateCleanup,
    onSuccess: async (r) => {
      setMsg({
        text: `پاک‌سازی انجام شد: ${fa(r.rowsDropped)} ردیف در ${fa(r.groups)} گروه به «حذف‌شده» تغییر کرد و شمارندهٔ ${fa(r.offeringsRecounted)} ارائه بازشماری شد.`,
        kind: 'ok',
      });
      setPreview(null);
      await refresh();
    },
    onError: (e: Error) => setMsg({ text: e.message || 'خطا در اجرای پاک‌سازی.', kind: 'error' }),
  });
  const fixDriftMut = useMutation({
    mutationFn: fixOfferingDrift,
    onSuccess: async (r) => {
      setMsg({
        text: r.offerings
          ? `${fa(r.offerings)} ارائه اصلاح شد (مجموع اختلاف پیش از اصلاح: ${fa(r.driftBefore)} صندلی).`
          : 'هیچ ارائهٔ ناهمگامی برای اصلاح نبود.',
        kind: 'ok',
      });
      await refresh();
    },
    onError: (e: Error) => setMsg({ text: e.message || 'خطا در اصلاح شمارنده.', kind: 'error' }),
  });
  const fixTermMut = useMutation({
    mutationFn: (id: number) => fixTermDrift(id),
    onSuccess: async (r) => {
      setMsg({
        text: r.updated
          ? `شمارندهٔ ${fa(r.updated)} ارائهٔ این ترم بازشماری شد.`
          : 'همهٔ ارائه‌های این ترم از قبل درست بودند.',
        kind: 'ok',
      });
      await refresh();
    },
    onError: (e: Error) => setMsg({ text: e.message || 'خطا در اصلاح ترم.', kind: 'error' }),
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) {
    return (
      <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
        {error instanceof Error ? error.message : 'خطای غیرمنتظره در اجرای عملیات.'}
      </div>
    );
  }
  if (data.noUniversity) {
    return (
      <div className="p-6 text-sm text-rose-700">
        دانشگاه فعال مشخص نیست؛ برای دیدن این تابلو ابتدا دانشگاه خود را انتخاب کنید.
      </div>
    );
  }

  const pending = previewMut.isPending || applyMut.isPending || fixDriftMut.isPending || fixTermMut.isPending;
  const selectedTermId = termId ?? data.terms[0]?.id ?? 0;
  const runApply = () => {
    if (!preview || preview.rowsToDrop === 0) return;
    const ok = window.confirm(
      `تأیید پاک‌سازی ردیف‌های تکراری\n\nدر ${fa(preview.groups)} گروه، ${fa(preview.rowsToDrop)} ردیفِ اضافی به وضعیت «حذف‌شده» تغییر می‌کند. هیچ ردیفی حذف نمی‌شود و نمره/حضور/اعتراضِ آن‌ها باقی می‌ماند. ادامه می‌دهید؟`,
    );
    if (ok) applyMut.mutate();
  };
  const runFixTerm = () => {
    setMsg(null);
    if (!selectedTermId) {
      setMsg({ text: 'ابتدا یک ترم انتخاب کنید.', kind: 'error' });
      return;
    }
    fixTermMut.mutate(selectedTermId);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-800">بازبینی و اصلاح ثبت‌نام‌ها</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {data.universityName} — یکسان‌سازی شمارندهٔ صندلی و پاک‌سازی ردیف‌های تکراری؛
            هیچ ردیف ثبت‌نامی حذف نمی‌شود (فقط «حذف‌شده» می‌شود تا تاریخچهٔ نمره/حضور حفظ بماند).
          </p>
        </div>
        <div className="max-w-md text-[11px] leading-5 text-slate-500">
          تعریفِ رسمی: صندلیِ اشغال‌شده = ثبت‌نام‌های «ثبت‌شده» + رزرو‌های معتبرِ درخواست‌های بدون
          پیش‌نیاز/تداخل (در انتظار مدیر یا کارشناس).
        </div>
      </div>

      {msg && (
        <div className={`rounded-lg border px-3 py-2 text-xs ${msg.kind === 'ok'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-rose-200 bg-rose-50 text-rose-800'}`}>
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="تعداد ارائه‌های ناهمگام"
          value={fa(data.kpi.driftOfferings)}
          hint={`ارائه‌هایی که عددِ ذخیره‌شده با شمارشِ واقعی یکی نیست${data.scopeTermCode ? ` — نیمسال ${data.scopeTermCode}` : ''}`}
          tone="border-amber-200 bg-amber-50"
        />
        <KpiCard
          title="مجموع اختلاف صندلی"
          value={fa(data.kpi.totalDrift)}
          hint={`جمع قدرمطلقِ اختلافِ شمارنده با شمارشِ واقعی${data.scopeTermCode ? ` — نیمسال ${data.scopeTermCode}` : ''}`}
          tone="border-rose-200 bg-rose-50"
        />
        <KpiCard
          title="تعداد گروه‌های تکراری"
          value={fa(data.kpi.duplicateGroups)}
          hint="گروه‌های (دانشجو، ترم، درس) با بیش از یک ردیف فعال"
          tone="border-sky-200 bg-sky-50"
        />
        <KpiCard
          title="تعداد ردیف‌های اضافی"
          value={fa(data.kpi.extraRows)}
          hint="ردیف‌هایی که پس از نگه‌داشتنِ یک ردیف در هر گروه، اضافه‌اند"
          tone="border-slate-200 bg-slate-50"
        />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
          <h2 className="text-sm font-bold text-slate-800">ناهمگامی شمارندهٔ صندلی</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedTermId}
              onChange={(e) => setTermId(Number(e.target.value))}
              className="rounded-md border border-slate-300 px-2 py-1 text-xs"
              disabled={pending || !data.terms.length}
            >
              {!data.terms.length && <option value={0}>ترمی ثبت نشده</option>}
              {data.terms.map((t) => <option key={t.id} value={t.id}>ترم {t.termCode}</option>)}
            </select>
            <button
              type="button"
              onClick={runFixTerm}
              disabled={pending || !selectedTermId}
              className="rounded-md bg-slate-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              اصلاح کل ترم
            </button>
            <button
              type="button"
              onClick={() => { setMsg(null); fixDriftMut.mutate(); }}
              disabled={pending || data.kpi.driftOfferings === 0}
              className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              اصلاح همه ({fa(data.kpi.driftOfferings)})
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="sr-only">ناهمگامی شمارندهٔ صندلی</caption>
            <thead>
              <tr className="bg-slate-50 text-slate-600">
                <th scope="col" className="px-2 py-2 text-right">درس</th>
                <th scope="col" className="px-2 py-2 text-right">ترم</th>
                <th scope="col" className="px-2 py-2 text-center">گروه</th>
                <th scope="col" className="px-2 py-2 text-center">ظرفیت</th>
                <th scope="col" className="px-2 py-2 text-center">ذخیره‌شده</th>
                <th scope="col" className="px-2 py-2 text-center">شمارش واقعی</th>
                <th scope="col" className="px-2 py-2 text-center">اختلاف</th>
                <th scope="col" className="px-2 py-2 text-center">اصلاح</th>
              </tr>
            </thead>
            <tbody>
              {!data.drift.length ? (
                <tr>
                  <td colSpan={8} className="px-2 py-6 text-center text-slate-500">
                    شمارندهٔ همهٔ ارائه‌ها با شمارش واقعی یکی است. <span aria-hidden>🎉</span>
                  </td>
                </tr>
              ) : data.drift.map((row) => {
                const diff = row.computed - row.stored;
                return (
                  <tr key={row.offeringId} className="border-t border-slate-100">
                    <td className="px-2 py-1.5">
                      <div className="font-bold text-slate-800">{row.courseTitle ?? '—'}</div>
                      <div className="text-[11px] text-slate-500">{row.courseCode ?? '—'} · شناسهٔ ارائه {fa(row.offeringId)}</div>
                    </td>
                    <td className="px-2 py-1.5">{row.termCode ?? '—'}</td>
                    <td className="px-2 py-1.5 text-center">{row.groupNumber ?? '—'}</td>
                    <td className="px-2 py-1.5 text-center">{fa(row.capacity)}</td>
                    <td className="px-2 py-1.5 text-center font-mono">{fa(row.stored)}</td>
                    <td className="px-2 py-1.5 text-center font-mono">{fa(row.computed)}</td>
                    <td className={`px-2 py-1.5 text-center font-mono font-bold ${diff > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {diff > 0 ? `+${fa(diff)}` : fa(diff)}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => { setMsg(null); fixDriftMut.mutate(); }}
                        disabled={pending}
                        className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 hover:bg-amber-200 disabled:opacity-50"
                      >
                        اصلاح
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-2 text-[11px] text-slate-500">
          نمایش حداکثر ۱۰۰ مورد، بدترین اختلاف اول. «اختلاف مثبت» یعنی شمارنده کمتر از واقعیت است.
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
          <h2 className="text-sm font-bold text-slate-800">گروه‌های تکراری (دانشجو، ترم، درس)</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { setMsg(null); previewMut.mutate(); }}
              disabled={pending}
              className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              ۱) پیش‌نمایش پاک‌سازی
            </button>
            <button
              type="button"
              onClick={runApply}
              disabled={pending || !preview || preview.rowsToDrop === 0}
              className="rounded-md bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              ۲) اجرای پاک‌سازی
            </button>
          </div>
        </div>

        {preview && (
          <div className="border-b border-sky-100 bg-sky-50 px-3 py-2 text-xs text-sky-900">
            پیش‌نمایش (بدون نوشتن): {fa(preview.groups)} گروه، {fa(preview.rowsToDrop)} ردیفِ
            قابلِ حذفِ نرم. قاعده: ردیفِ دارای نمره (بالاترین نمره) ← قدیمی‌ترین «ثبت‌شده» ←
            قدیمی‌ترین ردیف.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="sr-only">گروه‌های تکراری — ردیف‌های فعال</caption>
            <thead>
              <tr className="bg-slate-50 text-slate-600">
                <th scope="col" className="px-2 py-2 text-right">دانشجو</th>
                <th scope="col" className="px-2 py-2 text-right">درس / ترم</th>
                <th scope="col" className="px-2 py-2 text-right">ردیف‌های فعال</th>
                <th scope="col" className="px-2 py-2 text-right">قاعدهٔ نگه‌داشتن</th>
              </tr>
            </thead>
            <tbody>
              {!data.duplicates.length ? (
                <tr>
                  <td colSpan={4} className="px-2 py-6 text-center text-slate-500">
                    هیچ گروه تکراریِ فعالی در این دانشگاه نیست. <span aria-hidden>🎉</span>
                  </td>
                </tr>
              ) : data.duplicates.map((g) => (
                <tr key={g.key} className="border-t border-slate-100 align-top">
                  <td className="px-2 py-1.5">
                    <div className="font-bold text-slate-800">{g.studentName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{g.studentCode ?? '—'}</div>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="font-bold text-slate-800">{g.courseTitle}</div>
                    <div className="text-[11px] text-slate-500">{g.courseCode} · ترم {g.termCode}</div>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      {g.rows.map((r) => (
                        <span
                          key={r.enrollmentId}
                          title={`شناسهٔ ثبت‌نام ${r.enrollmentId} · تاریخ ${faDate(r.registeredAt)}`}
                          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${statusChip(r.status)} ${r.keep ? 'ring-1 ring-emerald-500' : ''}`}
                        >
                          گروه {r.groupNumber ?? '—'} · {STATUS_LABEL[r.status] ?? r.status}
                          {r.gradeValue != null ? ` · نمره ${faDigits(r.gradeValue)}` : ''}
                          {r.keep ? ' ✓' : ''}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-[11px] text-slate-600">{g.keepReason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-2 text-[11px] text-slate-500">
          حداکثر ۱۰۰ گروه نمایش داده می‌شود (بیشترین تکرار اول). ردیفِ دارای ✓ همان ردیفی است که
          می‌ماند؛ بقیه «حذف‌شده» می‌شوند و دلیلش در ستون توضیح اورراید ثبت می‌شود.
        </div>
      </section>

      {preview && preview.sample.length > 0 && (
        <section className="rounded-xl border border-sky-200 bg-white">
          <div className="border-b border-sky-100 px-3 py-2 text-sm font-bold text-slate-800">
            نمونهٔ پلنِ پاک‌سازی (تا ۵۰ گروه)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">نمونهٔ پلن پاک‌سازی گروه‌های تکراری</caption>
              <thead>
                <tr className="bg-slate-50 text-slate-600">
                  <th scope="col" className="px-2 py-2 text-right">دانشجو</th>
                  <th scope="col" className="px-2 py-2 text-right">درس / ترم</th>
                  <th scope="col" className="px-2 py-2 text-right">می‌ماند</th>
                  <th scope="col" className="px-2 py-2 text-right">حذفِ نرم</th>
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((g) => (
                  <tr key={`p-${g.key}`} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-1.5">
                      <div className="font-bold text-slate-800">{g.studentName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{g.studentCode ?? '—'}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="font-bold text-slate-800">{g.courseTitle}</div>
                      <div className="text-[11px] text-slate-500">{g.courseCode} · ترم {g.termCode}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      {g.rows.filter((r) => r.keep).map((r) => (
                        <div key={r.enrollmentId} className="text-[11px] text-emerald-800">
                          #{r.enrollmentId} · گروه {r.groupNumber ?? '—'} · {STATUS_LABEL[r.status] ?? r.status}
                          {r.gradeValue != null ? ` · نمره ${faDigits(r.gradeValue)}` : ''} — {g.keepReason}
                        </div>
                      ))}
                    </td>
                    <td className="px-2 py-1.5">
                      {g.rows.filter((r) => !r.keep).map((r) => (
                        <div key={r.enrollmentId} className="text-[11px] text-rose-700">
                          #{r.enrollmentId} · گروه {r.groupNumber ?? '—'} · {STATUS_LABEL[r.status] ?? r.status}
                          {r.gradeValue != null ? ` · نمره ${faDigits(r.gradeValue)}` : ''}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {pending && <div className="text-xs text-slate-500">در حال اجرا…</div>}
    </div>
  );
}
