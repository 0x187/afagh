import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import {
  deleteSanjeshFile,
  getSanjeshEntry,
  uploadSanjeshFile,
} from '@/lib/sanjesh-entry-api';

import { SanjeshFlash } from './_ui';

// ═══ /admin/sanjesh — port of sanjesh/page.tsx (list / upload / delete) ═══
// Upload parses the whole file server-side (every column is stored, even
// unmapped ones) and lands on the field-mapping step, like the reference.

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'پیش‌نویس',
  FIELDS_READY: 'تطبیق فیلد‌ها',
  VALUED: 'براورد شده',
  STAGED: 'منتقل به پذیرش',
  DONE: 'تکمیل',
};

const inputCls =
  'w-full rounded-lg border border-border bg-background px-2 py-1 text-xs';

export function SanjeshFilesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    templateKey: '',
    examYear: '1405',
    termId: '',
    separator: '',
    encoding: '',
  });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['sanjesh-entry'],
    queryFn: getSanjeshEntry,
  });

  const upload = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file || file.size === 0) {
      setMsg({ kind: 'err', text: 'فایل انتخاب نشده است.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await uploadSanjeshFile({ file, ...form });
      await qc.invalidateQueries({ queryKey: ['sanjesh-entry'] });
      navigate(`/admin/sanjesh/${res.data.fileId}/fields`, {
        state: { msg: res.message },
      });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'بارگذاری فایل ناموفق بود.' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number, title: string) => {
    if (!window.confirm(`فایل «${title}» و همهٔ ردیف‌های آن حذف شود؟`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const text = await deleteSanjeshFile(id);
      setMsg({ kind: 'ok', text });
      await qc.invalidateQueries({ queryKey: ['sanjesh-entry'] });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'حذف فایل ناموفق بود.' });
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-rose-700">
          {error instanceof Error ? error.message : 'دریافت فهرست فایل‌های سنجش ناموفق بود.'}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">تبدیل اطلاعات سازمان سنجش</h1>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">
            فایل سنجش را بارگذاری کنید؛ همهٔ ستون‌ها (حتی نگاشت‌نشده‌ها) در دیتابیس ذخیره می‌شوند. سپس تطبیق فیلد‌ها، براورد،
            تطبیق با دانشجویان و انتقال به صف پذیرش.
          </p>
        </div>
        <Link
          to="/admin/admissions"
          className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200"
        >
          <span aria-hidden="true">📥</span> صف پذیرش و ثبت‌نام نهایی ←
        </Link>
      </header>

      <SanjeshFlash
        msg={msg?.kind === 'ok' ? msg.text : null}
        err={msg?.kind === 'err' ? msg.text : null}
      />

      {/* ── بارگذاری فایل ── */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="text-sm font-semibold">بارگذاری فایل جدید</h2>
          <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-12">
            <label className="col-span-2 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-4">
              <span>فایل سنجش (UTF-16LE / UTF-8 / Windows-1256)</span>
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.dat,.csv,text/plain"
                className={inputCls}
              />
            </label>
            <label className="col-span-2 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-3">
              <span>عنوان فایل</span>
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className={inputCls}
                placeholder="مثلاً کاردانی فنی ۱۴۰۵"
              />
            </label>
            <label className="col-span-2 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-3">
              <span>قالب</span>
              <select
                value={form.templateKey}
                onChange={(e) => setForm({ ...form, templateKey: e.target.value })}
                className={inputCls}
              >
                <option value="">تشخیص خودکار از تعداد ستون</option>
                {data.templates.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.key} — {t.title} ({faNumber(t.columnCount)} ستون)
                  </option>
                ))}
              </select>
            </label>
            <label className="col-span-1 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-1">
              <span>سال</span>
              <input
                value={form.examYear}
                onChange={(e) => setForm({ ...form, examYear: e.target.value })}
                inputMode="numeric"
                className={inputCls}
                dir="ltr"
              />
            </label>
            <label className="col-span-1 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-1">
              <span>ترم مقصد</span>
              <select
                value={form.termId}
                onChange={(e) => setForm({ ...form, termId: e.target.value })}
                className={inputCls}
              >
                <option value="">—</option>
                {data.terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.termCode}
                  </option>
                ))}
              </select>
            </label>
            <label className="col-span-1 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-2">
              <span>جداکننده</span>
              <select
                value={form.separator}
                onChange={(e) => setForm({ ...form, separator: e.target.value })}
                className={inputCls}
              >
                <option value="">خودکار ($)</option>
                <option value="$">$ (پیش‌فرض سنجش)</option>
                <option value=",">کاما ,</option>
                <option value=";">نقطه‌ویرگول ;</option>
                <option value="|">پایپ |</option>
                <option value="\t">تب</option>
              </select>
            </label>
            <label className="col-span-1 flex min-w-0 flex-col gap-0.5 text-[11px] text-muted-foreground md:col-span-2">
              <span>شیوهٔ کدینگ</span>
              <select
                value={form.encoding}
                onChange={(e) => setForm({ ...form, encoding: e.target.value })}
                className={inputCls}
              >
                <option value="">تشخیص خودکار</option>
                <option value="utf-16le">UTF-16LE</option>
                <option value="utf-8">UTF-8</option>
                <option value="windows-1256">Windows-1256</option>
              </select>
            </label>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void upload()}
              className="col-span-2 md:col-span-2"
            >
              {busy ? 'در حال بارگذاری…' : 'بارگذاری و پارس'}
            </Button>
          </div>
          <p className="text-[11px] leading-5 text-muted-foreground">
            تعداد ستون از خودِ فایل خوانده می‌شود (نه از قالب) و بعد با قالب‌های شناخته‌شده مقایسه می‌شود؛
            چهار نوع فایل داریم: کاردانی ۵۷، ارشد ۷۴، کاردانی‌به‌کارشناسی ۶۹، سراسری ۸۵ ستون. اگر قالب را
            انتخاب نکنید و تعداد ستون دقیقاً برابر نباشد، نزدیک‌ترین قالب (حداکثر ۵ ستون اختلاف) انتخاب و
            هشدارش ثبت می‌شود. ستون‌های اضافه به‌عنوان «نگاشت‌نشده» ذخیره می‌شوند و از دست نمی‌روند.
          </p>
        </CardContent>
      </Card>

      {/* ── فهرست فایل‌ها ── */}
      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              فایل‌های بارگذاری‌شده ({faNumber(data.files.length)})
            </h2>
            <Link to="/admin/sanjesh/templates" className="text-xs text-teal-700 hover:underline dark:text-teal-400">
              مدیریت قالب‌ها ←
            </Link>
          </div>

          {data.files.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">هنوز فایلی بارگذاری نشده است.</p>
          ) : (
            <div className="max-h-[60vh] overflow-auto rounded-xl border border-border">
              <table className="w-full text-right text-xs">
                <caption className="sr-only">فایل‌های بارگذاری‌شدهٔ سنجش</caption>
                <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
                  <tr>
                    <th scope="col" className="p-2 font-medium">عنوان</th>
                    <th scope="col" className="p-2 font-medium">قالب</th>
                    <th scope="col" className="p-2 font-medium">سال</th>
                    <th scope="col" className="p-2 font-medium">ستون</th>
                    <th scope="col" className="p-2 font-medium">ردیف</th>
                    <th scope="col" className="p-2 font-medium">وضعیت تطبیق</th>
                    <th scope="col" className="p-2 font-medium">وضعیت</th>
                    <th scope="col" className="p-2 font-medium">عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {data.files.map((f) => (
                    <tr key={f.id} className="border-t border-border/60 odd:bg-background even:bg-muted/40">
                      <td className="p-2">
                        <Link
                          to={`/admin/sanjesh/${f.id}/fields`}
                          className="font-medium text-teal-700 hover:underline dark:text-teal-400"
                        >
                          {f.title}
                        </Link>
                        <div className="text-[11px] text-muted-foreground" dir="ltr">
                          {f.fileName ?? ''}
                        </div>
                      </td>
                      <td className="p-2 text-muted-foreground" dir="ltr">
                        {f.templateKey ?? '—'}
                      </td>
                      <td className="p-2 tabular-nums text-muted-foreground">
                        {f.examYear != null ? faDigits(f.examYear) : '—'}
                      </td>
                      <td className="p-2 tabular-nums text-muted-foreground">{faNumber(f.columnCount)}</td>
                      <td className="p-2 tabular-nums text-muted-foreground">{faNumber(f.rowCount)}</td>
                      <td className="p-2 text-muted-foreground">
                        <span className="text-emerald-700 dark:text-emerald-400">{faNumber(f.counters.matched)}</span>
                        {' / '}
                        <span>{faNumber(f.counters.total)}</span>
                      </td>
                      <td className="p-2">
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {STATUS_LABEL[f.status] ?? f.status}
                        </span>
                      </td>
                      <td className="p-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void remove(f.id, f.title)}
                          className="text-[11px] text-red-600 hover:underline disabled:opacity-50"
                        >
                          حذف
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
