'use client';

import { verifyEntry, refCodeOf } from '@/lib/verify-url';
import { formatJalaliDate, formatJalaliDateTime } from '@/lib/calendar';
import PrintButton from '@/components/PrintButton';

// (تایپ محلی — عمداً از @/lib/verification ایمپورت نمی‌شود چون آن ماژول server-only است)
interface EnrollConfirmData {
  studentId: number;
  studentName: string;
  studentCode: string;
  nationalIdMasked: string;
  majorName: string | null;
  termId: number;
  termTitle: string;
  courses: {
    courseTitle: string;
    courseCode: string;
    units: number;
    groupNumber: number;
    professorName: string | null;
    status: string;
    examDate?: string | null;
    examTime?: string | null;
  }[];
  totalUnits: number;
  passedUnits?: number;
  gpa?: number | null;
  checkedAt: string;
}

type OkData = EnrollConfirmData;

const faNum = (n: unknown) =>
  n === null || n === undefined ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

/**
 * تاریخ امتحان: «1405-11-03» → «۳ بهمن ۱۴۰۵».
 * اگر مقدار میلادی ISO باشد، با Intl به شمسی تبدیل می‌شود؛ در غیر این صورت
 * همان رشته با ارقام فارسی برگردانده می‌شود.
 */
function formatExamDate(raw?: string | null): string {
  const s = String(raw ?? '').trim();
  if (!s || s === '—' || s === '-') return '—';
  // فرمت واحد گزارش: «۱۴۰۵/۰۹/۱۵» (تقویم تهران) — بدون نام ماه
  return formatJalaliDate(s);
}

/**
 * ساعت امتحان: فقط زمان شروع و بدون ثانیه.
 * «10:00:00 – 12:00:00» → «۱۰:۰۰»
 */
function formatExamTime(raw?: string | null): string {
  const s = String(raw ?? '').trim();
  if (!s || s === '—') return '—';
  const start = s.split(/[–—-]/)[0].trim();
  const m = /^(\d{1,2}):(\d{2})/.exec(start);
  if (m) return faNum(`${m[1].padStart(2, '0')}:${m[2]}`);
  return faNum(start);
}

const ENROLL_STATUS_FA: Record<string, string> = {
  REGISTERED: 'ثبت قطعی',
  FINALIZED: 'نهایی‌شده',
  WAITLISTED: 'لیست انتظار',
  PENDING_COUNCIL: 'در انتظار شورا',
  DROPPED: 'حذف‌شده',
};

