import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { ALLOWED, isPrivileged } from '@/lib/online-exam-access';
import { groupConsecutiveByCourse, isMergedOfferingKey } from '@/lib/online-exam-copy-core';
import { formatJalaliDateTime } from '@/lib/calendar';
import { EXAM_TYPE_LABELS, STATUS_LABELS } from '@/lib/online-exam-labels';
import { createExamFormAction, listOfferingsForExam } from './actions';

export const dynamic = 'force-dynamic';

type ExamRow = {
  id: number;
  title: string;
  examType: string;
  status: string;
  startAt: string | null;
  endAt: string | null;
  course: string;
  code: string | null;
  groupNumber: number;
  term: string;
  questions: number;
  enrolled: number;
  linkedCount: number;
  mergeKey: string | null;
};

const statusClass = (s: string) =>
  s === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
    : s === 'PENDING_APPROVAL' ? 'bg-sky-100 text-sky-800'
      : s === 'RUNNING' ? 'bg-indigo-100 text-indigo-800'
        : s === 'CLOSED' ? 'bg-slate-200 text-slate-700'
          : 'bg-amber-100 text-amber-800';

/** ارقام فارسی برای نمایش عددی در کارت‌های موبایل و جدول (همان الگوی بقیهٔ صفحات). */
const faNum = (n: number | string | null | undefined): string =>
  n === null || n === undefined ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

