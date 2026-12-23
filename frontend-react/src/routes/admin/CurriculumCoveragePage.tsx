import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  deleteCourseMode,
  getCourseModes,
  getCurriculumCoverage,
  getPlanningMode,
  saveCourseMode,
  setPlanningMode,
  type CourseMode,
} from '@/lib/edu-api';
import { faDigits, faNumber } from '@/lib/fa';

// ═══ Curriculum coverage board — port of admin/curriculum/coverage ═══
// Plus: planning-mode toggle (0146) for the curriculum detail header and
// course-modes card (0150/0152) for the tuition page.

function yearRange(from: number | null, to: number | null): string {
  if (from == null && to == null) return '—';
  if (from == null) return `تا ${faDigits(String(to))}`;
  if (to == null || to === from) return faDigits(String(from));
  return `${faDigits(String(from))}–${faDigits(String(to))}`;
}

export function AdminCurriculumCoveragePage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['curriculum-coverage'], queryFn: getCurriculumCoverage, staleTime: 30_000,
  });
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="space-y-2 py-8 text-center">
        <h2 className="text-sm font-black">{(error as Error | null)?.message ?? 'دانشگاه فعال مشخص نیست'}</h2>
        <p className="text-xs text-muted-foreground">
          برای دیدن پوشش چارت رشته‌ها باید یک دانشگاه فعالِ مجاز انتخاب شود.
          اگر چند دانشگاه دارید، از سوییچرِ سربرگ دانشگاه را انتخاب کنید.
        </p>
        <Link to="/admin/curriculum" className="text-xs font-bold text-indigo-700 hover:underline">
          بازگشت به برنامهٔ درسی
        </Link>
      </CardContent></Card>
    );
  }
  const rows = data.rows;
  const totalStudents = rows.reduce((s, r) => s + r.students, 0);
  const coveredStudents = rows.reduce((s, r) => s + r.covered, 0);
  const uncoveredStudents = rows.reduce((s, r) => s + r.uncovered, 0);
  const withoutPublished = rows.filter((r) => r.published === 0).length;
  const totalPublished = rows.reduce((s, r) => s + r.published, 0);
  const totalDraft = rows.reduce((s, r) => s + r.draft, 0);
  const coveragePercent = totalStudents > 0 ? (coveredStudents / totalStudents) * 100 : null;
  const coverageLabel = coveragePercent == null
    ? '—'
    : `${faDigits(coveragePercent.toFixed(1)).replace('.', '٫')}٪`;

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-950 via-indigo-900 to-slate-900 text-white">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <Badge className="border-transparent bg-amber-400 text-slate-950">پوشش چارت رشته‌ها</Badge>
              <span className="text-xs text-indigo-200">{data.universityTitle}</span>
            </div>
            <h1 className="text-lg font-black">از کدام رشته باید انتشار چارت را شروع کنیم؟</h1>
            <p className="mt-1 text-xs font-bold text-indigo-200">
              {faNumber(rows.length)} رشته/مقطع · {faNumber(totalStudents)} دانشجوی فعال ·{' '}
              {faNumber(totalPublished)} نسخهٔ منتشرشده
            </p>
          </div>
          <Link to="/admin/curriculum"
            className="rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-extrabold text-white transition hover:bg-white/20">
            ← بازگشت به برنامهٔ درسی
          </Link>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardContent className="p-4">
          <div className="text-[11px] font-bold text-muted-foreground">رشته‌های بدون چارت منتشرشده</div>
          <div className={`mt-1 text-2xl font-black ${withoutPublished > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            {faNumber(withoutPublished)}
          </div>
          <div className="mt-1 text-[10px] font-bold text-muted-foreground">از {faNumber(rows.length)} رشته/مقطع</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-[11px] font-bold text-muted-foreground">دانشجویان بدون چارت</div>
          <div className={`mt-1 text-2xl font-black ${uncoveredStudents > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
            {faNumber(uncoveredStudents)}
          </div>
          <div className="mt-1 text-[10px] font-bold text-muted-foreground">از {faNumber(totalStudents)} دانشجوی فعال</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-[11px] font-bold text-muted-foreground">نسخه‌های پیش‌نویس</div>
          <div className="mt-1 text-2xl font-black text-amber-700">{faNumber(totalDraft)}</div>
          <div className="mt-1 text-[10px] font-bold text-muted-foreground">آمادهٔ ارسال برای بررسی</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-[11px] font-bold text-muted-foreground">درصد پوشش</div>
          <div className="mt-1 text-2xl font-black">{coverageLabel}</div>
          <div className="mt-1 text-[10px] font-bold text-muted-foreground">
            {faNumber(coveredStudents)} دانشجو پوشش‌داده‌شده
          </div>
        </CardContent></Card>
      </div>

      <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-4">
        <p className="text-xs font-extrabold leading-relaxed text-amber-900">
          دانشجو تا وقتی چارت رشته‌اش منتشر نشده، در صفحهٔ انتخاب واحد هیچ درسی نمی‌بیند.
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black text-amber-900">
          <span className="rounded-lg border border-amber-300 bg-white px-2.5 py-1">۱. پیش‌نویس</span>
          <span className="text-amber-500">→</span>
          <span className="rounded-lg border border-amber-300 bg-white px-2.5 py-1">۲. ارسال برای بررسی</span>
          <span className="text-amber-500">→</span>
          <span className="rounded-lg border border-amber-300 bg-white px-2.5 py-1">۳. تأیید</span>
          <span className="text-amber-500">→</span>
          <span className="rounded-lg border border-emerald-700 bg-emerald-600 px-2.5 py-1 text-white">انتشار</span>
        </div>
        <p className="text-[11px] font-bold leading-relaxed text-amber-800">
          انتشار، خودش چارت را دوباره اعتبارسنجی می‌کند و چارتی را که «خطای بازدارنده» دارد
          منتشر نمی‌کند؛ ابتدا خطا‌های تبِ «بررسی و خاتمه» را برطرف کنید.
        </p>
      </div>

      {rows.length === 0 ? (
        <Card><CardContent className="space-y-1 py-8 text-center">
          <h3 className="text-sm font-black">هنوز رشته یا دانشجویی برای این دانشگاه ثبت نشده است</h3>
          <p className="text-xs font-bold text-muted-foreground">
            وقتی رشته‌ها و دانشجویان فعال در این دانشگاه ثبت شوند، وضعیت پوشش چارت همین‌جا نمایش داده می‌شود.
          </p>
        </CardContent></Card>
      ) : (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
              پوشش چارت به تفکیک رشته و مقطع
              <span className="text-[11px] font-bold text-muted-foreground">
                مرتب‌شده بر اساس «دانشجوی بدون چارت» (بیشترین اول)
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full border-collapse text-center text-xs">
              <thead><tr className="border-b border-border text-muted-foreground">
                <th className="p-2 text-right">رشته</th><th className="p-2">مقطع</th>
                <th className="p-2">دانشجوی فعال</th><th className="p-2">پوشش‌داده‌شده</th>
                <th className="p-2">بدون چارت</th><th className="p-2">نسخه‌ها (منتشر/پیش‌نویس/بایگانی)</th>
                <th className="p-2">حالت برنامه‌ریزی</th>
                <th className="p-2">بازهٔ ورودیِ بدون پوشش</th><th className="p-2">اقدام</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const isCovered = r.students > 0 && r.uncovered === 0;
                  return (
                    <tr key={`${r.majorId}:${r.degreeLevelId}`}
                      className={`border-b border-border/50 last:border-0 ${isCovered ? 'bg-emerald-50/70' : ''}`}>
                      <td className="p-2 text-right">
                        <span className="font-extrabold">{isCovered ? '✅ ' : ''}{r.majorName}</span>
                        {r.majorCode ? (
                          <span className="mr-1 font-mono text-[10px] text-muted-foreground">{faDigits(r.majorCode)}</span>
                        ) : null}
                      </td>
                      <td className="p-2 font-bold">{r.degreeTitle}</td>
                      <td className="p-2 font-extrabold">{faNumber(r.students)}</td>
                      <td className="p-2 font-extrabold text-emerald-700">{faNumber(r.covered)}</td>
                      <td className={`p-2 font-extrabold ${r.uncovered > 0 ? 'text-rose-700' : 'text-muted-foreground'}`}>
                        {faNumber(r.uncovered)}
                      </td>
                      <td className="p-2">
                        <div className="flex flex-wrap items-center justify-center gap-1">
                          <Badge className="border-transparent bg-emerald-100 text-emerald-900">{faNumber(r.published)} منتشر</Badge>
                          <Badge className="border-transparent bg-amber-100 text-amber-900">{faNumber(r.draft)} پیش‌نویس</Badge>
                          <Badge variant="secondary">{faNumber(r.archived)} بایگانی</Badge>
                        </div>
                        {r.inProgress > 0 ? (
                          <div className="mt-1 text-[10px] font-bold text-muted-foreground">
                            + {faNumber(r.inProgress)} در بازبینی/تأیید
                          </div>
                        ) : null}
                        {r.published > 0 ? (
                          <div className="mt-1 text-[10px] font-bold text-emerald-700">
                            پنجرهٔ منتشرشده: {yearRange(r.publishedFrom, r.publishedTo)}
                          </div>
                        ) : null}
                      </td>
                      <td className="p-2 text-[10px] font-bold">
                        {r.planningModes.length === 0 ? '—' : r.planningModes.map((m) =>
                          m === 'COURSE_LIST' ? 'فهرست دروس' : 'ترم‌به‌ترم').join('، ')}
                      </td>
                      <td className="p-2 font-bold">
                        {r.uncovered > 0 ? yearRange(r.uncoveredFrom, r.uncoveredTo) : '—'}
                      </td>
                      <td className="p-2">
                        {r.newestDraftId != null ? (
                          <Link to={`/admin/curriculum?version=${r.newestDraftId}`}
                            className="inline-flex rounded-lg bg-amber-100 px-3 py-1.5 text-[11px] font-extrabold text-amber-900 transition hover:bg-amber-200">
                            باز کردن پیش‌نویس
                          </Link>
                        ) : <span className="text-[11px] font-bold text-muted-foreground">بدون پیش‌نویس</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-muted/60 text-[11px] font-black">
                  <td className="p-2 text-right" colSpan={2}>جمع ({faNumber(rows.length)} رشته/مقطع)</td>
                  <td className="p-2">{faNumber(totalStudents)}</td>
                  <td className="p-2 text-emerald-800">{faNumber(coveredStudents)}</td>
                  <td className="p-2 text-rose-800">{faNumber(uncoveredStudents)}</td>
                  <td className="p-2">
                    {faNumber(totalPublished)} / {faNumber(totalDraft)} /{' '}
                    {faNumber(rows.reduce((s, r) => s + r.archived, 0))}
                  </td>
                  <td className="p-2" colSpan={3}>پوشش: {coverageLabel}</td>
                </tr>
              </tfoot>
            </table>
            <p className="mt-3 text-[10px] font-bold leading-relaxed text-muted-foreground">
              تعریف «پوشش‌داده‌شده»: دانشجوی فعالی که سال ورودش داخل بازهٔ ورودیِ دست‌کم یک نسخهٔ
              <b> منتشرشده </b>و<b> عادی (NORMAL) </b>از همان رشته/مقطع باشد. گرایش و نیمسال ورود در
              این شمارش لحاظ نمی‌شود (قاعدهٔ کاملِ حل چارت هنگام انتخاب واحد اعمال می‌شود). فقط
              وضعیت <b>ACTIVE</b> شمرده شده است.
              {data.studentsWithoutMajor > 0 ? (
                <> همچنین {faNumber(data.studentsWithoutMajor)} دانشجوی فعال بدون رشتهٔ ثبت‌شده در این آمار
                  نیست (در جدول بالا جای نمی‌گیرد).</>
              ) : null}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ── Planning-mode toggle for the curriculum version detail (0146) ──

export function PlanningModeToggle({ versionId, canEdit }: { versionId: number; canEdit: boolean }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['planning-mode', versionId],
    queryFn: () => getPlanningMode(versionId),
    staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const mut = useMutation({
    mutationFn: (mode: string) => setPlanningMode(versionId, mode),
    onSuccess: async (message) => {
      setMsg(message);
      await qc.invalidateQueries({ queryKey: ['planning-mode', versionId] });
      await qc.invalidateQueries({ queryKey: ['curriculum-coverage'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  if (!data) return null;
  const mode = data.planningMode;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="font-bold text-muted-foreground">حالت برنامه‌ریزی:</span>
      <Badge variant="secondary" className="text-[9px]">
        {mode === 'COURSE_LIST' ? 'فهرست دروس بدون ترم‌بندی' : 'چارت ترم‌به‌ترم'}
      </Badge>
      {canEdit ? (
        <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" disabled={mut.isPending}
          onClick={() => mut.mutate(mode === 'COURSE_LIST' ? 'TERM_MAPPED' : 'COURSE_LIST')}>
          {mode === 'COURSE_LIST' ? 'تبدیل به چارت ترم‌به‌ترم' : 'تبدیل به فهرست دروس'}
        </Button>
      ) : null}
      {msg ? <span className="text-muted-foreground">{msg}</span> : null}
    </div>
  );
}

// ── Course modes card (0150/0152) — surfaced on the tuition page ──

export function CourseModesCard() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['course-modes'], queryFn: getCourseModes, staleTime: 30_000,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ code: '', title: '', appliesTuition: '1', note: '' });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['course-modes'] });
  const saveMut = useMutation({
    mutationFn: (input: Partial<CourseMode>) => saveCourseMode(input),
    onSuccess: async () => {
      setMsg('کد دوره ذخیره شد.');
      setForm({ code: '', title: '', appliesTuition: '1', note: '' });
      await invalidate();
    },
    onError: (e: Error) => setMsg(e.message),
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) => deleteCourseMode(id),
    onSuccess: async () => { setMsg('کد دوره حذف شد.'); await invalidate(); },
    onError: (e: Error) => setMsg(e.message),
  });
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">کد‌های دوره و شهریه‌پردازی</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-[11px] text-muted-foreground">
          کد معاف اقلام شارژ شهریه در دفتر مالی نمی‌گیرد. کد دوره همان مقدار دورهٔ تحصیل در پروندهٔ دانشجو است.
        </p>
        {msg ? <p className="text-[11px] text-muted-foreground">{msg}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-2">کد دوره</th><th className="p-2">عنوان دوره</th>
              <th className="p-2">شهریه‌پرداز</th><th className="p-2">یادداشت</th><th className="p-2">عملیات</th>
            </tr></thead>
            <tbody>
              {data.length === 0 ? (
                <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">کد دوره‌ای ثبت نشده است.</td></tr>
              ) : data.map((m) => (
                <tr key={m.id} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-mono" dir="ltr">{m.code}</td>
                  <td className="p-2 font-bold">{m.title}</td>
                  <td className="p-2">
                    <Badge variant="secondary">{m.appliesTuition ? 'مشمول شهریه' : 'معاف از شهریه'}</Badge>
                  </td>
                  <td className="p-2">{m.note ?? '—'}</td>
                  <td className="p-2">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" className="h-7" disabled={saveMut.isPending}
                        onClick={() => saveMut.mutate({ ...m, appliesTuition: m.appliesTuition ? 0 : 1 })}>
                        {m.appliesTuition ? 'معاف کن' : 'مشمول کن'}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 text-rose-600" disabled={deleteMut.isPending}
                        onClick={() => deleteMut.mutate(m.id)}>حذف</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-2 text-[11px]">
          <div className="w-28"><Label>کد دوره</Label>
            <Input className="mt-1 h-8" dir="ltr" value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </div>
          <div className="w-48"><Label>عنوان دوره</Label>
            <Input className="mt-1 h-8" value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="w-40"><Label>شهریه‌پرداز</Label>
            <select value={form.appliesTuition}
              onChange={(e) => setForm({ ...form, appliesTuition: e.target.value })}
              className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2">
              <option value="1">مشمول شهریه</option>
              <option value="0">معاف از شهریه</option>
            </select>
          </div>
          <div className="w-56"><Label>یادداشت</Label>
            <Input className="mt-1 h-8" value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </div>
          <Button size="sm" disabled={saveMut.isPending || !form.code.trim() || !form.title.trim()}
            onClick={() => saveMut.mutate({
              code: form.code, title: form.title,
              appliesTuition: Number(form.appliesTuition), note: form.note || null,
            })}>
            افزودن کد دوره
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
