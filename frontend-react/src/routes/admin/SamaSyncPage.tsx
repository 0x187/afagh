import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import { getSamaSyncStatus, runSamaSync, type SamaSyncRunResult } from '@/lib/admin-modules6-api';

// ═══ همگام‌سازی سما → آفاق (وضعیت + سوابق) — port of admin/sama-sync ═══
//
// Cutover: the engine is ported to Go — upload the Sama TSV exports,
// preview the plan (markdown report), then apply. The plan is always
// rebuilt server-side from the files; nothing is accepted from the browser.

export function SamaSyncPage() {
  const q = useQuery({ queryKey: ['admin-sama-sync'], queryFn: getSamaSyncStatus, staleTime: 30_000 });
  const st = q.data?.data;
  const queryClient = useQueryClient();
  const [enrollFile, setEnrollFile] = useState<File | null>(null);
  const [studentsFile, setStudentsFile] = useState<File | null>(null);
  const [term, setTerm] = useState('');
  const [enc, setEnc] = useState('utf-8');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SamaSyncRunResult | null>(null);

  async function run(mode: 'preview' | 'apply') {
    if (!enrollFile) {
      setResult({ ok: false, error: 'فایل انتخاب واحد (TSV) انتخاب نشده است.' });
      return;
    }
    setBusy(true);
    try {
      const res = await runSamaSync({
        mode, enc, term: term || st?.currentTermCode || '', enrollFile, studentsFile,
      });
      setResult(res);
      if (mode === 'apply' && res.ok) {
        void queryClient.invalidateQueries({ queryKey: ['admin-sama-sync'] });
      }
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message : 'اجرای همگام‌سازی ناموفق بود.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-sky-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">🔄 همگام‌سازی سما → آفاق</h1>
          <p className="mt-1 text-xs leading-6 text-sky-100">
            اجرای هفتگی: افزودنِ ثبت‌نام‌هایی که در سما هستند و در آفاق نیستند، و پرکردنِ نمره‌های خالی.
            حذف واحد یا بازنویسی نمرهٔ موجود هرگز انجام نمی‌شود — این‌ها به‌عنوان اختلاف گزارش می‌شوند.
          </p>
          {st ? (
            <p className="mt-2 text-[10px] text-sky-200">
              دانشگاه فعال: <b>{st.universityTitle}</b> · ترم جاری: <b>{st.currentTermCode ?? '—'}</b>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {q.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : q.isError || !st ? (
        <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت وضعیت همگام‌سازی ناموفق بود. (فقط مدیر ارشد سامانه)</CardContent></Card>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-3">
              <h2 className="text-sm font-black">اجرای همگام‌سازی (آپلود خروجی سما)</h2>
              <div className="flex flex-wrap items-end gap-3 text-xs">
                <label className="space-y-1">
                  <span className="block font-bold">فایل انتخاب واحد (TSV) *</span>
                  <input type="file" accept=".txt,.tsv,.csv" onChange={(e) => setEnrollFile(e.target.files?.[0] ?? null)} />
                </label>
                <label className="space-y-1">
                  <span className="block font-bold">فایل دانشجویان (اختیاری)</span>
                  <input type="file" accept=".txt,.tsv,.csv" onChange={(e) => setStudentsFile(e.target.files?.[0] ?? null)} />
                </label>
                <label className="space-y-1">
                  <span className="block font-bold">ترم</span>
                  <select value={term} onChange={(e) => setTerm(e.target.value)} className="rounded border px-2 py-1">
                    <option value="">(از فایل / ترم جاری)</option>
                    {st.terms.map((t) => (
                      <option key={t.termCode} value={t.termCode}>{t.termCode} — {t.title}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block font-bold">انکودینگ</span>
                  <select value={enc} onChange={(e) => setEnc(e.target.value)} className="rounded border px-2 py-1">
                    <option value="utf-8">UTF-8</option>
                    <option value="windows-1256">Windows-1256</option>
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button disabled={busy || !st.available} onClick={() => void run('preview')}>
                  پیش‌نمایش (بدون نوشتن)
                </Button>
                <Button disabled={busy || !st.available} onClick={() => void run('apply')}>
                  ▶ اجرا
                </Button>
                {busy ? <span className="text-xs text-muted-foreground">در حال اجرا…</span> : null}
              </div>
              {result ? (
                <div className="space-y-2">
                  {result.error ? (
                    <p role="alert" className="text-xs font-bold text-red-600">{result.error}</p>
                  ) : null}
                  {result.summary ? <p className="text-xs font-bold">{result.summary}</p> : null}
                  {result.markdown ? (
                    <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-[11px] leading-5" dir="rtl">
                      {result.markdown}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2">
              <h2 className="text-sm font-black">نیم‌سال‌های دانشگاه</h2>
              <div className="flex flex-wrap gap-1.5">
                {st.terms.map((t) => (
                  <Badge key={t.termCode} variant={t.isCurrent ? 'default' : 'outline'}>
                    {t.termCode} — {t.title}{t.isCurrent ? ' (جاری)' : ''}
                  </Badge>
                ))}
                {!st.terms.length && <p className="text-xs text-muted-foreground">نیم‌سالی ثبت نشده است.</p>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2">
              <h2 className="text-sm font-black">آخرین اجراها</h2>
              {st.runs.length === 0 ? (
                <p className="text-xs text-muted-foreground">تا امروز اجرایی ثبت نشده است.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        {['#', 'زمان', 'کاربر', 'ترم', 'افزوده', 'نمره'].map((h) => (
                          <th key={h} className="p-2 text-right font-black">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {st.runs.map((r) => (
                        <tr key={r.id} className="border-t border-border/50">
                          <td className="p-2 font-mono text-muted-foreground" dir="ltr">{faDigits(r.id)}</td>
                          <td className="p-2 font-mono" dir="ltr">{r.at.slice(0, 19).replace('T', ' ')}</td>
                          <td className="p-2">{r.actor ?? '—'}</td>
                          <td className="p-2 font-mono" dir="ltr">{r.termCode ?? '—'}</td>
                          <td className="p-2 font-bold text-emerald-700 dark:text-emerald-400">{faDigits(r.inserted)}</td>
                          <td className="p-2 font-bold text-sky-700 dark:text-sky-400">{faDigits(r.gradesFilled)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
