import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { getAdvancedSearch, setSearchNationalIdFilter } from '@/lib/edu-api';
import { faNumber } from '@/lib/fa';

// ═══ Advanced search — port of admin/search. The national-ID filter is
// posted to the API and kept only in a short-lived HttpOnly cookie. ═══

const ENTITIES = [
  { value: 'student', label: 'دانشجو' },
  { value: 'course', label: 'درس' },
  { value: 'professor', label: 'استاد' },
] as const;

const STUDENT_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'در حال تحصیل' },
  { value: 'GRADUATED', label: 'فارغ‌التحصیل' },
  { value: 'SUSPENDED', label: 'محروم از تحصیل' },
  { value: 'WITHDRAWN', label: 'انصراف' },
  { value: 'EXPELLED', label: 'اخراج' },
  { value: 'TRANSFERRED', label: 'انتقالی / میهمان' },
  { value: 'NO_SHOW', label: 'عدم مراجعه' },
  { value: 'DECEASED', label: 'فوت' },
];
const ACTIVE_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'فعال' },
  { value: 'INACTIVE', label: 'غیرفعال' },
];

export function AdminAdvancedSearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryString = searchParams.toString();
  const qc = useQueryClient();
  const [nationalId, setNationalId] = useState('');
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['advanced-search', queryString],
    queryFn: () => getAdvancedSearch(new URLSearchParams(queryString)),
    retry: false,
  });
  const nidMutation = useMutation({
    mutationFn: ({ value, clear }: { value: string; clear: boolean }) =>
      setSearchNationalIdFilter(value, clear),
    onSuccess: async () => {
      setNationalId('');
      await qc.invalidateQueries({ queryKey: ['advanced-search'] });
    },
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
        {error instanceof Error ? error.message : 'خطا در اجرای جستجو. لطفاً دوباره تلاش کنید یا فیلترها را ساده‌تر کنید.'}
      </div>
    );
  }
  if (data.noUniversity) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <p className="text-base font-black text-rose-700">دسترسی به جستجوی دانشگاهی مجاز نیست</p>
        <p className="mt-2 text-xs leading-6 text-slate-600">
          حساب شما به دانشگاه معتبری متصل نیست؛ بنابراین نتیجه‌ای برای نمایش وجود ندارد.
        </p>
      </div>
    );
  }

  const entity = data.entity;
  const statusOptions = entity === 'student' ? STUDENT_STATUS_OPTIONS : ACTIVE_STATUS_OPTIONS;
  const entityLabel = ENTITIES.find((e) => e.value === entity)?.label ?? 'دانشجو';
  const totalShown = data.students.length + data.courses.length + data.professors.length;
  const activeNid = data.activeNidMasked.length > 0;

  const buildParams = (overrides: Record<string, string | number | null | undefined>) => {
    const nextEntity = String(overrides.entity ?? entity);
    const rawStatus = String(overrides.status ?? data.status);
    const validStatus = statusOptionsFor(nextEntity).some((o) => o.value === rawStatus) ? rawStatus : 'ALL';
    const params: Record<string, string | number | null | undefined> = {
      entity: nextEntity,
      q: data.q,
      name: data.name,
      code: data.code,
      faculty: data.facultyId,
      major: nextEntity === 'student' ? data.majorId : null,
      degree: nextEntity === 'student' || nextEntity === 'course' ? data.degreeId : null,
      status: validStatus === 'ALL' ? undefined : validStatus,
      term: nextEntity === 'course' ? data.termId : null,
      page: 1,
      ...overrides,
    };
    if (nextEntity === 'course') {
      params.major = null;
      params.term = overrides.term ?? data.termId;
    } else if (nextEntity === 'professor') {
      params.major = null;
      params.degree = null;
      params.term = null;
    } else {
      params.term = null;
    }
    if (overrides.entity !== undefined) {
      const ovStatus = String(overrides.status ?? 'ALL');
      params.status = statusOptionsFor(nextEntity).some((o) => o.value === ovStatus) ? ovStatus : undefined;
    }
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') qs.set(key, String(value));
    }
    return qs;
  };
  const hrefWith = (overrides: Record<string, string | number | null | undefined>) => {
    const qs = buildParams(overrides).toString();
    return qs ? `/admin/search?${qs}` : '/admin/search';
  };
  const pageHref = (page: number) => hrefWith({ page });

  const summaryChips = [
    data.q ? `عبارت: ${data.q}` : null,
    data.name ? `نام: ${data.name}` : null,
    data.code ? `کد: ${data.code}` : null,
    activeNid ? `کد ملی: ${data.activeNidMasked}` : null,
    data.facultyId ? `دانشکده: ${data.faculties.find((f) => f.id === data.facultyId)?.name ?? '—'}` : null,
    data.majorId ? `رشته: ${data.majors.find((m) => m.id === data.majorId)?.name ?? '—'}` : null,
    data.degreeId ? `مقطع: ${data.degrees.find((d) => d.id === data.degreeId)?.title ?? '—'}` : null,
    data.termId ? `نیمسال: ${data.terms.find((t) => t.id === data.termId)?.title ?? '—'}` : null,
    data.status !== 'ALL'
      ? `وضعیت: ${statusOptions.find((o) => o.value === data.status)?.label ?? data.status}`
      : null,
  ].filter((c): c is string => Boolean(c));

  const selectCls = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200';
  const labelCls = 'mb-1 block text-xs font-bold text-slate-600';

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const next = new URLSearchParams({ entity });
    for (const key of ['q', 'name', 'code', 'faculty', 'major', 'degree', 'term']) {
      const value = String(fd.get(key) ?? '').trim();
      if (value) next.set(key, value);
    }
    const status = String(fd.get('status') ?? 'ALL');
    if (status !== 'ALL') next.set('status', status);
    next.set('page', '1');
    setSearchParams(next);
  };

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-indigo-900/20 bg-gradient-to-l from-indigo-800 via-indigo-700 to-slate-900 p-4 text-white shadow-lg sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-lg font-black sm:text-xl">
              <span aria-hidden>🔎</span>
              <span>جستجوی پیشرفتهٔ یکپارچه</span>
            </h1>
            <p className="mt-1 text-xs leading-5 text-indigo-50/90">
              جستجوی ترکیبی در دانشجویان، دروس و استادان — محدود به دانشگاه فعال «{data.universityTitle}».
            </p>
          </div>
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold ring-1 ring-inset ring-white/25">
            {data.universityTitle}
          </span>
        </div>
        <nav aria-label="نوع موجودیت" className="mt-4 flex flex-wrap gap-1.5">
          {ENTITIES.map((e) => {
            const active = entity === e.value;
            return (
              <Link
                key={e.value}
                to={hrefWith({ entity: e.value })}
                aria-current={active ? 'page' : undefined}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${active
                  ? 'bg-white text-indigo-800 shadow-sm'
                  : 'bg-white/10 text-white hover:bg-white/20'}`}
              >
                {e.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <form key={queryString} onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <div className="sm:col-span-2">
              <label htmlFor="adv-q" className={labelCls}>عبارت جستجو (نام، کد، شناسه)</label>
              <input
                id="adv-q"
                name="q"
                defaultValue={data.q}
                maxLength={80}
                placeholder="مثلاً نام و نام خانوادگی یا کد دانشجویی/درس/پرسنلی…"
                className={selectCls}
              />
            </div>
            <div>
              <label htmlFor="adv-name" className={labelCls}>نام / نام خانوادگی</label>
              <input id="adv-name" name="name" defaultValue={data.name} maxLength={100} className={selectCls} />
            </div>
            <div>
              <label htmlFor="adv-code" className={labelCls}>
                {entity === 'course' ? 'کد درس' : entity === 'student' ? 'شمارهٔ دانشجویی' : 'کد استادی / پرسنلی'}
              </label>
              <input id="adv-code" name="code" defaultValue={data.code} maxLength={30} className={selectCls} />
            </div>
            <div>
              <label htmlFor="adv-faculty" className={labelCls}>دانشکده</label>
              <select id="adv-faculty" name="faculty" defaultValue={data.facultyId ?? ''} className={selectCls}>
                <option value="">همه</option>
                {data.faculties.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
            {entity === 'student' && (
              <div>
                <label htmlFor="adv-major" className={labelCls}>رشته</label>
                <select id="adv-major" name="major" defaultValue={data.majorId ?? ''} className={selectCls}>
                  <option value="">همه</option>
                  {data.majors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
            )}
            {(entity === 'student' || entity === 'course') && (
              <div>
                <label htmlFor="adv-degree" className={labelCls}>مقطع</label>
                <select id="adv-degree" name="degree" defaultValue={data.degreeId ?? ''} className={selectCls}>
                  <option value="">همه</option>
                  {data.degrees.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                </select>
              </div>
            )}
            {entity === 'course' && (
              <div>
                <label htmlFor="adv-term" className={labelCls}>نیمسال ارائه</label>
                <select id="adv-term" name="term" defaultValue={data.termId ?? ''} className={selectCls}>
                  <option value="">همه</option>
                  {data.terms.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="adv-status" className={labelCls}>وضعیت</label>
              <select id="adv-status" name="status" defaultValue={data.status} className={selectCls}>
                <option value="ALL">همه</option>
                {statusOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="rounded-lg bg-indigo-700 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-800">جستجو</button>
            <Link
              to={`/admin/search?entity=${entity}`}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              پاک کردن فیلترها
            </Link>
            {summaryChips.length > 0 && (
              <span className="text-xs text-slate-500">فیلترهای فعال: {summaryChips.join(' · ')}</span>
            )}
          </div>
        </form>

        <div className="border-t border-slate-100 pt-3">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              nidMutation.mutate({ value: nationalId, clear: false });
            }}
          >
            <div className="min-w-[190px] flex-1 sm:max-w-xs">
              <label htmlFor="adv-nid" className={labelCls}>کد ملی (فیلتر محرمانه)</label>
              <input
                id="adv-nid"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
                placeholder={activeNid ? 'برای تغییر، کد ملی تازه را وارد کنید' : 'کد ملی ۱۰ رقمی'}
                className={selectCls}
              />
            </div>
            <button
              type="submit"
              disabled={nidMutation.isPending}
              className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
            >
              اعمال فیلتر کد ملی
            </button>
            {activeNid && (
              <button
                type="button"
                disabled={nidMutation.isPending}
                onClick={() => nidMutation.mutate({ value: '', clear: true })}
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                حذف فیلتر کد ملی
              </button>
            )}
            <p className="w-full text-xs leading-5 text-slate-500">
              کد ملی در نشانی صفحه یا تاریخچهٔ مرورگر قرار نمی‌گیرد؛ فقط تا ۱۵ دقیقه در کوکی محرمانهٔ نشست می‌ماند و در نتایج به‌صورت پوشانده‌شده نمایش داده می‌شود.
            </p>
          </form>
        </div>
      </div>

      {data.invalidScopeFilter && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">
          یکی از فیلترهای انتخاب‌شده در دامنهٔ این دانشگاه معتبر نیست؛ نتیجه‌ای نمایش داده نمی‌شود.
        </div>
      )}
      {data.queryError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
          خطا در اجرای جستجو. لطفاً دوباره تلاش کنید یا فیلترها را ساده‌تر کنید.
        </div>
      )}

      {!data.invalidScopeFilter && !data.queryError && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-black text-slate-800">نتایج {entityLabel}</h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
              {data.hasMore
                ? `نمایش ${faNumber(totalShown)} نتیجه (نتایج بیشتری موجود است)`
                : `${faNumber(totalShown)} نتیجه`}
            </span>
          </div>

          {totalShown === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-slate-500">نتیجه‌ای با این فیلترها یافت نشد.</p>
          ) : entity === 'student' ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-xs">
                <caption className="sr-only">نتایج جست‌وجوی دانشجویان</caption>
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>
                    {['نام و نام خانوادگی', 'شمارهٔ دانشجویی', 'کد ملی', 'مقطع', 'رشته', 'دانشکده', 'ورودی', 'وضعیت'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2 text-start font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2 font-bold text-slate-800">
                        <Link to={`/admin/students?f_code=${encodeURIComponent(r.studentCode)}`} className="text-indigo-700 hover:underline">
                          {r.fullName}
                        </Link>
                      </td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.studentCode}</td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.nationalCodeMasked || '—'}</td>
                      <td className="px-3 py-2">{r.degreeTitle || '—'}</td>
                      <td className="px-3 py-2">{r.majorName || '—'}</td>
                      <td className="px-3 py-2">{r.facultyName || '—'}</td>
                      <td className="px-3 py-2">{faNumber(r.entryYear)}</td>
                      <td className="px-3 py-2">{r.statusLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : entity === 'course' ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-xs">
                <caption className="sr-only">نتایج جست‌وجوی دروس</caption>
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>
                    {['کد درس', 'عنوان درس', 'مقطع', 'دانشکده', 'گروه آموزشی', 'واحد', 'وضعیت'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2 text-start font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.courses.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.code}</td>
                      <td className="px-3 py-2 font-bold text-slate-800">
                        <Link to="/admin/curriculum" className="text-indigo-700 hover:underline">{r.title}</Link>
                      </td>
                      <td className="px-3 py-2">{r.degreeTitle || '—'}</td>
                      <td className="px-3 py-2">{r.facultyName || '—'}</td>
                      <td className="px-3 py-2">{r.departmentName || '—'}</td>
                      <td className="px-3 py-2">{r.units ?? '—'}</td>
                      <td className="px-3 py-2">{r.isActive === 0 ? 'غیرفعال' : 'فعال'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-xs">
                <caption className="sr-only">نتایج جست‌وجوی استادان</caption>
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>
                    {['نام و نام خانوادگی', 'کد استادی', 'کد پرسنلی', 'کد ملی', 'رتبهٔ علمی', 'گروه / دانشکده', 'وضعیت'].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2 text-start font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.professors.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2 font-bold text-slate-800">
                        <Link to="/admin/staff" className="text-indigo-700 hover:underline">{r.fullName}</Link>
                      </td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.staffCode}</td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.personnelNo || '—'}</td>
                      <td className="px-3 py-2 font-mono" dir="ltr">{r.nationalCodeMasked || '—'}</td>
                      <td className="px-3 py-2">{r.academicRank || r.degree || '—'}</td>
                      <td className="px-3 py-2">{[r.departmentName, r.facultyName].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="px-3 py-2">{r.isActive === 0 ? 'غیرفعال' : 'فعال'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(data.page > 1 || (data.hasMore && data.page < data.maxPage)) && (
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs">
              {data.page > 1 ? (
                <Link to={pageHref(data.page - 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50">
                  صفحهٔ قبل
                </Link>
              ) : <span />}
              <span className="text-xs text-slate-500">صفحهٔ {faNumber(data.page)}</span>
              {data.hasMore && data.page < data.maxPage ? (
                <Link to={pageHref(data.page + 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50">
                  صفحهٔ بعد
                </Link>
              ) : <span />}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function statusOptionsFor(entity: string) {
  return entity === 'student' ? STUDENT_STATUS_OPTIONS : ACTIVE_STATUS_OPTIONS;
}
