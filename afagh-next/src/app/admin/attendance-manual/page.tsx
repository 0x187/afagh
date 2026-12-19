import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { class_sessions, course_offerings, courses, physical_access_logs, professor_class_attendance, staff, users } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { currentTermFor, termsFor } from '@/lib/terms';
import { mergeBadgeText } from '@/lib/merged-class-core';
import { normalizeExamDate } from '@/lib/shamsi';
import { toGregorian } from '@/lib/calendar';
import ManualAttendanceClient, { type ManualRow } from './ManualAttendanceClient';

export const dynamic = 'force-dynamic';

const faNum = (v: unknown) =>
 v === null || v === undefined || v === '' ? '—' : String(v).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

/**
 * رابط مجزای «تأیید دستی حضور استاد» برای کارشناس آموزش.
 *
 * اثر انگشت خودکار است، ولی وقتی دستگاه ثبت نکرده باشد کارشناس باید بتواند
 * حضور همان جلسه را دستی تأیید کند. این صفحه فقط جلسه‌های یک نیمسال را نشان
 * می‌دهد (پیش‌فرض: نیمسال فعال) با وضعیت ثبت‌شده و دکمهٔ تأیید/لغو.
 */
export default async function ManualAttendancePage({
 searchParams,
}: {
 searchParams: Promise<{ term?: string }>;
}) {
 await requireRole(['ADMIN', 'EDU_EXPERT']);
 const uni = await getCurrentUniversity().catch(() => null);
 const sp = await searchParams;

 const terms = await termsFor(uni?.id ?? null).catch(() => []);
 const active = await currentTermFor(uni?.id ?? null).catch(() => null);
 const wanted = Number(sp?.term ?? 0);
 const term = terms.find(t => t.id === wanted) ?? active ?? terms[terms.length - 1] ?? null;

 const rows: ManualRow[] = term
 ? (await db
 .select({
 sessionId: class_sessions.id,
 sessionNo: class_sessions.sessionNo,
 sessionDate: class_sessions.sessionDate,
 startTime: class_sessions.startTime,
 endTime: class_sessions.endTime,
 isMakeUp: class_sessions.isMakeUpSession,
 isHoliday: class_sessions.isHoliday,
 isExtraSession: class_sessions.isExtraSession,
 sessionStatus: class_sessions.status,
 courseCode: courses.code,
 courseTitle: courses.title,
 staffId: course_offerings.professorId,
 sharedScheduleGroupKey: course_offerings.sharedScheduleGroupKey,
 professorName: sql<string>`${users.firstName} || ' ' || ${users.lastName}`,
 recordedMethod: professor_class_attendance.verificationMethod,
 recordedStatus: professor_class_attendance.status,
 recordedNote: professor_class_attendance.note,
 })
 .from(class_sessions)
 .innerJoin(course_offerings, eq(course_offerings.id, class_sessions.offeringId))
 .innerJoin(courses, eq(courses.id, course_offerings.courseId))
 .leftJoin(staff, eq(staff.id, course_offerings.professorId))
 .leftJoin(users, eq(users.id, staff.userId))
 .leftJoin(professor_class_attendance, and(
 eq(professor_class_attendance.sessionId, class_sessions.id),
 eq(professor_class_attendance.staffId, course_offerings.professorId),
 ))
 .where(and(
 eq(course_offerings.termId, term.id),
 uni ? eq(course_offerings.universityId, uni.id) : undefined,
 ))
 .orderBy(desc(class_sessions.sessionDate), asc(class_sessions.startTime))
 .limit(400))
 .map(r => ({
 sessionId: r.sessionId,
 sessionNo: Number(r.sessionNo ?? 0),
 sessionDate: String(r.sessionDate ?? ''),
 time: `${r.startTime ?? ''}–${r.endTime ?? ''}`,
 isMakeUp: Number(r.isMakeUp ?? 0) === 1,
 isHoliday: Number(r.isHoliday ?? 0) === 1,
 isExtraSession: Number(r.isExtraSession ?? 0) === 1,
 sessionStatus: String(r.sessionStatus ?? 'SCHEDULED'),
 courseCode: r.courseCode,
 courseTitle: r.courseTitle,
 staffId: r.staffId ?? null,
 professorName: r.professorName ?? '—',
 method: r.recordedMethod ?? null,
 status: r.recordedStatus ?? null,
 note: r.recordedNote ?? null,
 punches: 0,
 sharedScheduleGroupKey: r.sharedScheduleGroupKey ?? null,
 }))
 : [];

 /* ── شمارش پانچ دستگاه (دفعات ثبت حضور استاد) ──────────────────────────
 ⚠ باگ پیشین: مقایسهٔ SQL ی `pal."punchTime"::date = ${sessionDate}::date`
 `sessionDate` یک **برچسب شمسی** (`1405-10-27`) است که در تقویم میلادی سالِ
 ۱۴۰۵ را میسازد؛ پس این همبستگی **همیشه صفر** بود. اینجا تاریخِ شمسیِ هر
 جلسه به میلادیِ خالص تبدیل و پانچها در همان روز شمارش میشوند. (پانچهای
 کلاسی همیشه در ساعات اداریاند، پس روزِ میلادی مستقل از اینکه `punchTime`
 به UTC یا وقت تهران ذخیره شده باشد یکی است.) */
 const punchCount = await countPunches(rows);
 for (const r of rows) {
 const day = r.staffId != null ? jalaliDayKey(r.sessionDate) : null;
 r.punches = day ? punchCount.get(`${r.staffId}|${day}`) ?? 0 : 0;
 }

 /* ── کلاس‌های ادغامیِ دستی → یک ردیف ───────────────────────────────────
 اگر کارشناس چند عرضه را «ادغام» کرده باشد (یک استاد، یک اتاق، یک ساعت)،
 این‌جا فقط ردیفِ نماینده می‌ماند و بقیه در `memberSessionIds` نگه داشته
 می‌شوند؛ اکشن‌ها (`confirmProfessorAttendanceAction` /
 `markClassHeldAction`) خودشان روی همهٔ اعضا اعمال می‌شوند.

 ⚠ فقط ادغامِ **دستی** (`K:`) این‌جا یکی می‌شود. ادغامِ خودکارِ
 ساعت/استاد/اتاق نیاز به حلِ اتاق دارد که این صفحه (فهرستِ کلِ ترم) انجام
 نمی‌دهد؛ آن موارد در کارتابل کنترل‌کننده و صفحهٔ QR سردر یک‌ردیفی‌اند. */
 const mergedRows: ManualRow[] = [];
 const byKey = new Map<string, ManualRow[]>();
 for (const r of rows) {
 const k = String(r.sharedScheduleGroupKey ?? '').trim();
 if (!k || k.startsWith('SOLO-')) { mergedRows.push(r); continue; }
 const list = byKey.get(k) ?? [];
 list.push(r);
 byKey.set(k, list);
 }
 for (const list of byKey.values()) {
 const [primary, ...rest] = list;
 mergedRows.push({
 ...primary,
 merged: list.length > 1,
 memberCount: list.length,
 memberSessionIds: list.map(x => x.sessionId),
 memberTitles: mergeBadgeText(list.length),
 });
 }

 return (
 <ManualAttendanceClient
 terms={terms.map(t => ({ id: t.id, title: t.title, termCode: t.termCode, isCurrent: !!t.isCurrent, isActive: t.id === (active?.id ?? -1) }))}
 termId={term?.id ?? 0}
 termTitle={term?.title ?? '—'}
 rows={mergedRows}
 />
 );
}

