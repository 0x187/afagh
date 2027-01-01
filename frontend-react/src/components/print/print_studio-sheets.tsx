// ═══ Official grade minutes + professor attendance matrix (cluster 8) ═══
//
// Ports of professor/grades/components/CertificateTab.tsx (صورت‌جلسهٔ رسمی
// نمرات) and professor/attendance/AttendanceMatrixSheet.tsx (ماتریس حضور
// استاد) onto the existing professor-api payloads. Both render inside
// .print-area / .transcript-print-area so the print studio clones them
// as-is; only the offering's own students are shown (data the professor
// already received from their scoped API — nothing extra is fetched).
// Note: Next's "archive certificate" was local reducer state only
// (ARCHIVE_CERTIFICATE, no server call) — replicated at exactly that level.
import { useState } from 'react';

import { faDigits } from '@/lib/fa';
import type {
  AttendanceOffering, AttendanceStudent, GradeOffering,
} from '@/lib/professor-api';
import { PrintStudioButton } from './print_studio';

const faNum = (n: unknown) => (n === null || n === undefined ? '—' : faDigits(String(n)));

// ───────────────────── صورت‌جلسهٔ رسمی نمرات ─────────────────────

export function GradeMinutesSheet({ offering, termTitle, professorName, universityTitle, universityLogoUrl }: {
  offering: GradeOffering;
  termTitle: string;
  professorName: string;
  universityTitle: string;
  universityLogoUrl?: string | null;
}) {
  const [archived, setArchived] = useState(false);
  const [msg, setMsg] = useState('');
  const isPass = (g: number) => g >= 10;
  // نسبت واقعی تئوری/عملی از payload Go (sharePercentage، معادل
  // coTaughtDetails آپ‌استریم)؛ فقط وقتی نسبت ثبت نشده همان پیش‌فرض
  // آپ‌استریم (۶۰/۴۰) می‌آید: (ratio || 0.6) * 100.
  const theoryPct = Math.round((offering.theoryWeightRatio || 0.6) * 1000) / 10;
  const labPct = Math.round((offering.labWeightRatio || 0.4) * 1000) / 10;

  return (
    <div className="print-area space-y-6 rounded-3xl border-2 border-slate-800 bg-white p-6 text-slate-900 shadow-xl dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
      <div className="flex flex-col items-center justify-between gap-4 border-b-2 border-slate-900 pb-4 dark:border-slate-100 sm:flex-row">
        <div className="flex items-center gap-3">
          {universityLogoUrl ? (
            <img src={universityLogoUrl} alt="" width={56} height={56} className="h-14 w-14 object-contain" />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-950 text-2xl text-white shadow-md"
              title="لوگوی دانشگاه در سامانه ثبت نشده است">🏛️</div>
          )}
          <div>
            <h2 className="text-base font-black sm:text-lg">
              {universityTitle || 'نام دانشگاه در سامانه ثبت نشده است'} — معاونت آموزشی و تحصیلات تکمیلی
            </h2>
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
              صورت‌جلسه رسمی و لیست نمرات نهایی پایان‌ترم · {termTitle || 'نیمسال تعیین نشده'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 print:hidden">
          <PrintStudioButton selector=".print-area" title="صورت‌جلسهٔ رسمی نمرات" orientation="portrait" />
          {!archived ? (
            <button type="button"
              className="min-h-[44px] rounded-xl bg-emerald-600 px-4 text-xs font-black text-white shadow hover:bg-emerald-700"
              onClick={() => {
                setArchived(true);
                setMsg('📁 صورت‌جلسهٔ رسمی آزمون در پروندهٔ الکترونیک این درس علامت‌گذاری شد.');
              }}>
              📁 ثبت امضای دیجیتال و بایگانی اسناد
            </button>
          ) : (
            <span className="rounded-xl border border-emerald-300 bg-emerald-100 px-4 py-2 text-xs font-black text-emerald-950">
              ✓ در پرونده الکترونیک بایگانی شد
            </span>
          )}
        </div>
      </div>
      {msg && <p className="text-xs font-bold print:hidden" role="status">{msg}</p>}

      <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-300 bg-slate-50 p-4 text-xs text-slate-900 sm:grid-cols-4">
        <div>
          <span className="block text-[10px] text-slate-500">عنوان و کد درس:</span>
          <strong className="text-sm font-black">{offering.title} ({offering.code})</strong>
        </div>
        <div>
          <span className="block text-[10px] text-slate-500">گروه و تعداد واحد:</span>
          <strong className="text-sm font-black">گروه {faNum(offering.groupNumber)} · {faNum(offering.units)} واحد</strong>
        </div>
        <div>
          <span className="block text-[10px] text-slate-500">استاد / اساتید درس:</span>
          <strong className="text-xs font-black">
            {offering.isCoTaught && offering.coPartnerName
              ? `${professorName} و ${offering.coPartnerName}`
              : professorName}
          </strong>
        </div>
        <div>
          <span className="block text-[10px] text-slate-500">وضعیت صورت‌جلسه:</span>
          <strong className="text-xs font-black text-emerald-800">
            {offering.isFinalized ? 'قفل قطعی و نهایی‌شده ✓' : 'پیش‌نویس — قفل نهایی نشده'}
          </strong>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse border border-slate-400 text-xs">
          <caption className="sr-only">جدول نمرات نهایی</caption>
          <thead>
            <tr className="bg-slate-900 text-center text-white">
              <th scope="col" className="w-12 border border-slate-700 p-2 font-bold">ردیف</th>
              <th scope="col" className="border border-slate-700 p-2 font-bold">شماره دانشجویی</th>
              <th scope="col" className="border border-slate-700 p-2 text-right font-bold">نام و نام خانوادگی دانشجو</th>
              {offering.isCoTaught ? (
                <>
                  <th scope="col" className="border border-slate-700 p-2 font-bold">نمره تئوری ({faNum(theoryPct)}٪)</th>
                  <th scope="col" className="border border-slate-700 p-2 font-bold">نمره عملی ({faNum(labPct)}٪)</th>
                </>
              ) : (
                <th scope="col" className="border border-slate-700 p-2 font-bold">نمره مستمر (غیر از پایان‌ترم)</th>
              )}
              <th scope="col" className="border border-slate-700 p-2 font-black text-amber-300">نمره نهایی (از ۲۰)</th>
              <th scope="col" className="border border-slate-700 p-2 font-bold">نتیجه ارزشیابی</th>
            </tr>
          </thead>
          <tbody>
            {offering.students.length === 0 ? (
              <tr>
                <td colSpan={6} className="border border-slate-300 p-6 text-center font-bold text-slate-500">
                  هنوز داده‌ای ثبت نشده است
                </td>
              </tr>
            ) : offering.students.map((st, idx) => {
              const hasScore = st.gradeValue !== null && st.gradeValue !== undefined;
              const finalScore = st.gradeValue ?? 0;
              const continuous = ((st.midtermScore ?? 0) + (st.homeworkScore ?? 0)
                + (st.participationScore ?? 0) + (st.practicalScore ?? 0)).toFixed(2);
              return (
                <tr key={st.studentId} className={idx % 2 === 0 ? 'bg-white text-slate-900' : 'bg-slate-50 text-slate-900'}>
                  <td className="border border-slate-300 p-2 text-center font-bold text-slate-500">{faNum(idx + 1)}</td>
                  <td className="border border-slate-300 p-2 text-center font-mono font-bold text-indigo-950" dir="ltr">{st.studentCode}</td>
                  <td className="border border-slate-300 p-2 font-black">{st.fullName}</td>
                  {offering.isCoTaught ? (
                    <>
                      <td className="border border-slate-300 p-2 text-center font-bold">{faNum(st.theoryProfScore ?? '—')}</td>
                      <td className="border border-slate-300 p-2 text-center font-bold">{faNum(st.labProfScore ?? '—')}</td>
                    </>
                  ) : (
                    <td className="border border-slate-300 p-2 text-center font-bold">{faNum(continuous)}</td>
                  )}
                  <td className="border border-slate-300 p-2 text-center font-black">
                    {hasScore ? faNum(Number(finalScore.toFixed(2))) : '—'}
                  </td>
                  <td className="border border-slate-300 p-2 text-center">
                    {!hasScore ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">ثبت نشده</span>
                    ) : isPass(finalScore) ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">قبول</span>
                    ) : (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">مردود</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-6 border-t border-slate-300 pt-4">
        <div className="text-center">
          <div className="text-xs font-black">{professorName}</div>
          <div className="text-[10px] font-bold text-slate-500">
            {offering.isCoTaught ? 'استاد بخش تئوری' : 'استاد درس'}
          </div>
          <div className="mt-6 border-t border-dashed border-slate-400 pt-1 text-[10px] font-bold text-slate-400">امضا و مهر</div>
        </div>
        <div className="text-center">
          <div className="text-xs font-black">معاونت آموزشی {universityTitle || 'دانشگاه'}</div>
          <div className="text-[10px] font-bold text-slate-500">اداره آموزش و امور دانشجویی</div>
          <div className="mt-6 border-t border-dashed border-slate-400 pt-1 text-[10px] font-bold text-slate-400">امضا و مهر</div>
        </div>
      </div>
    </div>
  );
}

// ───────────────────── ماتریس حضور و غیاب استاد ─────────────────────

const SYMBOL: Record<string, string> = { PRESENT: '✓', ABSENT: '✗', EXCUSED: 'م', LATE: 'ت' };

export function AttendanceMatrixSheet({ professor, termTitle, offering, todayJalali, students, totalStudents }: {
  professor: { name: string; staffCode?: string; academicRank?: string };
  termTitle: string;
  offering: AttendanceOffering;
  todayJalali: string;
  /** همان ترتیب/فیلتر بالای صفحه — چاپ از فیلتر فعلی پیروی می‌کند */
  students?: AttendanceStudent[];
  totalStudents?: number;
}) {
  const sessions = offering.sessions;
  const list = students ?? offering.students;
  const total = totalStudents ?? offering.students.length;
  if (!offering.students.length || !sessions.length) return null;

  return (
    <div className="transcript-print-area tr-root overflow-x-auto border-2 border-slate-800 bg-white text-xs text-slate-800 shadow-sm">
      <table className="tr-doc min-w-[980px]">
        <caption className="sr-only">جدول ماتریس حضور و غیاب</caption>
        <thead>
          <tr>
            <td className="tr-doc-cell">
              <div className="border-b-2 border-slate-800 px-3 pb-2 pt-3 text-center">
                <p className="text-[10px] font-bold text-slate-600">باسمه تعالی</p>
                <h2 className="text-sm font-black text-slate-900">برگهٔ حضور و غیاب کل جلسات درس</h2>
                <div className="mt-1 grid grid-cols-3 gap-1 text-[10px] font-bold text-slate-600">
                  <span className="text-right">درس: {offering.code} — {offering.title}</span>
                  <span className="text-center">استاد: {professor.name}{professor.staffCode ? ` (${professor.staffCode})` : ''}</span>
                  <span className="text-left">نیمسال: {termTitle || '—'} · گروه {faNum(offering.groupNumber)}</span>
                </div>
                <p className="mt-0.5 text-[10px] text-slate-500">
                  محل و زمان: {offering.roomName || '—'} · {offering.scheduleTime || '—'} · تعداد جلسات: {faNum(sessions.length)} · تعداد دانشجو: {faNum(total)}
                  {list.length !== total ? ` (نمایش فعلی: ${faNum(list.length)})` : ''}
                </p>
              </div>
            </td>
          </tr>
        </thead>
        <tbody>
          <tr className="tr-doc-row">
            <td className="tr-doc-cell">
              <table className="tr-term-table w-full table-fixed border-collapse text-center">
                <caption className="sr-only">ماتریس دانشجو × جلسه</caption>
                <colgroup>
                  <col style={{ width: '8mm' }} />
                  <col style={{ width: '24mm' }} />
                  <col style={{ width: '42mm' }} />
                  {sessions.map((s) => <col key={s.id} style={{ width: '7mm' }} />)}
                  <col style={{ width: '10mm' }} />
                  <col style={{ width: '10mm' }} />
                  <col style={{ width: '12mm' }} />
                </colgroup>
                <thead>
                  <tr className="bg-slate-100 text-[10px] text-slate-700">
                    <th scope="col" className="border border-slate-300 px-1 py-1">ردیف</th>
                    <th scope="col" className="whitespace-nowrap border border-slate-300 px-1 py-1">شمارهٔ دانشجویی</th>
                    <th scope="col" className="whitespace-nowrap border border-slate-300 px-1 py-1 text-right">نام و نام خانوادگی</th>
                    {sessions.map((s) => (
                      <th scope="col" key={s.id} className="border border-slate-300 px-0.5 py-1">
                        {faNum(s.sessionNo)}
                        <span className="block text-[9px] font-normal text-slate-500">{faDigits(s.sessionDate)}</span>
                      </th>
                    ))}
                    <th scope="col" className="border border-slate-300 px-1 py-1">حاضر</th>
                    <th scope="col" className="border border-slate-300 px-1 py-1">غایب</th>
                    <th scope="col" className="border border-slate-300 px-1 py-1">درصد</th>
                  </tr>
                </thead>
                <tbody>
                  {list.length === 0 && (
                    <tr className="border-t border-slate-200">
                      <td colSpan={6 + sessions.length} className="border border-slate-200 px-2 py-3 text-center text-slate-500">
                        دانشجویی با جست‌وجو/فیلتر فعلی یافت نشد.
                      </td>
                    </tr>
                  )}
                  {list.map((st, i) => {
                    const cells = sessions.map((s) => s.studentStatuses[String(st.id)]?.status ?? null);
                    const present = cells.filter((c) => c === 'PRESENT' || c === 'LATE').length;
                    const absent = cells.filter((c) => c === 'ABSENT').length;
                    const marked = cells.filter(Boolean).length;
                    const pct = marked > 0 ? Math.round((100 * present) / marked) : null;
                    return (
                      <tr key={st.id} className="border-t border-slate-200">
                        <td className="border border-slate-200 px-1 py-0.5 text-slate-500">{faNum(i + 1)}</td>
                        <td className="overflow-hidden whitespace-nowrap border border-slate-200 px-1 py-0.5 font-mono" dir="ltr">{st.studentCode}</td>
                        <td className="tr-course-title overflow-hidden whitespace-nowrap border border-slate-200 px-1 py-0.5 text-right font-bold">{st.fullName}</td>
                        {cells.map((c, j) => (
                          <td key={j} className={`border border-slate-200 px-0.5 py-0.5 font-black ${
                            c === 'ABSENT' ? 'bg-rose-50 text-rose-700'
                              : c === 'PRESENT' ? 'text-emerald-700'
                                : c ? 'text-amber-700' : 'text-slate-300'}`}>
                            {c ? SYMBOL[c] ?? '•' : '·'}
                          </td>
                        ))}
                        <td className="border border-slate-200 px-1 py-0.5 font-black text-emerald-700">{faNum(present)}</td>
                        <td className="border border-slate-200 px-1 py-0.5 font-black text-rose-700">{faNum(absent)}</td>
                        <td className="border border-slate-200 px-1 py-0.5 font-black">{pct === null ? '—' : `${faNum(pct)}٪`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-2 text-[10px] text-slate-600">
                <span>راهنما: <b>✓</b> حاضر · <b>✗</b> غایب · <b>م</b> غیبت موجه · <b>ت</b> تأخیر · <b>·</b> ثبت‌نشده</span>
                <span>تاریخ چاپ: {faDigits(todayJalali)}</span>
              </div>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td className="tr-doc-cell tr-signatures">
              <div className="grid grid-cols-3 gap-2 px-3 pb-3 pt-3 text-center text-[10px] text-slate-600">
                <div>
                  <p className="mb-6 font-medium">امضای استاد</p>
                  <div className="border-t border-slate-400 pt-1">نام و امضا</div>
                </div>
                <div>
                  <p className="mb-6 font-medium">مهر گروه آموزشی</p>
                  <div className="border-t border-slate-400 pt-1">مهر</div>
                </div>
                <div>
                  <p className="mb-6 font-medium">تأیید ادارهٔ آموزش</p>
                  <div className="border-t border-slate-400 pt-1">نام و امضا</div>
                </div>
              </div>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