export default function EnrollConfirmClient(props: {
  termTitle: string;
  universityTitle: string;
  universityLogo: string | null;
  blocked: string | null;
  verifyUrl: string | null;
  /** کدِ کوتاهِ استعلام از سرور (قابل تایپ در /verify) */
  verifyCode?: string | null;
  expiresAt: string | null;
  /** PNG با رزولوشن بالا (data URL) — برای خوانایی QR در چاپ/PDF */
  qrPng: string;
  data: OkData | null;
  emptyMessage: string | null;
}) {
  const { termTitle, universityTitle, universityLogo, blocked, verifyUrl, verifyCode, expiresAt, qrPng, data, emptyMessage } = props;

  if (blocked || !data) {
    return (
      <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs text-amber-800">
        {emptyMessage || blocked || 'تأییدیه‌ای برای این نیمسال صادر نشد.'}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {/* نوار عملیات — در چاپ نمی‌آید */}
      <div className="print:hidden flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-slate-600">
          تأییدیهٔ انتخاب واحد <b>{termTitle}</b> — معتبر تا {expiresAt ? formatJalaliDate(expiresAt) : '—'}
        </div>
        <PrintButton />
      </div>

      {/* برگهٔ تأییدیه */}
      <div className="print-area enroll-confirm-sheet rounded-2xl border-2 border-slate-800 bg-white p-5 print:border-black print:rounded-none">
        {/* سربرگ رسمی: ارم + نام دانشگاه + واحد آموزشی */}
        <div className="border-b-2 border-slate-800 pb-3 text-center">
          <div className="flex items-center justify-center gap-3">
            {universityLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={universityLogo}
                alt="نشان دانشگاه"
                className="h-16 w-16 shrink-0 object-contain"
              />
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-slate-800 text-xl font-black text-slate-800">
                آ
              </div>
            )}
            <div>
              <h1 className="text-lg font-black text-slate-900">{universityTitle}</h1>
              <p className="mt-0.5 text-2xs font-bold text-slate-600">معاونت آموزشی — ادارهٔ آموزش</p>
            </div>
          </div>
          <div className="mt-2 inline-block rounded-lg border border-slate-400 px-3 py-1 text-xs font-black text-slate-800">
            تأییدیهٔ انتخاب واحد · {termTitle}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 py-3 text-xs sm:grid-cols-4">
          {([
            ['نام دانشجو', data.studentName],
            ['شمارهٔ دانشجویی', data.studentCode],
            ['کد ملی (ماسک‌شده)', data.nationalIdMasked],
            ['رشتهٔ تحصیلی', data.majorName ?? '—'],
          ] as [string, string][]).map(([k, v]) => (
            <div key={k} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
              <div className="text-3xs font-bold text-slate-500">{k}</div>
              <div className="mt-0.5 text-[12px] font-black text-slate-800">{v}</div>
            </div>
          ))}
        </div>

        <div className="mc-desktop enroll-confirm-scroll overflow-x-auto -mx-1 px-1 sm:mx-0 sm:px-0">
        <table className="w-full md:min-w-[680px] text-right text-xs rt">
              <caption className="sr-only">جدول تأییدیه انتخاب واحد</caption>
          <colgroup>
            <col className="w-[4%]" />
            <col className="w-[22%]" />
            <col className="w-[9%]" />
            <col className="w-[6%]" />
            <col className="w-[6%]" />
            <col className="w-[12%]" />
            <col className="w-[11%]" />
            <col className="w-[18%]" />
            <col className="w-[12%]" />
          </colgroup>
          <thead>
            <tr className="border-y-2 border-slate-800 text-slate-600">
              <th scope="col" className="p-2">ردیف</th>
              <th scope="col" className="p-2">درس</th>
              <th scope="col" className="p-2">کد</th>
              <th scope="col" className="p-2 text-center">واحد</th>
              <th scope="col" className="p-2 text-center">گروه</th>
              <th scope="col" className="p-2">تاریخ امتحان</th>
              <th scope="col" className="p-2">ساعت امتحان</th>
              <th scope="col" className="p-2">استاد</th>
              <th scope="col" className="p-2">وضعیت</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {data.courses.map((c, i) => (
              <tr key={i}>
                <td className="p-2 text-slate-500 tabular-nums">{faNum(i + 1)}</td>
                <td className="p-2 font-bold text-slate-900 min-w-[140px]">{c.courseTitle}</td>
                <td className="p-2 font-mono whitespace-nowrap" dir="ltr">{c.courseCode}</td>
                <td className="p-2 text-center tabular-nums">{faNum(c.units)}</td>
                <td className="p-2 text-center tabular-nums">{faNum(c.groupNumber)}</td>
                <td className="p-2 text-xs whitespace-nowrap tabular-nums">{formatExamDate(c.examDate)}</td>
                <td className="p-2 font-mono text-xs whitespace-nowrap tabular-nums" dir="ltr">{formatExamTime(c.examTime)}</td>
                <td className="p-2 min-w-[120px]">{c.professorName ?? '—'}</td>
                <td className="p-2 whitespace-nowrap">{ENROLL_STATUS_FA[c.status] ?? c.status}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-800 font-black">
              <td className="p-2" colSpan={3}>جمع این ترم</td>
              <td className="p-2 text-center">{faNum(data.totalUnits)} واحد</td>
              <td className="p-2 text-center" colSpan={5}>{faNum(data.courses.length)} درس</td>
            </tr>
          </tfoot>
        </table>
        </div>

        {/* نمای کارتیِ موبایل — همان دروسِ جدول بالا؛ جدول رسمی برای دسکتاپ/چاپ دست‌نخورده */}
        <div className="mc-list" aria-label="دروس انتخاب واحد">
          {data.courses.length === 0 ? (
            <div className="mc-empty">درسی در این نیمسال انتخاب نشده است.</div>
          ) : data.courses.map((c, i) => (
            <div key={i} className="mc-card">
              <div className="mc-card__head">
                <div className="mc-card__head-main">
                  <p className="mc-card__title" dir="auto">{c.courseTitle}</p>
                  <p className="mc-card__subtitle">
                    کد درس: <span className="font-mono" dir="ltr">{c.courseCode}</span>
                  </p>
                </div>
              </div>
              <div className="mc-card__body">
                <div className="mc-field">
                  <span className="mc-field__label">واحد</span>
                  <span className="mc-field__value font-mono font-bold">{faNum(c.units)}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">گروه</span>
                  <span className="mc-field__value font-mono">{faNum(c.groupNumber)}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">تاریخ امتحان</span>
                  <span className="mc-field__value">{formatExamDate(c.examDate)}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">ساعت امتحان</span>
                  <span className="mc-field__value font-mono" dir="ltr">{formatExamTime(c.examTime)}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">استاد</span>
                  <span className="mc-field__value">{c.professorName ?? '—'}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">وضعیت</span>
                  <span className="mc-field__value font-bold">{ENROLL_STATUS_FA[c.status] ?? c.status}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <div className="text-3xs font-bold text-slate-500">واحد‌های این ترم</div>
            <div className="mt-0.5 text-sm font-black text-slate-900">{faNum(data.totalUnits)}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <div className="text-3xs font-bold text-slate-500">تعداد درس</div>
            <div className="mt-0.5 text-sm font-black text-slate-900">{faNum(data.courses.length)}</div>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
            <div className="text-3xs font-bold text-emerald-700">کل واحد گذرانده</div>
            <div className="mt-0.5 text-sm font-black text-emerald-900">{faNum(data.passedUnits ?? 0)}</div>
          </div>
          <div className="rounded-lg border border-sky-200 bg-sky-50 p-2">
            <div className="text-3xs font-bold text-sky-700">معدل کل</div>
            <div className="mt-0.5 text-sm font-black text-sky-900">{data.gpa == null ? '—' : faNum(Number(data.gpa).toFixed(2))}</div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-slate-300 pt-3 text-3xs text-slate-500">
          <div className="flex items-end gap-3">
            {qrPng ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrPng}
                alt="QR استعلام تأییدیه"
                width={96}
                height={96}
                className="enroll-confirm-qr h-24 w-24 shrink-0 object-contain"
              />
            ) : null}
            <div className="min-w-0">
              <div className="font-bold text-slate-700">استعلام اصالت</div>
              <div className="break-all font-mono" dir="ltr">{verifyEntry(verifyUrl)}</div>
              {verifyUrl ? <>کد استعلام: <span className="font-mono tracking-widest" dir="ltr">{verifyCode || refCodeOf(verifyUrl)}</span></> : null}
              <br />
              صدور: {formatJalaliDateTime(data.checkedAt)}
            </div>
          </div>
          <div className="shrink-0 text-center">
            <div className="h-10" />
            <div className="border-t border-slate-400 px-6 pt-1">مهر و امضای آموزش</div>
          </div>
        </div>
      </div>
    </div>
  );
}