export default async function OnlineExamsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await requireRole(ALLOWED);
  const sp = await searchParams;
  const privileged = isPrivileged(user);
  const staff = privileged ? null : await getStaffByUser(user.id);
  const uni = await getCurrentUniversity().catch(() => null);

  const offeringsRes = await listOfferingsForExam();
  const offerings = offeringsRes.ok ? offeringsRes.offerings : [];
  const offeringGroups = groupConsecutiveByCourse(offerings);

  /* فاز ۶: اگر پروندهٔ استاد پیدا نشود، قبلاً فیلترِ مالکیت حذف می‌شد و استاد
     همهٔ درس‌ها را می‌دید. حالا زودتر با پیام برمی‌گردیم — هیچ فهرستِ
     بی‌فیلتری دیده نمی‌شود. */
  if (!privileged && !staff) {
    return (
      <div className="space-y-4" dir="rtl">
        <h1 className="text-xl font-black text-slate-900">آزمون‌های آنلاین</h1>
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          پروندهٔ استاد پیدا نشد؛ فهرست آزمون‌ها و درس‌ها تا رفع مشکل نمایش داده نمی‌شود. لطفاً با کارشناس آموزش تماس بگیرید.
        </div>
      </div>
    );
  }

  const res = await db.execute(sql`
    select e.id, e.title, e."examType", e.status, e."startAt", e."endAt",
           c.title as course, c.code as code, o."groupNumber", t.title as term,
           o."sharedScheduleGroupKey" as "mergeKey",
           (select count(distinct en."studentId")::int
              from "enrollments" en
              join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
              where eo."examId" = e.id) as enrolled,
           (select count(*)::int from "online_exam_offerings" eo where eo."examId" = e.id) as "linkedCount",
           (select count(*) from "online_exam_questions" q where q."examId" = e.id)::int as questions
    from "online_exam_defs" e
    join "course_offerings" o on o.id = e."offeringId"
    join "courses" c on c.id = o."courseId"
    join "academic_terms" t on t.id = e."termId"
    where ${isRealUniversityId(uni?.id)
      ? sql`(coalesce(e."universityId", o."universityId") = ${uni.id}
             or coalesce(e."universityId", o."universityId") is null)`
      : sql`1 = 0`}
      ${staff ? sql`and exists (
        select 1 from "online_exam_offerings" eo
        join "course_offerings" o2 on o2.id = eo."offeringId"
        where eo."examId" = e.id
          and (o2."professorId" = ${staff.id} or exists (
            select 1 from "offering_professors" op where op."offeringId" = o2.id and op."staffId" = ${staff.id}
          ))
      )` : sql``}
    order by c.title, o."groupNumber", e.id desc
    limit 200
  `);
  const exams = (res.rows as unknown as ExamRow[]).map(r => ({
    ...r,
    id: Number(r.id),
    questions: Number(r.questions),
    enrolled: Number(r.enrolled),
    linkedCount: Number(r.linkedCount),
    groupNumber: Number(r.groupNumber),
  }));

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">آزمون‌های آنلاین</h1>
          <p className="text-xs text-slate-500">ساخت آزمون، انتخاب سؤال از بانک، انتخاب تصادفی سؤال و انتشار با تصویر لحظه‌ای</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link prefetch={false} href="/admin/online-exams/reports" className="inline-flex min-h-[44px] items-center rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-800 hover:bg-sky-100">
            گزارش پایش (فقط خواندنی)
          </Link>
          <Link prefetch={false} href="/admin/question-bank" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
            بانک سؤال
          </Link>
        </div>
      </div>

      {sp.error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{sp.error}</div>
      )}
      {!offeringsRes.ok && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          فهرست ارائه‌ها بارگذاری نشد: {offeringsRes.error}
        </div>
      )}

      <form action={createExamFormAction} className="grid grid-cols-1 items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-4">
        <label className="block text-2xs font-bold text-slate-600 md:col-span-2">
          ارائهٔ درس (ترم جاری)
          <select name="offeringId" required className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
            <option value="">انتخاب درس…</option>
            {/* گروه‌بندی بر اساس درس — گروه‌های یک درس و درس‌های ادغامی یکجا */}
            {offeringGroups.map(g => (
              <optgroup key={g.courseTitle} label={g.courseTitle}>
                {g.offerings.map(o => (
                  <option key={o.id} value={o.id}>
                    {isMergedOfferingKey(o.mergeKey) ? '🔗 ' : ''}گروه {o.groupNumber} ({o.term})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block text-2xs font-bold text-slate-600">
          عنوان آزمون
          <input name="title" required minLength={3} maxLength={200}
            placeholder="مثلاً پایان‌ترم پایگاه داده"
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
        </label>
        <div className="flex gap-2">
          <label className="block flex-1 text-2xs font-bold text-slate-600">
            نوع
            <select name="examType" className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              {Object.entries(EXAM_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <button type="submit" className="mb-0.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800">
            + ساخت
          </button>
        </div>
      </form>

      {/* جدول ۷ ستونی: فقط دسکتاپ/چاپ (`mc-desktop`)؛ در موبایل کارت‌های
          زیر جایگزین می‌شوند تا اسکرول افقی لازم نباشد (هماهنگ‌سازی موبایل). */}
      <div className="mc-desktop overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-right text-xs">
          <caption className="sr-only">آزمون‌های آنلاین</caption>
          <thead>
            <tr className="bg-slate-100 text-slate-600">
              <th scope="col" className="p-2.5">عنوان</th>
              <th scope="col" className="p-2.5">درس</th>
              <th scope="col" className="p-2.5">نوع</th>
              <th scope="col" className="p-2.5">وضعیت</th>
              <th scope="col" className="p-2.5">زمان شروع</th>
              <th scope="col" className="p-2.5">سؤال</th>
              <th scope="col" className="p-2.5 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {exams.map(e => (
              <tr key={e.id} className="border-b border-slate-100 hover:bg-slate-50">
                <th scope="row" className="p-2.5 font-bold text-slate-800">{e.title}</th>
                <td className="p-2.5 text-2xs text-slate-600">
                  {e.course} · گروه {e.groupNumber}
                  {e.code ? <span className="mr-1 text-slate-400">({e.code})</span> : null}
                  {e.linkedCount > 1 ? (
                    <span title="آزمون مشترک — چند گروه" className="mr-1 font-bold text-indigo-700"><span aria-hidden="true">🔗</span> مشترک ({e.linkedCount} گروه)</span>
                  ) : isMergedOfferingKey(e.mergeKey) ? (
                    <span title="درس ادغامی" className="mr-1"><span aria-hidden="true">🔗</span></span>
                  ) : null}
                  <div className="text-slate-400">ثبتنامی: {e.enrolled}</div>
                </td>
                <td className="p-2.5 text-2xs text-slate-600">{EXAM_TYPE_LABELS[e.examType] ?? e.examType}</td>
                <td className="p-2.5">
                  <span className={`rounded px-1.5 py-0.5 text-2xs font-bold ${statusClass(e.status)}`}>
                    {STATUS_LABELS[e.status] ?? e.status}
                  </span>
                </td>
                <td className="p-2.5 text-2xs text-slate-600">{e.startAt ? formatJalaliDateTime(e.startAt) : '—'}</td>
                <td className="p-2.5 font-bold text-slate-700">{e.questions}</td>
                <td className="p-2.5 text-center">
                  <Link prefetch={false} href={`/admin/online-exams/${e.id}`} className="inline-flex min-h-[36px] items-center px-1.5 font-bold text-sky-700 hover:underline">
                    سازنده / پایش
                  </Link>
                </td>
              </tr>
            ))}
            {exams.length === 0 && (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">هنوز آزمونی ساخته نشده است.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* نمای موبایل: کارت‌های جایگزین جدول ۷ ستونی — فقط تا عرض ۷۶۸px */}
      <div className="mc-list" dir="rtl">
        {exams.map(e => (
          <article key={e.id} className="mc-card">
            <div className="mc-card__head">
              <div className="mc-card__head-main">
                <p className="mc-card__title">{e.title}</p>
                <p className="mc-card__subtitle">
                  {e.course} · گروه {faNum(e.groupNumber)}{e.code ? ` (${e.code})` : ''}
                  {e.enrolled != null ? ` · ثبتنامی: ${faNum(e.enrolled)}` : ''}
                </p>
              </div>
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-bold ${statusClass(e.status)}`}>
                {STATUS_LABELS[e.status] ?? e.status}
              </span>
            </div>
            <div className="mc-card__body">
              <div className="mc-field">
                <span className="mc-field__label">نوع</span>
                <span className="mc-field__value">{EXAM_TYPE_LABELS[e.examType] ?? e.examType}</span>
              </div>
              <div className="mc-field">
                <span className="mc-field__label">زمان شروع</span>
                <span className="mc-field__value">{e.startAt ? formatJalaliDateTime(e.startAt) : '—'}</span>
              </div>
              <div className="mc-field">
                <span className="mc-field__label">تعداد سؤال</span>
                <span className="mc-field__value font-bold">{faNum(e.questions)}</span>
              </div>
              {e.linkedCount > 1 ? (
                <div className="mc-field">
                  <span className="mc-field__label">آزمون مشترک</span>
                  <span className="mc-field__value font-bold text-indigo-700"><span aria-hidden="true">🔗</span> {faNum(e.linkedCount)} گروه</span>
                </div>
              ) : null}
            </div>
            <div className="mc-card__foot">
              <Link prefetch={false} href={`/admin/online-exams/${e.id}`}
                className="min-h-[44px] inline-flex items-center justify-center rounded-lg bg-sky-700 px-3 font-bold text-white hover:bg-sky-800">
                سازنده / پایش
              </Link>
            </div>
          </article>
        ))}
        {exams.length === 0 && <div className="mc-empty">هنوز آزمونی ساخته نشده است.</div>}
      </div>
    </div>
  );
}
