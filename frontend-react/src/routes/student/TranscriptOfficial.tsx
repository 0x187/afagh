import { Link } from 'react-router-dom';

import { faDigits } from '@/lib/fa';
import type { StudentTranscriptData } from '@/lib/student-api';

// ═══ Official transcript blocks — port of TranscriptView.tsx header band,
// print guidance, validity/approval block and legal/signature footer,
// shared by the full and term transcript documents. ═══

export function jalaliDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return faDigits(iso.slice(0, 10));
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(d);
  } catch {
    return faDigits(iso.slice(0, 10));
  }
}

export function PrintGuidance() {
  return (
    <details className="no-print rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
      <summary className="cursor-pointer font-bold">⚠️ چاپ یا ذخیرهٔ PDF درست انجام نمیشود؟ (راهنما)</summary>
      <ul className="mt-2 list-inside list-disc space-y-1 leading-6">
        <li>
          در پنجرهٔ چاپ، در بخش «مقصد» حتماً <b>«ذخیره به‌صورت PDF»</b> (Save as PDF) را انتخاب کنید.
          چاپگرِ <b>«Microsoft Print to PDF»</b> اندازهٔ کاغذ را نادیده میگیرد و خروجی
          <b> Letter عمودیِ چرخیده</b> میدهد.
        </li>
        <li>
          اگر مجبور به استفاده از آن چاپگر هستید، اول Paper Size را <b>A4</b> و Orientation را
          <b> Landscape (افقی)</b> بگذارید.
        </li>
        <li>
          ابعاد درست: <b>A4 افقی</b>؛ حاشیهها توسط سامانه تنظیم میشود — آنها را دستی تغییر ندهید.
        </li>
        <li>
          اگر ستونها بریده شدند، مقیاس (Scale) را روی <b>پیش‌فرض / ۱۰۰٪</b> بگذارید.
        </li>
      </ul>
    </details>
  );
}

export function ValidityBand({ data }: { data: StudentTranscriptData }) {
  return data.qr ? (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-2 border-emerald-700 bg-emerald-50 px-3 py-1.5 text-[11px] font-black text-emerald-950">
      <span>✅ این کارنامه <u>معتبر</u> است — درخواست شما تأیید شده و رمز تایید (QR) دارد.</span>
      <span className="shrink-0 font-mono text-xs text-emerald-900">نسخهٔ استنادی — با QR</span>
    </div>
  ) : (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-2 border-amber-700 bg-amber-50 px-3 py-1.5 text-[11px] font-black text-amber-950">
      <span>⚠️ این کارنامه تا تأیید کارشناس امور آموزشی <u>غیرقابل استناد</u> است.</span>
      <span className="shrink-0 font-mono text-xs text-amber-900">نسخهٔ مشاهده‌ای — بدون رمز تایید</span>
    </div>
  );
}

export function SupervisionRow({ data }: { data: StudentTranscriptData }) {
  if (!data.supervisionLines?.length) return null;
  return (
    <tr className="border-t border-slate-300">
      <td className="border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">
        استاد راهنما{data.supervisionLines.length > 1 ? ' و همکاران' : ''}:
      </td>
      <td colSpan={3} className="p-1.5 font-bold text-slate-900">
        {data.supervisionLines.map((l) => (
          <span key={l.role} className="ml-3 inline-block">
            <span className="font-medium text-slate-600">{l.label}: </span>
            {l.name}
          </span>
        ))}
      </td>
    </tr>
  );
}