/**
 * برچسب تاریخ شمسیِ جلسه (`1405-10-27` / `۱۴۰۵/۱۰/۲۷`) → کلید روزِ میلادی
 * `'YYYY-MM-DD'` برای تطبیق با `punchTime::date`. تبدیل خالص ریاضی است
 * (بدون `new Date` و بدون وابستگی به منطقهٔ زمانی).
 */
function jalaliDayKey(label: string): string | null {
 const j = normalizeExamDate(label);
 if (!j) return null;
 const [jy, jm, jd] = j.split('/').map(Number);
 const { gy, gm, gd } = toGregorian(jy, jm, jd);
 return `${String(gy).padStart(4, '0')}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

/**
 * شمارش پانچهای دستگاه برای (استاد، روز) — با یک کوئری تجمعی به‌جای
 * زیرکوئری per-row با مقایسهٔ نامعتبر شمسی/میلادی.
 *
 * ⚠ روزِ پانچ با `punchTime::date` گرفته میشود: پانچهای کلاسی همیشه ساعات
 * اداری‌اند، پس روزِ میلادی یکی است چه `punchTime` UTC ذخیره شده باشد چه وقتِ
 * تهران. (بازهٔ کوئری هم به روزهای میلادیِ همان جلسات محدود است.)
 */
async function countPunches(rows: { staffId: number | null; sessionDate: string }[]): Promise<Map<string, number>> {
 const out = new Map<string, number>();
 const staffIds = [...new Set(rows.map(r => r.staffId).filter((v): v is number => v != null))];
 if (staffIds.length === 0) return out;

 const needed = new Set<string>();
 const days: string[] = [];
 for (const r of rows) {
   if (r.staffId == null) continue;
   const k = jalaliDayKey(r.sessionDate);
   if (!k) continue;
   needed.add(`${r.staffId}|${k}`);
   days.push(k);
 }
 if (needed.size === 0) return out;
 const minDay = days.reduce((a, b) => (a < b ? a : b));
 const maxDay = days.reduce((a, b) => (a > b ? a : b));

 const res = await db
   .select({
     staffId: physical_access_logs.staffId,
     day: sql<string>`to_char(${physical_access_logs.punchTime}::date, 'YYYY-MM-DD')`,
     n: sql<number>`count(*)::int`,
   })
   .from(physical_access_logs)
   .where(and(
     inArray(physical_access_logs.staffId, staffIds),
     sql`${physical_access_logs.punchTime}::date >= ${minDay}::date`,
     sql`${physical_access_logs.punchTime}::date <= ${maxDay}::date`,
   ))
   .groupBy(physical_access_logs.staffId, sql`${physical_access_logs.punchTime}::date`);

 for (const r of res) {
   const k = `${r.staffId}|${r.day}`;
   if (needed.has(k)) out.set(k, Number(r.n ?? 0));
 }
 return out;
}
