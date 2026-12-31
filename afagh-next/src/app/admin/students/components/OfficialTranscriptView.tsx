'use client';

// ═══════════════════════════════════════════════════════════════════════
// نمای رسمی کارنامه با فرمت سما: ۳ نیمسال کنار هم + سربرگ/پانوشت + صفحهٔ دوم
// (این همان چیزی است که دکمهٔ چاپ هم عیناً چاپ می‌کند — WYSIWYG.)
// ═══════════════════════════════════════════════════════════════════════
import { useState, useEffect } from 'react';
import type { StudentItem, TermGroup, TranscriptSummary, CodeLabels, TranscriptPrintOptions, OriginUniversity, CohortStats } from '../types';
import PersonPhoto from './PersonPhoto';
import VerifyQrBlock from '@/components/VerifyQrBlock';
import { DEFAULT_PRINT_OPTIONS } from '../types';
import type { TranscriptRow } from '../actions';
import { courseTypeFa, gradeStatusFa, quotaFinalFa, studentStatusFa, studyModeFa } from '@/lib/student-labels';
import { breakdownByType, codeLabel, courseTypeGroup, dateToJalali, entryDateFa, faDigits, faNum, faStr, faWords, numOrNull, termDisplayTitle, thesisLegend, thesisQualitativeLabel, todayJalali } from '../transcript-utils';
import { DEGREE_LEVEL_CONFIGS } from '@/lib/degree-configs';

