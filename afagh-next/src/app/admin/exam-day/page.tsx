import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { requireRole } from '@/lib/auth';
import { parseJalaliDateTime, formatJalaliInput } from '@/lib/online-exam-builder';
import { STATUS_LABELS } from '@/lib/online-exam-labels';
import { removeAbsenteesAction } from './actions';

export const dynamic = 'force-dynamic';

/**
 * تابلوی روز امتحان (ادمین/آموزش):
 * امتحانهای یک روزِ مشخص با ساعت شروع/پایان، درس و استاد(ها)، وضعیتِ
 * «بارگذاری سؤال» (سؤال > ۰)، تعداد ثبتنامی و تفکیک حاضر/غایب.
 * پس از پایان آزمون، ADMIN میتواند غایبین را با ذکر مصوبهٔ شورای آموزشی
 * حذف (DROPPED) کند — حذفِ نرمِ ممیزیپذیر، نه DELETE ردیف.
 */
type BoardRow = {
  id: number; title: string; status: string; startAt: string | null; endAt: string | null;
  course: string; code: string | null; groupNumber: number; professors: string;
  questions: number; enrolled: number; present: number;
};

export default async function ExamDayPage({ searchParams }: {
  searchParams: Promise<{ date?: string; error?: string; msg?: string }>;
}) {
  const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const sp = await searchParams;
  const isAdmin = user.roles.includes('ADMIN');

  // روز پیشفرض = امروز به وقت تهران (دیتابیس UTC ذخیره میکند؛ -۳:۳۰)
  const dateText = (sp.date ?? '').trim() || toJalaliToday();
  const dayStart = parseJalaliDateTime(`${dateText} 00:00`);
  const dayEnd = dayStart ? new Date(dayStart.getTime() + 24 * 3600_000) : null;

  const rows = dayStart && dayEnd ? await dbQueryBoard(dayStart, dayEnd) : [];

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">تابلوی روز امتحان</h1>
          <p className="text-xs text-slate-500">
            امتحانهای روزِ انتخابی با ساعت، درس، استاد و وضعیت بارگذاری سؤال؛ حاضر/غایب هر درس از پایشِ همان آزمون.
          </p>
        </div>
        <form className="flex items-end gap-2">
          <label className="block text-2xs font-bold text-slate-600">
            تاریخ (شمسی)
            <input name="date" defaultValue={dateText} placeholder="1405/10/20" dir="ltr"
              className="mt-1 w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-left" />
          </label>
          <button type="submit" className="mb-0.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white">نمایش</button>
        </form>
      </div>

      {sp.error && <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{sp.error}</div>}
      {sp.msg && <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{sp.msg}</div>}
      {!dayStart && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          تاریخ نامعتبر است؛ نمونهٔ درست: 1405/10/20
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[900px] text-right text-xs">
          <thead>
            <tr className="bg-slate-100 text-slate-600">
              <th className="p-2.5">ساعت</th>
              <th className="p-2.5">درس (کد · عنوان · گروه)</th>
              <th className="p-2.5">استاد(ها)</th>
              <th className="p-2.5">بارگذاری سؤال</th>
              <th className="p-2.5">ثبتنامی</th>
              <th className="p-2.5">حاضر / غایب</th>
              <th className="p-2.5">وضعیت</th>
              <th className="p-2.5 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const absent = Math.max(0, r.enrolled - r.present);
              const ended = r.endAt != null && new Date(r.endAt).getTime() < Date.now();
              return (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="p-2.5 text-2xs text-slate-700">
                    {r.startAt ? formatJalaliInput(new Date(r.startAt)).split(' ')[1] : '—'}
                    {' تا '}
                    {r.endAt ? formatJalaliInput(new Date(r.endAt)).split(' ')[1] : '—'}
                  </td>
                  <td className="p-2.5">
                    <div className="font-bold text-slate-800">{r.course}</div>
                    <div className="text-2xs text-slate-500">{r.code ? `کد ${r.code} · ` : ''}گروه {r.groupNumber} · {r.title}</div>
                  </td>
                  <td className="p-2.5 text-2xs text-slate-600">{r.professors}</td>
                  <td className="p-2.5">
                    {r.questions > 0
                      ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-2xs font-bold text-emerald-800">✓ {r.questions} سؤال</span>
                      : <span className="rounded bg-rose-100 px-1.5 py-0.5 text-2xs font-bold text-rose-800">✗ بدون سؤال</span>}
                  </td>
                  <td className="p-2.5 font-bold text-slate-700">{r.enrolled}</td>
                  <td className="p-2.5">
                    <span className="font-bold text-emerald-800">{r.present}</span>
                    {' / '}
                    <span className="font-bold text-rose-700">{absent}</span>
                  </td>
                  <td className="p-2.5">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-2xs font-bold text-slate-700">{STATUS_LABELS[r.status] ?? r.status}</span>
                  </td>
                  <td className="p-2.5 text-center">
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      <Link prefetch={false} href={`/admin/online-exams/${r.id}/monitor`}
                        className="rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-2xs font-bold text-indigo-800">
                        پایش / غایبین
                      </Link>
                      {isAdmin && ended && absent > 0 && (
                        <form action={removeAbsenteesAction} className="flex items-center gap-1">
                          <input type="hidden" name="examId" value={r.id} />
                          <input name="resolution" placeholder="شماره مصوبهٔ شورا" required
                            className="w-32 rounded border border-slate-300 px-1.5 py-1 text-2xs" />
                          <button type="submit"
                            className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-2xs font-bold text-rose-800">
                            حذف {absent} غایب
                          </button>
                        </form>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={8} className="p-8 text-center text-slate-400">
                در این روز امتحانی تعریف نشده است. (امتحانهای همان روزِ شروع نمایش داده میشوند.)
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-2xs text-slate-500">
        راهنما: «غایب» یعنی ثبتنامیِ ارائه که هیچ تلاشی در آزمون نساخته است. حذفِ غایبین فقط پس از پایان آزمون،
        فقط برای ADMIN و همیشه همراه ثبت مصوبهٔ شورای آموزشی در ممیزی انجام میشود (حذفِ نرمِ قابل بازگشت، وضعیت DROPPED).
      </p>
    </div>
  );
}

/** تاریخِ امروز به شمسی — با همان تبدیلِ رسمی سامانه. */
function toJalaliToday(): string {
  const d = new Date(Date.now() + 3.5 * 3600_000); // تهران
  // formatJalaliInput تاریخ را از Date شمسی میسازد؛ بخش زمان را میگیریم
  const s = formatJalaliInput(new Date(Date.UTC(
    d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0,
  )));
  return s.split(' ')[0] ?? s;
}

async function dbQueryBoard(from: Date, to: Date): Promise<BoardRow[]> {
  const res = await db.execute(sql`
    select e.id, e.title, e.status, e."startAt", e."endAt",
           c.title as course, c.code as code, o."groupNumber",
           coalesce((
             select string_agg(distinct trim(u2."firstName" || ' ' || u2."lastName"), '، ')
             from (
               select o2."professorId" as sid
               from "online_exam_offerings" eo
               join "course_offerings" o2 on o2.id = eo."offeringId"
               where eo."examId" = e.id
               union
               select op."staffId"
               from "online_exam_offerings" eo
               join "offering_professors" op on op."offeringId" = eo."offeringId"
               where eo."examId" = e.id
             ) pr
             join "staff" st2 on st2.id = pr.sid
             join "users" u2 on u2.id = st2."userId"
             where pr.sid is not null
           ), '—') as professors,
           (select count(*) from "online_exam_questions" q where q."examId" = e.id)::int as questions,
           (select count(distinct en."studentId")::int
              from "enrollments" en
              join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
              where eo."examId" = e.id) as enrolled,
           (select count(distinct a."studentId") from "online_exam_attempts" a
             where a."examId" = e.id)::int as present
    from "online_exam_defs" e
    join "course_offerings" o on o.id = e."offeringId"
    join "courses" c on c.id = o."courseId"
    where e."startAt" >= ${from} and e."startAt" < ${to}
    order by e."startAt", c.title
    limit 200
  `);
  return (res.rows as unknown as BoardRow[]).map(r => ({
    ...r,
    id: Number(r.id),
    groupNumber: Number(r.groupNumber),
    questions: Number(r.questions),
    enrolled: Number(r.enrolled),
    present: Number(r.present),
  }));
}