export function LegalSignatureFooter({ data }: { data: StudentTranscriptData }) {
  return (
    <div className="mt-6 space-y-4 border-t border-slate-400 pt-3 text-[10px] text-slate-600">
      <p className="leading-relaxed">
        {data.qr ? (
          <>این کارنامه پس از تأیید کارشناس امور آموزشی صادر شده و <b>دارای اعتبار اداری</b> است؛ اصالت آن با اسکن رمز تایید (QR) در سامانه قابل استعلام می‌باشد. نمرات دروس توصیفی در مخرج معدل عددی لحاظ نمی‌شوند.</>
        ) : (
          <><b>تذکر مهم:</b> این کارنامه صرفاً جهت اطلاع و مشاهدهٔ شخصی دانشجو صادر گردیده و <b>فاقد اعتبار اداری (غیرقابل استناد)</b> می‌باشد؛ هرگونه سوءاستفاده یا جعل قابل پیگرد قانونی است. برای دریافت کارنامهٔ معتبر با رمز تایید (QR) از بخش «درخواست‌ها → درخواست کارنامه معتبر» اقدام نمایید. نمرات دروس توصیفی در مخرج معدل عددی لحاظ نمی‌شوند.</>
        )}
      </p>

      {data.qr ? (
        <div className="flex flex-wrap items-center gap-3 border-2 border-emerald-700 bg-emerald-50 px-3 py-2">
          <div
            className="size-28 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
            dangerouslySetInnerHTML={{ __html: data.qr.svg }}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-black text-emerald-950">استعلام اصالت</p>
            <p className="text-[11px] leading-relaxed text-emerald-950">
              برای استعلام اصالت، <b>رمز تایید (QR)</b> را با دوربینِ گوشی اسکن کنید یا نشانی درج‌شده را در مرورگر باز کنید. اعتبار این رمز محدود است و پس از انقضا باید از بخش درخواست‌ها کارنامهٔ جدید بگیرید.
            </p>
            <p className="break-all font-mono text-[10px] text-slate-500" dir="ltr">{data.qr.url}</p>
            <p className="text-[10px] text-slate-500">
              اعتبار پیوند تا: <b>{jalaliDate(data.qr.expiresAt)}</b>
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2 pb-4 pt-6 text-center font-bold text-slate-800">
        <div>
          <p>کارشناس امور آموزشی و بایگانی</p>
          <div className="flex h-12 items-end justify-center text-[9px] text-slate-400">(امضا و تاریخ)</div>
        </div>
        <div>
          <p>محل مهر ادارهٔ کل آموزش دانشگاه</p>
          <div className="mx-auto mt-2 flex size-16 items-center justify-center rounded-full border border-dashed border-slate-400 text-[9px] text-slate-400">
            محل مهر
          </div>
        </div>
        <div>
          <p>مدیر کل امور آموزشی و تحصیلات تکمیلی</p>
          <div className="flex h-12 items-end justify-center text-[9px] text-slate-400">(امضا و تأیید نهایی)</div>
        </div>
      </div>
    </div>
  );
}

export function ApprovalBlock({ data }: { data: StudentTranscriptData }) {
  if (data.qr) {
    return (
      <div className="no-print rounded-2xl border border-emerald-300 bg-emerald-50 p-4 shadow-sm dark:border-emerald-800 dark:bg-emerald-950/30">
        <h3 className="mb-1 text-sm font-extrabold text-emerald-900 dark:text-emerald-200">✅ کارنامهٔ معتبر (پس از تأیید کارشناس)</h3>
        <p className="text-xs leading-relaxed text-emerald-800 dark:text-emerald-300">
          این کارنامه دارای اعتبار اداری است و <b>رمز تایید (QR)</b> آن در پایینِ خودِ سند (کنار محل امضا) درج شده و در نسخهٔ چاپی هم می‌آید. اعتبار رمز محدود است؛ برای استعلام، QR را با دوربینِ گوشی اسکن کنید.
        </p>
      </div>
    );
  }
  return (
    <div className="no-print rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm dark:border-amber-800 dark:bg-amber-950/30">
      <h3 className="mb-1 text-sm font-extrabold text-amber-900 dark:text-amber-200">⚠️ این کارنامه غیرقابل استناد است</h3>
      <p className="mb-3 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
        کارنامهٔ نمایش‌داده‌شده در پرتال صرفاً جهت مشاهدهٔ شخصی است و فاقد اعتبار اداری می‌باشد. برای دریافت <b>کارنامهٔ معتبر با رمز تایید (QR)</b> که در مراجع رسمی معتبر باشد، باید از بخش درخواست‌ها اقدام کنید.
      </p>
      {data.approval?.pendingTrackingCode ? (
        <div className="mb-2 rounded-lg border border-amber-200 bg-amber-100 p-2 text-xs font-bold text-amber-900">
          درخواست کارنامهٔ معتبر شما در حال بررسی است (کد رهگیری: <span className="font-mono" dir="ltr">{data.approval.pendingTrackingCode}</span>). پس از تأیید کارشناس، رمز تایید در همین صفحه نمایش داده می‌شود.
        </div>
      ) : null}
      <Link
        to="/student/requests"
        className="inline-flex items-center gap-1 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-extrabold text-white shadow hover:bg-indigo-800"
      >
        📨 درخواست کارنامه معتبر (با QR)
      </Link>
    </div>
  );
}
