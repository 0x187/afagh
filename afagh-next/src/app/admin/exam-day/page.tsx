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
 *
 * دو بخش:
 *  ① امتحانهای **آنلاین** همان روز (`online_exam_defs`) با وضعیت بارگذاری سؤال،
 *     تفکیک حاضر/غایب و عملیات حذفِ غایبین با مصوبهٔ شورا.
 *  ② امتحانهای **حضوری/پایان‌ترم** همان روز (`schedules` با `scheduleType='EXAM'`)
 *     با ساعت شروع/پایان، سالن و ثبتنامی. مرجعیت تقویم امتحان همین ردیفهاست
 *     (مستند در `src/lib/exam-planning.ts`)؛ `exam_sessions` فقط بلوک فیزیکیِ مشتق است.
 *
 * ⚠ قرارداد تاریخ: `schedules.examDate` برچسبِ **شمسی** را در ستون `date` نگه
 * میدارد (`1405-10-27`)؛ پس باید با همان برچسب شمسیِ روزِ انتخابی مقایسه شود،
 * نه با تاریخ میلادیِ `dayStart`.
 *
 * فیلترها از طریق رشتهٔ جستجو (URL) میآیند تا لینک قابل اشتراک و دکمهٔ
 * «بازگشت مرورگر» درست کار کند — بدون هیچ state سمت کلاینت.
 */
type BoardRow = {
  id: number; title: string; status: string; startAt: string | null; endAt: string | null;
  course: string; code: string | null; groupNumber: number; professors: string;
  questions: number; enrolled: number; present: number;
};

/** ردیفِ امتحان حضوری/پایان‌ترم — از `schedules` با scheduleType='EXAM' */
type HallRow = {
  id: number; startTime: string; endTime: string;
  course: string; code: string | null; groupNumber: number;
  professors: string; room: string | null; enrolled: number;
};

type Filters = {
  q: string;      // جستجو در درس/کد/استاد/گروه/سالن
  slot: string;   // ساعت شروع (خالی = همه)
  only: 'ALL' | 'HALL' | 'ONLINE';  // نوع امتحان
  load: 'ALL' | 'LOADED' | 'EMPTY'; // وضعیت بارگذاری سؤال (فقط آنلاین)
};

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** «۱۴۰۵/۱۰/۲۷» یا «1405-10-27» → «1405-10-27» — کلیدِ مقایسه با `schedules.examDate` */
function jalaliKey(dateText: string): string | null {
  const s = dateText
    .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)))
    .trim();
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  // بازهٔ شمسیِ معقول — ورودی خارج از بازه null میدهد تا کوئری هرگز با
  // تاریخِ نامعتبر اجرا نشود (پیش از این `::date` خطای پایگاهداده میداد).
  if (y < 1300 || y > 1500 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

/** «۱۴۰۵/۱۰/۲۷» → «۱۴۰۵/۱۰/۲۷» (نمایش یکدست در سرتاسر صفحه) */
function toFa(s: string): string {
  return s.replace(/\d/g, d => FA_DIGITS[Number(d)] ?? d);
}

function normalizeFilters(sp: Record<string, string | string[] | undefined>): Filters {
  const raw = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? '';
  };
  const only = raw('only').toUpperCase();
  const load = raw('load').toUpperCase();
  return {
    q: raw('q').trim(),
    slot: raw('slot').trim(),
    only: only === 'HALL' || only === 'ONLINE' ? only : 'ALL',
    load: load === 'LOADED' || load === 'EMPTY' ? load : 'ALL',
  };
}

/** متن جستجو باید در یکی از این فیلدها بیاید (جستجوی چندفیلدیِ ساده) */
function matchesQuery(row: { course: string; code: string | null; professors: string; groupNumber: number; room?: string | null }, q: string): boolean {
  if (!q) return true;
  const hay = [
    row.course, row.code ?? '', row.professors, String(row.groupNumber), row.room ?? '',
  ].join(' ').toLowerCase();
  return hay.includes(q.toLowerCase());
}