/** نمای رسمی کارنامه با فرمت سما: ۳ نیمسال کنار هم + سربرگ/پانوشت + صفحه دوم تفکیکی */
export default function OfficialTranscriptView({
 student,
 summary,
 logoUrl,
 codeLabels,
 canEditGrades,
 onEditGrade,
 canEditTermStatus,
 onEditTermStatus,
  issuerName,
  issuerRole,
 printOptions = DEFAULT_PRINT_OPTIONS,
 originUniversity = null,
 universityCode = null,
 cohortStats = null,
 cohortLoading = false,
}: {
 student: StudentItem;
 summary: TranscriptSummary;
 logoUrl?: string | null;
 codeLabels?: CodeLabels | null;
 canEditGrades?: boolean;
 onEditGrade?: (row: TranscriptRow) => void;
 canEditTermStatus?: boolean;
 onEditTermStatus?: (termCode: string, termTitle: string | null, currentStatus: string | null) => void;
  issuerName?: string;
  issuerRole?: string;
 printOptions?: TranscriptPrintOptions;
 originUniversity?: OriginUniversity | null;
 /** کد دانشگاه مالک رکورد (مثل ZARINE) — برای عنوان دقیق وضعیت سما */
 universityCode?: string | null;
 cohortStats?: CohortStats | null;
 cohortLoading?: boolean;
}) {
 const lbl = {
 accept: (v: string | null | undefined) => {
 if (!v || v === '—') return '—';
 return codeLabels?.accept[v] || codeLabels?.acceptByTarget[v] || v;
 },
 period: (v: string | null | undefined) => codeLabel(codeLabels?.period, v),
 quota: (v: string | null | undefined) => codeLabel(codeLabels?.quota, v),
 };
 const probation = summary.terms.filter(t => t.probation).length;

 // ── QR استعلام برخط اصالت کارنامه (از API ادمین؛ فقط برای دانشجوی بازشده) ──
 const [verifyQr, setVerifyQr] = useState<{ url: string; qr: string; expiresAt: string | null; code?: string | null } | null>(null);
 useEffect(() => {
 let alive = true;
 setVerifyQr(null);
 if (!student?.id) return;
 fetch(`/api/admin/students/transcript-qr?studentId=${student.id}`)
 .then((r) => (r.ok ? r.json() : null))
 .then((d) => { if (alive && d?.qr) setVerifyQr(d as { url: string; qr: string; expiresAt: string | null }); })
 .catch(() => { /* بی‌صدا: نبودِ QR نباید کارنامه را خراب کند */ });
 return () => { alive = false; };
 }, [student?.id]);
 // شمار نیمسال‌ها به تفکیک نوع (مثل پانوشت سما) — همان قاعدهٔ groupTranscript
 const termKindCounts = (() => {
 let regular = 0, summer = 0, equiv = 0;
 for (const t of summary.terms) {
 const code = t.termCode || '';
 const title = t.termTitle || '';
 if (code.endsWith('5') || code.toUpperCase().includes('EQ') || title.includes('معادل')) equiv++;
 else if (code.endsWith('3') || title.includes('تابستان')) summer++;
 else regular++;
 }
 return { regular, summer, equiv };
 })();
 const info: [string, string][] = [
 ['نام خانوادگی و نام', `${student.lastName} ${student.firstName}`],
 ['شماره دانشجویی', faDigits(student.studentCode)],
 ['نام پدر', student.fatherName || '—'],
 ['شماره شناسنامه', student.birthCertNo ? faDigits(student.birthCertNo) : '—'],
 ['محل صدور', student.placeOfIssue || '—'],
 ['محل تولد', student.placeOfBirth || '—'],
 ['کد ملی', faDigits(student.nationalCode)],
 ['تاریخ تولد', faDigits(dateToJalali(student.birthDate))],
 ['مقطع', student.degreeLevel],
 // نوع دوره در ستون studyingMode است (COURSTYPE).
 // نگاشت جدول سما (COURSE_TYPE_FA) — نه PERIOD_TYPE؛ وگرنه کد ۴ «پیام نور» می‌شد
 ['نوع دوره', courseTypeFa(student.studyingMode)],
 ['دانشکده', student.facultyName || '—'],
 ['رشته تحصیلی', student.majorName],
 ...(printOptions.showAcceptance ? [['نحوه ورود', lbl.accept(student.acceptanceType)] as [string, string]] : []),
 ...(originUniversity ? [[
 'دانشگاه مبدا',
 originUniversity.dissolved ? `${originUniversity.title} (منحله)` : originUniversity.title,
 ] as [string, string]] : []),
 ...(printOptions.showStudyMode ? [['شیوه آموزشی', studyModeFa(student.trainingMethod)] as [string, string]] : []),
 ...(printOptions.showAllQuotas ? [
 ['سهمیه قبولی', quotaFinalFa(student.quotaType)] as [string, string],
 ['سهمیه نهایی', quotaFinalFa(student.quotaType)] as [string, string],
 ] : [
 ['سهمیه نهایی', quotaFinalFa(student.quotaType)] as [string, string],
 ]),
 ...(printOptions.showNationality ? [[
 'ملیت',
 student.nationality === '120001' ? 'ایرانی' : (!student.nationality || /^\s*unknown\s*$/i.test(student.nationality) ? '—' : student.nationality),
 ] as [string, string]] : []),
 ['استاد راهنما', student.supervisorName?.trim() || '—'],
 ];
 // خانه‌های خالی ردیف آخر جدول مشخصات (تا نوار طوسیِ gap دیده نشود)
 const infoFillers = (3 - (info.length % 3)) % 3;
 // گروه‌بندی ۳تایی نیمسال‌ها (مثل سما)
 const chunks: TermGroup[][] = [];
 const perRow = printOptions.layout === '2col' ? 2 : 3;
 for (let i = 0; i < summary.terms.length; i += perRow) chunks.push(summary.terms.slice(i, i + perRow));
 const breakdown = breakdownByType(summary.terms.flatMap(t => t.rows));
 // راهنمای کد وضع نمره (فقط ردیف‌هایی که کد خام سما دارند؛ متن کامل در پایین کارنامه یک‌بار می‌آید)
 const statusLegend = new Map<string, string>();
 for (const t of summary.terms) for (const r of t.rows) {
 if (r.gradeStatusCode && !statusLegend.has(r.gradeStatusCode)) {
 statusLegend.set(r.gradeStatusCode, r.gradeStatusTitle || r.gradeStatusCode);
 }
 }
 const statusCell = (r: TermGroup['rows'][number]) => {
 // کد سما همیشه نمایش داده می‌شود (نشان بده ولی بر اساس نوع کد احتساب نکن)؛
 // عنوان کامل در tooltip + راهنمای پایین کارنامه. اگر عنوان نداشت، خود کد.
 if (r.gradeStatusCode) {
 return (
 <span title={r.gradeStatusTitle || r.gradeStatusCode} className="font-mono font-bold">
 {faDigits(r.gradeStatusCode)}
 </span>
 );
 }
 return gradeStatusFa(r.gradeStatus);
 };
 /** سلول نمره: اگر تیک «پایان‌نامه کیفی» روشن و درس پایان‌نامه/رساله است، برچسب کیفی */
 const gradeCell = (r: TermGroup['rows'][number]) => {
 if (printOptions.thesisQualitative && courseTypeGroup(r.courseType) === 'پایان‌نامه') {
 return <span className="font-sans whitespace-nowrap">{thesisQualitativeLabel(numOrNull(r.gradeValue), summary.passGrade)}</span>;
 }
 return faStr(r.gradeValue);
 };
 const termCell = (t: TermGroup) => {
 const showTermEdit = Boolean(canEditTermStatus && onEditTermStatus);
 const termTitleText = termDisplayTitle(t.termCode, t.termTitle);
 const termStatusText = t.termStatusTitle?.trim() || '—';
 const openTermEdit = () => onEditTermStatus?.(t.termCode, t.termTitle, t.termStatusTitle ?? null);
 return (
 <section key={t.termCode} className="term-block min-w-0">
 <div className="tr-term-head bg-slate-100 border-b border-slate-300 px-1 py-1 font-extrabold text-3xs text-center">
 {/* عنوان و وضعیت نیمسال باید متنِ واقعی باشند، نه فقط متنِ دکمه:
     استودیو چاپ هنگام ساخت کلون همهٔ دکمه‌ها را حذف می‌کند و اگر عنوان
     داخل دکمه باشد، در پیش‌نمایش/چاپ اثری از نام نیمسال نمی‌ماند. دکمهٔ
     ویرایش فقط آیکون است و در کلون/چاپ حذف می‌شود. */}
 <div className="flex items-center justify-center gap-1">
 <span className="tr-term-title">{termTitleText}</span>
 {showTermEdit && (
 <button
 type="button"
 className="inline-flex min-h-[20px] min-w-[20px] items-center justify-center rounded text-[12px] font-normal text-indigo-700 hover:bg-indigo-100"
 onClick={openTermEdit}
 title="تغییر وضعیت این نیمسال"
 aria-label={`تغییر وضعیت ${termTitleText}`}
 >
 <span aria-hidden="true">✏️</span>
 </button>
 )}
 </div>
 <span className="block font-normal text-slate-700">وضعیت نیمسال: <b className="font-bold">{termStatusText}</b> · <b className={t.probation ? 'text-red-700' : 'text-emerald-700'}>{t.probation ? 'مشروط' : 'عادی'}</b></span>
 </div>
 <table className="tr-term-table w-full text-[12px] rt rt--scroll" style={{ tableLayout: 'fixed' }}>
 <caption className="sr-only">دروس ترم</caption>
 <colgroup>
 {/* پهنای ستون‌ها در صفحه با متغیرهای CSS تنظیم می‌شود (کد ۲۲٪ تا کد
 ۶–۷ رقمی یک‌خطی بماند و ستون نمره هم برای «۱۴٫۲۵» جا داشته باشد).
 fallback همان چیدمان فشردهٔ چاپ است: ۱۷٪/۴۱٪/۱۰٪/۱۵٪/۱۷٪. */}
 <col style={{ width: 'var(--tr-col-code, 17%)' }} />
 <col style={{ width: 'var(--tr-col-name, 41%)' }} />
 <col style={{ width: 'var(--tr-col-units, 10%)' }} />
 <col style={{ width: 'var(--tr-col-grade, 15%)' }} />
 <col style={{ width: 'var(--tr-col-status, 17%)' }} />
 </colgroup>
 <thead>
 <tr className="border-b border-slate-300 text-slate-500">
 <th scope="col" className="p-1">کد درس</th>
 <th scope="col" className="p-1">نام درس</th>
 <th scope="col" className="p-1">واحد</th>
 <th scope="col" className="p-1">نمره</th>
 <th scope="col" className="p-1">وضع</th>
 </tr>
 </thead>
 <tbody>
 {t.rows.map((r, i) => (
 <tr
 key={i}
 className={`border-b border-slate-100 ${canEditGrades && onEditGrade ? 'hover:bg-amber-100/60 cursor-pointer' : ''}`}
 onClick={() => {
 if (canEditGrades && onEditGrade) onEditGrade(r);
 }}
 title={canEditGrades && onEditGrade ? 'برای ویرایش یا ثبت نمره کلیک کنید' : undefined}
 >
 <td className="whitespace-nowrap p-1 font-mono text-center text-[12px]" dir="ltr">{faDigits(r.courseCode)}</td>
 <td className={`tr-course-title p-1 leading-[1.12] ${(r.courseTitle || '').length > 18 ? 'text-[12px] break-words' : ''}`}>
 {r.courseTitle}
 {r._excludedByRegulation && (
 <span className="block text-xs text-amber-600 font-bold">({r._excludedByRegulation} اعمال شد)</span>
 )}
 </td>
 <td className="p-1 text-center font-mono">{r.units == null ? '—' : faStr(r.units, 1)}</td>
 <td className="tr-grade-cell p-1 text-center font-mono font-bold whitespace-nowrap">{gradeCell(r)}</td>
 <td className="p-1 text-center text-[12px]">{statusCell(r)}</td>
 </tr>
 ))}
 </tbody>
 </table>
 <div className="tr-term-footer border-t-2 border-slate-400 text-[12px] px-1 py-1 space-y-0.5 bg-slate-50">
 {/* سطر ۱ — برچسب «نیمسال» hanging است و سطر عمداً nowrap: قبلاً این سطر
     در ستونِ یک‌سوم صفحه دو خط می‌شد و جدول را می‌شکست. */}
 <p className="tr-term-sum">
 <b className="tr-hang-label">نیمسال</b>
 <span>اخذشده: <b className="font-mono">{faNum(t.taken, 0)}</b> گذرانده: <b className="font-mono">{faNum(t.passed, 0)}</b> مردودی: <b className="font-mono">{faNum(t.failed, 0)}</b> موثر: <b className="font-mono">{faNum(t.effectiveUnits, 0)}</b> حذف: <b className="font-mono">{faNum(t.droppedUnits, 0)}</b></span>
 </p>
 <p>معدل نیمسال: <b className="font-mono">{faNum(t.gpa)}</b> امتیاز نیمسال: <b className="font-mono">{faNum(t.points, 1)}</b></p>
 <p className="border-t border-slate-300 pt-0.5"><b>کل</b> — اخذشده: <b className="font-mono">{faNum(t.cumTaken, 0)}</b> گذرانده: <b className="font-mono">{faNum(t.cumPassed, 0)}</b> مردودی: <b className="font-mono">{faNum(t.cumFailed, 0)}</b></p>
 <p>معدل کل: <b className="font-mono">{faNum(t.cumGpa)}</b> امتیاز کل: <b className="font-mono">{faNum(t.cumPoints, 1)}</b> موثر: <b className="font-mono">{faNum(t.cumEffectiveUnits, 0)}</b></p>
 </div>
 </section>
 );
 };

 return (
 <div dir="rtl" className="tr-root tr-unverified-root relative border-2 border-slate-700 text-slate-900 bg-white">
 {/* کل کادر بالا (سربرگ + مشخصات) در thead است تا در همهٔ صفحات چاپ تکرار شود */}
 <table className="tr-doc rt rt--scroll">
 <caption className="sr-only">کارنامهٔ رسمی تحصیلی</caption>
 <thead>
 <tr><td className="tr-doc-cell">
 {/* سربرگ سما */}
 {/* چیدمانِ فلکس مثل نسخهٔ قبلی: متنِ راست به لبه می‌چسبد، ستونِ میانی
 با flex-1 وسط می‌ماند، عکس در انتها (سمت چپ در RTL). */}
 <div className="flex items-start justify-between gap-2 border-b-2 border-slate-700 px-3 py-2">
 <div className="text-3xs text-right">
 <p className="font-bold">باسمه تعالی</p>
 <p>اداره کل امور آموزشی</p>
 <p className="font-extrabold">کارنامه کل</p>
 <p className="mt-1">تاریخ تهیه: <b className="font-mono">{faDigits(todayJalali())}</b></p>
 </div>
 {/* آرم در وسط، نام دانشگاه زیرِ آن (درخواست کاربر) */}
 <div className="flex flex-1 flex-col items-center">
 {printOptions.showLogo ? (logoUrl ? <img src={logoUrl} alt="آرم دانشگاه" className="max-h-16 max-w-16 object-contain" /> : <span className="text-[12px] text-slate-400 border border-dashed border-slate-300 rounded p-1">آرم دانشگاه</span>) : null}
 <p className="mt-1 text-center text-3xs">موسسه آموزش عالی غیرانتفاعی - غیردولتی آفاق</p>
 </div>
 {/* عکس دانشجو — چپ‌چین در انتهای سربرگ. کادرِ ۳×۴ِ ثابت با
 object-cover تا چهره کشیده نشود (همان چیدمانِ کارنامهٔ مالی). */}
 <div className="flex w-[17mm] shrink-0 justify-end">
 {printOptions.showPhoto && student.photoKey ? (
 <div className="h-[22mm] w-[17mm] shrink-0 overflow-hidden">
 <PersonPhoto userId={student.userId} hasPhoto={!!student.photoKey} className="h-full w-full object-cover" icon="👤" label="عکس" />
 </div>
 ) : null}
 </div>
 </div>
 {/* مشخصات — در چاپ همیشه ۳ ستونه (مثل سما) */}
 <div className="tr-info-grid grid grid-cols-2 sm:grid-cols-3 gap-px bg-slate-300 border-b-2 border-slate-700 text-3xs">
 {info.map(([k, v]) => (
 <div key={k} className="bg-white px-2 py-1 flex justify-between gap-1">
 <span className="font-bold whitespace-nowrap">{k}:</span>
 <span className="text-left">{v}</span>
 </div>
 ))}
 {Array.from({ length: infoFillers }).map((_, i) => (
 <div key={`filler-${i}`} className="bg-white px-2 py-1" aria-hidden="true" />
 ))}
 </div>
 {printOptions.unverified && (
 <div className="tr-unverified-band flex flex-wrap items-center justify-between gap-2 border-b-2 border-rose-700 bg-rose-50 px-3 py-1 text-2xs font-black text-rose-950">
 <span><span aria-hidden="true">⚠️</span> نسخهٔ غیرقابل استناد — فاقد اعتبار اداری (بدون رمز تایید)</span>
 <span className="shrink-0 text-[12px] font-bold text-rose-800">واترمارک فعال است</span>
 </div>
 )}
 </td></tr>
 </thead>
 <tbody>
 {/* نیمسال‌ها ۳تایی — گرید هم‌ارتفاع تا پانوشت نیمسال‌های یک ردیف هم‌تراز شود */}
 {chunks.map((ch, i) => (
 <tr key={i} className="tr-doc-row"><td className="tr-doc-cell">
 <div className="tr-term-row" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))` }}>{ch.map(termCell)}</div>
 </td></tr>
 ))}
 {/* راهنمای کد وضع نمره — فقط اگر تیک سما روشن و کدی در کارنامه استفاده شده باشد */}
 {printOptions.showLegend && statusLegend.size > 0 && (
 <tr><td className="tr-doc-cell">
 <div className="border-t-2 border-slate-700 px-3 py-1.5 text-[12px] bg-slate-50 leading-relaxed">
 <b>توضیح وضع نمرات:</b>{' '}
 {[...statusLegend.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([code, title]) => (
 <span key={code} className="inline-block ml-3">
 <b className="font-mono">{code}</b>={title}
 </span>
 ))}
 </div>
 </td></tr>
 )}
 {/* پانوشت */}
 <tr><td className="tr-doc-cell">
 <div className="flex items-start gap-3 border-t-2 border-slate-700 px-3 py-2 text-3xs">
 <div className="min-w-0 flex-1 space-y-1">
 <div className="flex flex-wrap gap-x-6">
 <span>تعداد نیمسال مشروط: <b className="font-mono">{probation.toLocaleString('fa-IR')}</b></span>
 <span>وضعیت کلی دانشجو: <b>{studentStatusFa(student.status, student.samaStatusCode, universityCode)}</b></span>
 <span>مقطع فارغ‌التحصیلی: <b>{student.graduateDegreeLevelId ? (() => { const d = DEGREE_LEVEL_CONFIGS.find(d => d.id === student.graduateDegreeLevelId); return d ? d.title : '—'; })() : '—'}</b></span>
 <span>تاریخ شروع تحصیل: <b className="font-mono">{entryDateFa(student.entryYear, student.entryTerm)}</b></span>
 <span>تاریخ توقف تحصیل: <b className="font-mono">{student.graduateDate ? faDigits(student.graduateDate) : '—'}</b></span>
 </div>
 <div className="flex flex-wrap gap-x-6">
 <span>معدل کل به عدد: <b className="font-mono">{faNum(summary.gpa)}</b></span>
 <span>معدل کل به حروف: <b>{faWords(summary.gpa)}</b></span>
 </div>
 <p className="text-center text-slate-600">این کارنامه بدون مهر و امضا فقط برای اطلاع دانشجو صادر شده است و ارزش دیگری ندارد</p>
 <div className="flex flex-wrap gap-x-6">
 <span>تعداد نیمسال‌ها: در حال تحصیل (<b className="font-mono">{faNum(termKindCounts.regular, 0)}</b>) ترم تابستان (<b className="font-mono">{faNum(termKindCounts.summer, 0)}</b>){termKindCounts.equiv > 0 ? <> معادل‌سازی (<b className="font-mono">{faNum(termKindCounts.equiv, 0)}</b>)</> : null}</span>
 </div>
 {originUniversity?.dissolved && (
 <div className="flex flex-wrap gap-x-6">
 <span>توضیح: این دانشجو از دانشگاه منحلهٔ <b>{originUniversity.title}</b> منتقل شده است.</span>
 </div>
 )}
 {printOptions.thesisQualitative && (
 <p className="text-slate-500 text-[12px]">توضیح: نمرهٔ دروس پایان‌نامه/رساله به‌صورت کیفی درج شده است ({thesisLegend(summary.passGrade)}).</p>
 )}
 <p className="text-center text-slate-500 text-[12px]">سیستم مدیریت آموزش دانشگاه‌ها — آفاق · شماره دانشجویی <b className="font-mono">{faDigits(student.studentCode)}</b> · تاریخ تهیه <b className="font-mono">{faDigits(todayJalali())}</b></p>
 {/* جدول وضعیت دروس گذرانده — در فضای خالیِ پانوشت کنارِ QR (درخواست کاربر) */}
 {printOptions.showBreakdown && (
 <div className="tr-breakdown border-t border-slate-300 pt-1">
 <p className="mb-1 text-2xs font-extrabold">جدول وضعیت دروس گذرانده (کاتالوگ رشته)</p>
 <table className="rt rt--scroll w-full border border-slate-400 text-3xs">
 <caption className="sr-only">وضعیت دروس گذرانده به تفکیک نوع</caption>
 <thead>
 <tr className="border-b border-slate-300 bg-slate-100">
 <th scope="col" className="border-l border-slate-300 p-1">نوع درس</th>
 {breakdown.map(b => <th scope="col" key={b.type} className="border-l border-slate-300 p-1">{b.type}</th>)}
 <th scope="col" className="p-1">مجموع</th>
 </tr>
 </thead>
 <tbody>
 <tr className="border-b border-slate-200">
 <td className="border-l border-slate-300 p-1 font-bold">تعداد واحد</td>
 {breakdown.map(b => <td key={b.type} className="border-l border-slate-300 p-1 text-center font-mono">{faNum(b.units, 1)}</td>)}
 <td className="p-1 text-center font-mono font-bold">{faNum(summary.totalPassed, 1)}</td>
 </tr>
 <tr>
 <td className="border-l border-slate-300 p-1 font-bold">معدل</td>
 {breakdown.map(b => <td key={b.type} className="border-l border-slate-300 p-1 text-center font-mono">{faNum(b.gpa)}</td>)}
 <td className="p-1 text-center font-mono font-bold">{faNum(summary.gpa)}</td>
 </tr>
 </tbody>
 </table>
 </div>
 )}
</div>
 {/* QR در فضای خالیِ سمت چپِ پانوشت — نه یک بلوکِ جدا زیرِ متن (درخواست کاربر).
     در حالت «غیرقابل استناد» عمداً هیچ QR چاپ نمی‌شود. */}
 {verifyQr && !printOptions.unverified && (
 <div className="w-[38mm] shrink-0">
 <VerifyQrBlock
 title="استعلام اصالت"
 url={verifyQr.url}
 qr={verifyQr.qr}
 expiresAt={verifyQr.expiresAt}
 shortUrl
 compact
 code={verifyQr.code}
 />
 </div>
 )}
 </div>
 </td></tr>
 {/* رتبه در رشته ورودی و میانگین هم‌رشته‌ای‌ها (تیک سما) */}
 {printOptions.showRank && (
 <tr><td className="tr-doc-cell">
 <div className="border-t border-slate-300 px-3 py-1.5 text-3xs bg-slate-50 leading-relaxed">
 <div className="flex flex-wrap gap-x-6">
 <span>رتبهٔ معدل کل دانشجو در رشته ورودی{cohortStats ? (cohortStats.scope === 'term' ? ' (هم‌ورودی ترم)' : ' (هم‌ورودی سال)') : ''}: <b className="font-mono">{cohortLoading ? '…' : (cohortStats && cohortStats.rank != null ? `${faNum(cohortStats.rank, 0)} / ${faNum(cohortStats.total, 0)}` : '—')}</b></span>
 <span>میانگین معدل دانشجویان هم‌رشته ورودی: <b className="font-mono">{cohortLoading ? '…' : faNum(cohortStats?.avgGpa)}</b></span>
 <span>میانگین واحد گذرانده دانشجویان هم‌رشته ورودی: <b className="font-mono">{cohortLoading ? '…' : faNum(cohortStats?.avgPassed, 1)}</b></span>
 </div>
 </div>
 </td></tr>
 )}
 {/* امضا‌ها — فقط یکبار در پایان سند (نه تکرار در هر صفحه) */}
 <tr><td className="tr-doc-cell">
 <div className="tr-signatures flex justify-between px-3 py-2 text-3xs">
 <span>امضاء رئیس خدمات آموزش</span>
 <span>امضاء و مهر اداره کل آموزش</span>
 <span>امضاء و مهر امور آموزشی دانشگاه منتخب</span>
 </div>
 </td></tr>
 </tbody>
 </table>
 {printOptions.unverified && (
 <div className="tr-watermark" aria-hidden="true">
 <span>غیرقابل استناد</span>
 <span>غیرقابل استناد</span>
 <span>غیرقابل استناد</span>
 <span>غیرقابل استناد</span>
 </div>
 )}
   {issuerName && (
   <div className="mt-2 border-t border-slate-300 px-2 py-1 text-[12px] text-slate-600 print:text-black">
    چاپ/صدور توسط: <span className="font-bold">{issuerName}</span>{issuerRole ? ` — ${issuerRole}` : ''} · سامانهٔ آفاق
   </div>
  )}
</div>
 );
}