export default async function ExamDayPage({ searchParams }: {
  searchParams: Promise<{ date?: string; error?: string; msg?: string; q?: string; slot?: string; only?: string; load?: string }>;
}) {
  const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const sp = await searchParams;
  const isAdmin = user.roles.includes('ADMIN');
  const f = normalizeFilters(sp);

  // روز پیشفرض = امروز به وقت تهران (دیتابیس UTC ذخیره میکند؛ -۳:۳۰)
  const dateText = (sp.date ?? '').trim() || toJalaliToday();
  const dayStart = parseJalaliDateTime(`${dateText} 00:00`);
  const dayEnd = dayStart ? new Date(dayStart.getTime() + 24 * 3600_000) : null;
  const dayKey = jalaliKey(dateText);

  // ── ① آنلاین: بازهٔ زمانی میلادی (startAt یک timestamp واقعی است) ──
  const onlineAll = dayStart && dayEnd ? await dbQueryBoard(dayStart, dayEnd) : [];
  // ── ② حضوری: برچسب شمسیِ روز، نه تاریخ میلادی ──
  const hallAll = dayKey ? await dbQueryHall(dayKey) : [];

  // گزینههای ساعت از **کل** ردیفها ساخته میشود تا با فعال شدنِ جستجو
  // فهرست ساعتها جمع نشود و کاربر بتواند فیلتر را بردارد.
  const hallSlots = uniq(hallAll.map(r => r.startTime.slice(0, 5)));
  const onlineSlots = uniq(onlineAll.map(r => (r.startAt ? formatJalaliInput(new Date(r.startAt)).split(' ')[1] : '').slice(0, 5)));

  const hallRows = hallAll.filter(r =>
    (f.only !== 'ONLINE') &&
    (!f.slot || r.startTime.slice(0, 5) === f.slot) &&
    matchesQuery(r, f.q));

  const onlineRows = onlineAll.filter(r => {
    if (f.only === 'HALL') return false;
    const hh = r.startAt ? formatJalaliInput(new Date(r.startAt)).split(' ')[1] ?? '' : '';
    if (f.slot && hh.slice(0, 5) !== f.slot) return false;
    if (f.load === 'LOADED' && !(r.questions > 0)) return false;
    if (f.load === 'EMPTY' && r.questions > 0) return false;
    return matchesQuery(r, f.q);
  });

  const hasFilter = !!(f.q || f.slot || f.only !== 'ALL' || f.load !== 'ALL');
  const anyData = onlineAll.length > 0 || hallAll.length > 0;

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">تابلوی روز امتحان</h1>
          <p className="text-xs text-slate-500">
            امتحانهای حضوری/پایان‌ترم و آنلاینِ روزِ انتخابی، با ساعت، درس، استاد و سالن؛
            حاضر/غایب هر آزمون آنلاین از پایشِ همان آزمون.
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

      {/* ── فیلترها ── */}
      <form method="get" className="rounded-2xl border border-slate-200 bg-white p-3">
        <input type="hidden" name="date" value={dateText} />
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-2xs font-bold text-slate-600">
            جستجو (درس · کد · استاد · گروه · سالن)
            <input name="q" defaultValue={f.q} placeholder="مثلاً ریاضی یا 99009"
              className="mt-1 w-56 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>

          <label className="block text-2xs font-bold text-slate-600">
            ساعت
            <select name="slot" defaultValue={f.slot}
              className="mt-1 w-32 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="">همه</option>
              {hallSlots.map(s => <option key={`h-${s}`} value={s}>{toFa(s)} حضوری</option>)}
              {onlineSlots.map(s => <option key={`o-${s}`} value={s}>{toFa(s)} آنلاین</option>)}
            </select>
          </label>

          <label className="block text-2xs font-bold text-slate-600">
            نوع امتحان
            <select name="only" defaultValue={f.only}
              className="mt-1 w-36 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="ALL">همه</option>
              <option value="HALL">حضوری / پایان‌ترم</option>
              <option value="ONLINE">آنلاین</option>
            </select>
          </label>

          <label className="block text-2xs font-bold text-slate-600">
            بارگذاری سؤال
            <select name="load" defaultValue={f.load}
              className="mt-1 w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="ALL">همه</option>
              <option value="LOADED">دارای سؤال</option>
              <option value="EMPTY">بدون سؤال</option>
            </select>
          </label>

          <button type="submit"
            className="mb-0.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white">
            اعمال فیلتر
          </button>
          {hasFilter && (
            <Link prefetch={false} href={`/admin/exam-day?date=${encodeURIComponent(dateText)}`}
              className="mb-0.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-600">
              حذف فیلترها
            </Link>
          )}
          <span className="mb-1 text-2xs text-slate-500">
            نمایش {toFa(String(hallRows.length + onlineRows.length))} از {toFa(String(hallAll.length + onlineAll.length))} ردیف
          </span>
        </div>
      </form>

      {sp.error && <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">{sp.error}</div>}
      {sp.msg && <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{sp.msg}</div>}
      {!dayStart && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          تاریخ نامعتبر است؛ نمونهٔ درست: 1405/10/20
        </div>
      )}

      {/* ── ① امتحانات حضوری / پایان‌ترم ── */}
      {f.only !== 'ONLINE' && (
        <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
            <h2 className="text-sm font-black text-slate-800">
              امتحانات حضوری / پایان‌ترم — {toFa(dateText)}
            </h2>
            <span className="text-2xs text-slate-500">{toFa(String(hallRows.length))} جلسه</span>
          </div>
          <table className="w-full min-w-[760px] text-right text-xs">
            <caption className="sr-only">امتحانات حضوری پایان‌ترم</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2.5">ساعت</th>
                <th scope="col" className="p-2.5">درس (کد · عنوان · گروه)</th>
                <th scope="col" className="p-2.5">استاد(ها)</th>
                <th scope="col" className="p-2.5">سالن</th>
                <th scope="col" className="p-2.5">ثبتنامی</th>
              </tr>
            </thead>
            <tbody>
              {hallRows.map(r => (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <th scope="row" className="p-2.5 whitespace-nowrap text-2xs font-bold text-slate-700 text-right">
                    {toFa(r.startTime.slice(0, 5))}
                    {' تا '}
                    {toFa(r.endTime.slice(0, 5))}
                  </th>
                  <td className="p-2.5">
                    <div className="font-bold text-slate-800">{r.course}</div>
                    <div className="text-2xs text-slate-500">
                      {r.code ? `کد ${r.code} · ` : ''}گروه {toFa(String(r.groupNumber))}
                    </div>
                  </td>
                  <td className="p-2.5 text-2xs text-slate-600">{r.professors}</td>
                  <td className="p-2.5 text-2xs text-slate-600">{r.room ?? '—'}</td>
                  <td className="p-2.5 font-bold text-slate-700">{toFa(String(r.enrolled))}</td>
                </tr>
              ))}
              {hallRows.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-slate-400">
                  {anyData && hasFilter
                    ? 'موردی با این فیلترها پیدا نشد.'
                    : 'امتحان حضوری برای این روز ثبت نشده است.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* ── ② امتحانات آنلاین ── */}
      {f.only !== 'HALL' && (
        <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
            <h2 className="text-sm font-black text-slate-800">
              امتحانات آنلاین — {toFa(dateText)}
            </h2>
            <span className="text-2xs text-slate-500">{toFa(String(onlineRows.length))} آزمون</span>
          </div>
          <table className="w-full min-w-[900px] text-right text-xs">
            <caption className="sr-only">امتحانات آنلاین</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2.5">ساعت</th>
                <th scope="col" className="p-2.5">درس (کد · عنوان · گروه)</th>
                <th scope="col" className="p-2.5">استاد(ها)</th>
                <th scope="col" className="p-2.5">بارگذاری سؤال</th>
                <th scope="col" className="p-2.5">ثبتنامی</th>
                <th scope="col" className="p-2.5">حاضر / غایب</th>
                <th scope="col" className="p-2.5">وضعیت</th>
                <th scope="col" className="p-2.5 text-center">عملیات</th>
              </tr>
            </thead>
            <tbody>
              {onlineRows.map(r => {
                const absent = Math.max(0, r.enrolled - r.present);
                const ended = r.endAt != null && new Date(r.endAt).getTime() < Date.now();
                return (
                  <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <th scope="row" className="p-2.5 whitespace-nowrap text-2xs text-slate-700 text-right font-normal">
                      {r.startAt ? toFa(formatJalaliInput(new Date(r.startAt)).split(' ')[1] ?? '') : '—'}
                      {' تا '}
                      {r.endAt ? toFa(formatJalaliInput(new Date(r.endAt)).split(' ')[1] ?? '') : '—'}
                    </th>
                    <td className="p-2.5">
                      <div className="font-bold text-slate-800">{r.course}</div>
                      <div className="text-2xs text-slate-500">
                        {r.code ? `کد ${r.code} · ` : ''}گروه {toFa(String(r.groupNumber))} · {r.title}
                      </div>
                    </td>
                    <td className="p-2.5 text-2xs text-slate-600">{r.professors}</td>
                    <td className="p-2.5">
                      {r.questions > 0
                        ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-2xs font-bold text-emerald-800">✓ {toFa(String(r.questions))} سؤال</span>
                        : <span className="rounded bg-rose-100 px-1.5 py-0.5 text-2xs font-bold text-rose-800">✗ بدون سؤال</span>}
                    </td>
                    <td className="p-2.5 font-bold text-slate-700">{toFa(String(r.enrolled))}</td>
                    <td className="p-2.5">
                      <span className="font-bold text-emerald-800">{toFa(String(r.present))}</span>
                      {' / '}
                      <span className="font-bold text-rose-700">{toFa(String(absent))}</span>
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
                              حذف {toFa(String(absent))} غایب
                            </button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {onlineRows.length === 0 && (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">
                  {anyData && hasFilter
                    ? 'موردی با این فیلترها پیدا نشد.'
                    : 'امتحان آنلاین برای این روز تعریف نشده است.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {!anyData && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          در این روز امتحانی (حضوری یا آنلاین) تعریف نشده است.
        </div>
      )}

      <p className="text-2xs text-slate-500">
        راهنما: «غایب» یعنی ثبتنامیِ ارائه که هیچ تلاشی در آزمون نساخته است. حذفِ غایبین فقط پس از پایان آزمون،
        فقط برای ADMIN و همیشه همراه ثبت مصوبهٔ شورای آموزشی در ممیزی انجام میشود (حذفِ نرمِ قابل بازگشت، وضعیت DROPPED).
        ساعت امتحانات حضوری از تقویم مصوب (`schedules`) خوانده میشود.
      </p>
    </div>
  );
}

function uniq(a: string[]): string[] {
  return [...new Set(a.filter(Boolean))].sort();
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

/** ② امتحانات حضوری/پایان‌ترمِ یک روز — برچسب شمسیِ `schedules.examDate` */
async function dbQueryHall(dayKey: string): Promise<HallRow[]> {
  const res = await db.execute(sql`
    select s.id,
           to_char(s."startTime", 'HH24:MI') as "startTime",
           to_char(s."endTime",   'HH24:MI') as "endTime",
           c.title as course, c.code as code, o."groupNumber",
           coalesce((
             select string_agg(distinct trim(u."firstName" || ' ' || u."lastName"), '، ')
             from "offering_professors" op
             join "staff" st on st.id = op."staffId"
             join "users" u on u.id = st."userId"
             where op."offeringId" = o.id
           ), '—') as professors,
           cl.name as room,
           coalesce(o."enrolledCount", 0)::int as enrolled
    from "schedules" s
    join "course_offerings" o on o.id = s."offeringId"
    join "courses" c on c.id = o."courseId"
    left join "classrooms" cl on cl.id = s."roomId"
    where s."scheduleType" = 'EXAM'
      and s."examDate" = ${dayKey}::date
    order by s."startTime", c.title, o."groupNumber"
    limit 300
  `);
  return (res.rows as unknown as HallRow[]).map(r => ({
    ...r,
    id: Number(r.id),
    groupNumber: Number(r.groupNumber),
    enrolled: Number(r.enrolled),
    startTime: String(r.startTime),
    endTime: String(r.endTime),
  }));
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
