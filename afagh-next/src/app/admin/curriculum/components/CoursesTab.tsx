'use client';

// تب ۲: دروس کاتالوگ (نقش، الزامی، پیش‌نیاز، تأییدیه‌ها) + سورت/فیلتر ستون‌ها
import { useMemo, useState } from 'react';
import { useCurriculum } from '../curriculum-context';
import { ROLE_LABELS, compareCourseCode, faDate, faNum, semLabel, dependencyWarningText, depWarningBadge, roleLabel } from '../curriculum-core';
import { describeLogicNode, canDeleteStatus, type CurriculumVersionStatus } from '@/lib/curriculum-types';
import { SUMMER_SEMESTER } from '@/lib/term-plan';
import { GRADE_STATUS_CODES, gradeStatusOptionLabel, gradeStatusTitleOf } from '@/lib/grade-status-codes';
import { roleFromBankType } from '@/lib/bank-roles';

type CourseSortKey = 'CODE' | 'TITLE' | 'UNITS' | 'ROLE' | 'SEM';

export default function CoursesTab() {
 const {
 activeTab,
 busy,
 busyCourses,
 courseCodeOf,
 depWarnings,
 detail,
 handleAssignSemester,
 handleMarkGradReq,
 handleRemoveCourse,
 handleSyncRoles,
 handleUpdateGradeStatusCodes,
 handleUpdateGradReq,
 handleUpdateRequired,
 handleUpdateRole,
 isDraft,
 openRules,
 planTerms,
 roleTargets,
 ruleText,
 setModal,
 totalPlannedUnits,
 typeSummary,
 unassignedCourses,
 } = useCurriculum();

 // ── سورت و فیلتر ستون‌های جدول دروس ──
 const [query, setQuery] = useState('');
 const [roleFilter, setRoleFilter] = useState('');
 const [semFilter, setSemFilter] = useState(''); // '' همه · 'NONE' نامشخص · کد ترم/تابستان
 const [sortBy, setSortBy] = useState<CourseSortKey>('CODE');
 const [sortDir, setSortDir] = useState<1 | -1>(1);

 /**
 * آیا همین ردیف در حال ذخیره است؟ (pending تک‌ردیفی)
 * کست به `| undefined` برای رندر‌های تستی که این کلید را در context ندارند.
 */
 const isCourseBusy = (courseId: number) =>
 (busyCourses as Set<number> | undefined)?.has(courseId) === true;

 const toggleSort = (k: CourseSortKey) => {
 if (sortBy === k) setSortDir(d => (d === 1 ? -1 : 1));
 else { setSortBy(k); setSortDir(1); }
 };

 const filtersActive = query.trim() !== '' || roleFilter !== '' || semFilter !== '';

 /**
 * برداشتنِ درس از چارت تا وقتی نسخه **منتشر نشده** مجاز است (هم‌قاعده با
 * حذف کل نسخه). چرا جدا از isDraft: اگر درسی اشتباهی اضافه شده باشد،
 * برداشتنش اصلاح است نه ویرایش محتوا — و در نسخهٔ تأییدنشده‌ی منتشرنشده
 * سابقهٔ دانشجویی وجود ندارد.
 */
 const canRemove = canDeleteStatus((detail?.version.status ?? 'DRAFT') as CurriculumVersionStatus);

 /**
 * شمارش دروسِ بدون ترم پیشنهادی — سناریوی رایج: چند درس اشتباهی از بانک
 * اضافه شده و در هیچ ترمی هم استفاده نشده؛ کاربر باید فوراً پیدایشان کند.
 */
 const noSemCount = useMemo(
 () => (detail?.courses ?? []).filter(c => c.recommendedSemester == null).length,
 [detail?.courses],
 );
 /** واحد دروس بدون ترم — در «مجموع واحد چارت» شمرده نمی‌شود */
 const noSemUnits = useMemo(
 () => (unassignedCourses ?? []).reduce((s, c) => s + Number(c.units || 0), 0),
 [unassignedCourses],
 );
 /** حالت COURSE_LIST عمداً بدون ترم‌بندی است؛ یادداشت «بدون ترم» برایش معنا ندارد */
 const isCourseList = ((detail?.version as { planningMode?: string } | undefined)?.planningMode === 'COURSE_LIST');

 const visibleCourses = useMemo(() => {
 const courses = detail?.courses ?? [];
 const needle = query.trim().toLowerCase();
 const list = courses.filter(c => {
 if (roleFilter && c.roleType !== roleFilter) return false;
 if (semFilter === 'NONE') { if (c.recommendedSemester != null) return false; }
 else if (semFilter !== '' && String(c.recommendedSemester) !== semFilter) return false;
 if (!needle) return true;
 return c.code.toLowerCase().includes(needle) || c.title.toLowerCase().includes(needle);
 });
 const cmp: Record<CourseSortKey, (a: typeof list[number], b: typeof list[number]) => number> = {
 CODE: (a, b) => compareCourseCode(a.code, b.code),
 TITLE: (a, b) => a.title.localeCompare(b.title, 'fa'),
 UNITS: (a, b) => (Number(a.units) || 0) - (Number(b.units) || 0),
 ROLE: (a, b) => a.roleType.localeCompare(b.roleType),
 SEM: (a, b) => (a.recommendedSemester ?? 999) - (b.recommendedSemester ?? 999),
 };
 return [...list].sort((a, b) => cmp[sortBy](a, b) * sortDir);
 }, [detail?.courses, query, roleFilter, semFilter, sortBy, sortDir]);

 /** سرستون مرتب‌شونده — کلیک: صعودی/نزولی */
 const sortTh = (k: CourseSortKey, label: React.ReactNode, title?: string) => (
 <th scope="col"
 onClick={() => toggleSort(k)}
 title={title ?? 'برای مرتب‌سازی کلیک کنید'}
 className="p-2.5 border border-slate-800 cursor-pointer select-none hover:bg-slate-700"
 >
 {label}
 <span className="text-amber-300">{sortBy === k ? (sortDir === 1 ? ' ▲' : ' ▼') : ' ⇅'}</span>
 </th>
 );

 // هشدار پوشش/ترتیب پیش‌نیاز و هم‌نیاز — با **نام** دروس، نه فقط کد
 const depWarnNode = (courseId: number) => {
 const warns = depWarnings?.get(courseId);
 if (!warns || warns.length === 0) return null;
 const badge = depWarningBadge(warns);
 if (!badge) return null;
 const toneCls = badge.tone === 'red'
 ? 'bg-rose-600 text-white'
 : badge.tone === 'blue' ? 'bg-sky-100 text-sky-900' : 'bg-amber-100 text-rose-700';
 return (
 <div
 className={`mt-1 text-[12px] font-extrabold leading-tight rounded px-1 py-0.5 ${toneCls}`}
 title={warns.map(dependencyWarningText).join('\n')}
 >
 {badge.icon} {badge.label}
 </div>
 );
 };

 return (
 <>
 {/* Courses — تب: دروس کاتالوگ */}
 {activeTab === 'COURSES' && detail && (
 <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-3">
 <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
 <div className="min-w-0">
 <h4 className="font-extrabold text-slate-900 text-sm"><span aria-hidden="true">📖</span> دروس نسخه</h4>
 <p className="text-2xs text-slate-500 font-bold mt-0.5">
 {faNum(detail.courses.length)} درس در این نسخه
 </p>
 </div>
 <div className="flex flex-wrap items-center gap-1.5">
 <button
 onClick={() => setModal('NEW_COURSE')}
 className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-2xs transition-colors"
 >
 
 <span aria-hidden="true">✨</span> تعریف درس جدید
 </button>
 {isDraft && (
 <>
 <button
 onClick={() => setModal('ADD_COURSE')}
 className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-2xs transition-colors"
 >
 
 <span aria-hidden="true">➕</span> افزودن درس از بانک
 </button>
 {detail.courses.length > 0 && (
 <button
 onClick={handleSyncRoles}
 disabled={busy}
 title="نقش همهٔ دروس نسخه از روی ستون «نوع درس» بانک بازخوانی می‌شود (تغییرات دستی بازنویسی می‌شود)"
 className="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-2xs disabled:opacity-50 transition-colors"
 >
 
 <span aria-hidden="true">🔄</span> همگام‌سازی نقش از بانک
 </button>
 )}
 {detail.courses.length > 0 && (
 <button
 onClick={handleMarkGradReq}
 disabled={busy}
 title="همهٔ دروس الزامی (تیک «الزامی در ترم») و نقش‌های تخصصی/پایه به‌عنوان «شرط فارغ‌التحصیلی» علامت می‌خورند؛ مواردی که قبلاً علامت خورده‌اند دست‌نخورده می‌مانند"
 className="px-3 py-1.5 rounded-lg bg-teal-100 hover:bg-teal-200 text-teal-900 font-bold text-2xs disabled:opacity-50 transition-colors"
 >
 
 <span aria-hidden="true">🎓</span> شرط فارغ‌التحصیلی برای دروس الزامی
 </button>
 )}
 </>
 )}
 </div>
 </div>
 {detail.courses.length === 0 && (
 <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs font-bold text-slate-500">
 هنوز درسی به این نسخه افزوده نشده است.
 </div>
 )}
 {/* نوار سورت/فیلتر ستون‌ها */}
 {detail.courses.length > 0 && (
 <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2">
 <input
 value={query}
 onChange={e => setQuery(e.target.value)}
 placeholder="جست‌وجوی کد یا نام درس…"
 className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-2xs font-bold outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
 />
 <select
 value={roleFilter}
 onChange={e => setRoleFilter(e.target.value)}
 className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-2xs font-bold"
 title="فیلتر نقش درس"
 >
 <option value="">همهٔ نقش‌ها</option>
 {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
 </select>
 <select
 value={semFilter}
 onChange={e => setSemFilter(e.target.value)}
 className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-2xs font-bold"
 title="فیلتر ترم پیشنهادی"
 >
 <option value="">همهٔ ترم‌ها</option>
 <option value="NONE">بدون ترم (نامشخص)</option>
 {planTerms.map(s => <option key={s} value={String(s)}>ترم {faNum(s)}</option>)}
 <option value={String(SUMMER_SEMESTER)}>تابستان</option>
 </select>
 {filtersActive && (
 <button
 onClick={() => { setQuery(''); setRoleFilter(''); setSemFilter(''); }}
 className="rounded-lg bg-slate-200 hover:bg-slate-300 px-2.5 py-1.5 text-2xs font-extrabold text-slate-700 transition-colors"
 >
 ✕ پاک‌کردن فیلتر
 </button>
 )}
 {noSemCount > 0 && (
 <button
 onClick={() => setSemFilter(semFilter === 'NONE' ? '' : 'NONE')}
 title="فقط درس‌هایی را نشان بده که در هیچ ترمی برنامه‌ریزی نشده‌اند — همان‌هایی که معمولاً اشتباهی از بانک اضافه شده‌اند"
 className={`rounded-lg px-2.5 py-1.5 text-2xs font-extrabold transition-colors ${
 semFilter === 'NONE'
 ? 'bg-rose-600 text-white hover:bg-rose-700'
 : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
 }`}
 >
 {semFilter === 'NONE'
 ? `✕ نمایش همه (${faNum(noSemCount)} بدون ترم)`
 : `⚠️ ${faNum(noSemCount)} درس بدون ترم`}
 </button>
 )}
 <span className={`ms-auto text-2xs font-black ${visibleCourses.length === detail.courses.length ? 'text-slate-500' : 'text-indigo-800'}`}>
 {faNum(visibleCourses.length)} از {faNum(detail.courses.length)} درس
 </span>
 </div>
 )}
 <div className="overflow-x-auto rounded-xl border border-slate-200">
 <table className="w-full border-collapse text-xs rt rt--scroll">
 <caption className="sr-only">دروس نسخهٔ کاتالوگ</caption>
 <thead>
 <tr className="bg-slate-900 text-white text-center">
 <th scope="col" className="p-2.5 border border-slate-800 w-10">ردیف</th>
 {sortTh('CODE', 'کد')}
 {sortTh('TITLE', 'عنوان درس')}
 {sortTh('UNITS', 'واحد')}
 {sortTh('ROLE', 'نقش')}
 {sortTh('SEM', 'ترم پیشنهادی')}
 <th scope="col" className="p-2.5 border border-slate-800">الزامی در ترم</th>
 <th scope="col" className="p-2.5 border border-slate-800" title="درس‌هایی که گذراندن‌شان برای فارغ‌التحصیلی اجباری است؛ موتور تطبیق فارغ‌التحصیلی فقط همین‌ها را چک می‌کند">شرط فارغ‌التحصیلی</th>
 <th scope="col" className="p-2.5 border border-slate-800" title="کد وضعیت سما هنگام قبولی (از curriculum_courses.passGradeStatusCode)">کد قبولی</th>
 <th scope="col" className="p-2.5 border border-slate-800" title="کد وضعیت سما هنگام مردودی (از curriculum_courses.failGradeStatusCode)">کد مردودی</th>
 <th scope="col" className="p-2.5 border border-slate-800">پیش‌نیاز / هم‌نیاز</th>
 {/* ستون چسبان: در جدول ۱۲ ستونی، دکمهٔ حذف باید همیشه دیده شود
 (قبلاً انتهای جدولِ اسکرول‌شونده بود و پیدا نمی‌شد) */}
 <th scope="col" className="p-2.5 border border-slate-800 sticky left-0 z-20 bg-slate-900 shadow-[4px_0_6px_-4px_rgba(0,0,0,.5)]">عملیات</th>
 </tr>
 </thead>
 <tbody>
 {visibleCourses.map((c, idx) => {
 // pending فقط برای ردیفی که در حال ذخیره است — نه کل جدول
 const rowBusy = isCourseBusy(c.courseId);
 return (
 <tr
 key={c.courseId}
 aria-busy={rowBusy}
 title={rowBusy ? 'در حال ذخیره…' : undefined}
 className={`${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}${rowBusy ? ' opacity-60' : ''}`}
 >
 <th scope="row" className="p-2 border border-slate-200 text-center text-slate-500 font-bold">{rowBusy ? <><span aria-hidden="true">{"⏳"}</span></> : faNum(idx + 1)}</th>
 <td className="p-2 border border-slate-200 font-mono text-center font-bold text-indigo-900">{c.code}</td>
 <td className="p-2 border border-slate-200 font-extrabold text-right">{c.title}</td>
 <td className="p-2 border border-slate-200 text-center font-black">{faNum(c.units)}</td>
 <td className="p-2 border border-slate-200 text-center">
 {isDraft ? (
 <select
 value={c.roleType}
 disabled={rowBusy}
 onChange={e => handleUpdateRole(c.courseId, e.target.value)}
 title={c.courseType ? `نوع درس در بانک: ${c.courseType} (نقش پیشنهادی: ${ROLE_LABELS[roleFromBankType(c.courseType)] ?? '—'})` : undefined}
 className="border border-slate-300 rounded px-1.5 py-1 font-bold bg-white disabled:opacity-50"
 >
 {Object.entries(ROLE_LABELS).map(([k, v]) => (
 <option key={k} value={k}>{v}</option>
 ))}
 </select>
 ) : (
 <span className="font-bold">{ROLE_LABELS[c.roleType] ?? c.roleType}</span>
 )}
 {/* منبعِ پیش‌فرضِ نقش، «نوع درس» بانک است؛ اگر دستی عوض شده، زرد می‌شود */}
 {c.courseType && (
 <div
 className={`mt-0.5 text-[12px] font-bold ${roleFromBankType(c.courseType) === c.roleType ? 'text-slate-400' : 'text-amber-700'}`}
 title="نوع درس در بانک — نقش پیش‌فرض از همین گرفته می‌شود"
 >
 بانک: {c.courseType}
 </div>
 )}
 </td>
 <td className="p-2 border border-slate-200 text-center">
 {isDraft ? (
 <select
 value={c.recommendedSemester ?? ''}
 disabled={rowBusy}
 onChange={e => handleAssignSemester(c.courseId, e.target.value ? Number(e.target.value) : null)}
 className="border border-slate-300 rounded px-1.5 py-1 font-bold bg-white disabled:opacity-50"
 >
 <option value="">نامشخص</option>
 {planTerms.map(s => <option key={s} value={s}>ترم {faNum(s)}</option>)}
 <option value={SUMMER_SEMESTER}>تابستان</option>
 </select>
 ) : (
 <span className="font-bold">{semLabel(c.recommendedSemester)}</span>
 )}
 {depWarnNode(c.courseId)}
 </td>
 <td className="p-2 border border-slate-200 text-center">
 <input
 type="checkbox"
 checked={c.isRequired === 1}
 disabled={!isDraft || rowBusy}
 title="الزامی در ترم: این درس برای دانشجوی این ورودی اجباری است و در مجموع واحد الزامی شمرده می‌شود. با تیک‌زدن، «شرط فارغ‌التحصیلی» هم خودکار تیک می‌خورد."
 onChange={e => handleUpdateRequired(c.courseId, e.target.checked ? 1 : 0)}
 className="accent-indigo-700 w-4 h-4 disabled:opacity-50"
 />
 </td>
 <td className="p-2 border border-slate-200 text-center">
 <input
 type="checkbox"
 checked={c.isGraduationRequired === 1}
 disabled={!isDraft || rowBusy}
 title="شرط فارغ‌التحصیلی: بدون گذراندن این درس، دانشجو فارغ‌التحصیل نمی‌شود (حتی اگر الزامیِ ترم نباشد، مثل پایان‌نامه/کارآموزی)."
 onChange={e => handleUpdateGradReq(c.courseId, e.target.checked ? 1 : 0)}
 className="accent-indigo-700 w-4 h-4 disabled:opacity-50"
 />
 </td>
 <td className="p-2 border border-slate-200 text-center">
 {isDraft ? (
 <select
 value={c.passGradeStatusCode ?? ''}
 disabled={rowBusy}
 onChange={e => handleUpdateGradeStatusCodes(c.courseId, e.target.value || null, c.failGradeStatusCode)}
 className="border border-slate-300 rounded px-1 py-0.5 text-3xs font-bold bg-white max-w-[140px] disabled:opacity-50"
 title={gradeStatusTitleOf(c.passGradeStatusCode) ?? 'پیش‌فرض: 1 (قبول عادی)'}
 >
 <option value="">پیش‌فرض (1)</option>
 {GRADE_STATUS_CODES.filter(g => g.passed).map(g => (
 <option key={g.code} value={g.code}>{gradeStatusOptionLabel(g)}</option>
 ))}
 </select>
 ) : (
 <span className="font-mono font-bold text-2xs" title={gradeStatusTitleOf(c.passGradeStatusCode) ?? undefined}>
 {c.passGradeStatusCode || '1'}
 </span>
 )}
 </td>
 <td className="p-2 border border-slate-200 text-center">
 {isDraft ? (
 <select
 value={c.failGradeStatusCode ?? ''}
 disabled={rowBusy}
 onChange={e => handleUpdateGradeStatusCodes(c.courseId, c.passGradeStatusCode, e.target.value || null)}
 className="border border-slate-300 rounded px-1 py-0.5 text-3xs font-bold bg-white max-w-[140px] disabled:opacity-50"
 title={gradeStatusTitleOf(c.failGradeStatusCode) ?? 'پیش‌فرض: 2 (مردود عادی)'}
 >
 <option value="">پیش‌فرض (2)</option>
 {GRADE_STATUS_CODES.filter(g => !g.passed).map(g => (
 <option key={g.code} value={g.code}>{gradeStatusOptionLabel(g)}</option>
 ))}
 </select>
 ) : (
 <span className="font-mono font-bold text-2xs" title={gradeStatusTitleOf(c.failGradeStatusCode) ?? undefined}>
 {c.failGradeStatusCode || '2'}
 </span>
 )}
 </td>
 <td className="p-2 border border-slate-200 text-right align-top">
 <div className="text-3xs font-bold text-slate-600 leading-snug">
 {(() => {
 const pre = ruleText(c.courseId, 'PREREQ');
 const co = ruleText(c.courseId, 'COREQ');
 if (!pre && !co && c.minGrade == null) return <span className="text-slate-300">—</span>;
 // یک خط با «نام» دروس (نه کد)؛ شرط‌های غیردرسی مثل «۴۷ واحد پاس‌کرده»
 // و «حداقل ترم ۷» هم داخل همین متن می‌آیند. عرض ستون آزاد است.
 return (
 <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
 {pre && <span className="text-rose-800" title={`پیش‌نیاز: ${pre}`}>پیش: {pre}</span>}
 {co && <span className="text-indigo-800" title={`هم‌نیاز: ${co}`}>هم: {co}</span>}
 {c.minGrade != null && <span className="text-indigo-700">کف نمره: {faNum(c.minGrade)}</span>}
 </div>
 );
 })()}
 </div>
 {isDraft && (
 <button
 onClick={() => openRules(c.courseId)}
 className="mt-1 px-2 py-1 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-900 font-extrabold text-3xs"
 >
 
 <span aria-hidden="true">🔗</span> ویرایش
 </button>
 )}
 </td>
 <td className={`p-2 border border-slate-200 text-center sticky left-0 z-10 shadow-[4px_0_6px_-4px_rgba(0,0,0,.12)] ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}`}>
 {canRemove ? (
 <button
 onClick={() => handleRemoveCourse(c.courseId)}
 disabled={busy || rowBusy}
 title="برداشتن کامل این درس از کاتالوگ (تخصیص + قواعد پیش‌نیاز/هم‌نیاز)"
 className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-extrabold text-3xs disabled:opacity-40"
 >
 
 <span aria-hidden="true">🗑️</span> حذف
 </button>
 ) : (
 <span
 className="inline-block px-2 py-1 rounded-lg bg-slate-100 text-slate-500 font-extrabold text-3xs cursor-help"
 title="این نسخه منتشر یا بایگانی شده است و چارتش قفل است. برای برداشتن/افزودن درس، از تب «انتقال کاتالوگ» نسخهٔ جدید (R+1) بسازید."
 >
 
 <span aria-hidden="true">🔒</span> قفل
 </span>
 )}
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>

 {/* جمع‌بندی نوع درس — معادل «نمایش اطلاعات نوع درس» مدل قدیم (جمع ۲) */}
 {detail.courses.length > 0 && (
 <div className="pt-3 border-t border-slate-200 space-y-2">
 <h5 className="font-extrabold text-slate-900 text-xs"><span aria-hidden="true">📊</span> جمع‌بندی نوع درس (ثبت‌شده در این نسخه)</h5>
 <div className="overflow-x-auto">
 <table className="w-full border-collapse text-xs rt rt--scroll">
 <caption className="sr-only">جمع‌بندی نوع درس</caption>
 <thead>
 <tr className="bg-slate-900 text-white text-center">
 <th scope="col" className="p-2.5 border border-slate-800">نوع درس</th>
 <th scope="col" className="p-2.5 border border-slate-800">تعداد درس (جمع ۲)</th>
 <th scope="col" className="p-2.5 border border-slate-800">مجموع واحد</th>
 <th scope="col" className="p-2.5 border border-slate-800" title="سهم واحد مقرر این نقش — در تب «بررسی و خاتمه» تنظیم می‌شود">سهم مقرر</th>
 </tr>
 </thead>
 <tbody>
 {typeSummary.map(r => {
 const target = roleTargets[r.role];
 const short = target != null && r.units < target;
 return (
 <tr key={r.role} className={`text-center ${short ? 'bg-amber-50' : ''}`}>
 <th scope="row" className="p-2 border border-slate-200 font-extrabold">{roleLabel(r.role)}</th>
 <td className="p-2 border border-slate-200 font-black">{faNum(r.count)}</td>
 <td className={`p-2 border border-slate-200 font-black ${short ? 'text-amber-700' : ''}`}>
 {faNum(r.units)}{short && ` (کسری ${faNum(target - r.units)})`}
 </td>
 <td className="p-2 border border-slate-200 font-black text-slate-500">{target != null ? `${faNum(target)} واحد` : '—'}</td>
 </tr>
 );
 })}
 <tr className="text-center bg-indigo-50 font-black">
 <th scope="row" className="p-2 border border-indigo-200">جمع کل</th>
 <td className="p-2 border border-indigo-200">
 {faNum(isCourseList ? detail.courses.length : detail.courses.length - (unassignedCourses?.length ?? 0))} درس
 {!isCourseList && (unassignedCourses?.length ?? 0) > 0 && (
 <span className="block text-3xs text-slate-500 font-bold">({faNum(unassignedCourses.length)} درس بدون ترم جدا)</span>
 )}
 </td>
 <td className="p-2 border border-indigo-200">
 {faNum(totalPlannedUnits)} از {faNum(detail.version.totalRequiredUnits)} واحد الزامی
 {!isCourseList && noSemUnits > 0 && (
 <span className="block text-3xs text-rose-700 font-bold">
 ({faNum(noSemUnits)} واحد بدون ترم جدا است و در مجموع چارت نمی‌آید)
 </span>
 )}
 </td>
 <td className="p-2 border border-indigo-200">
 {Object.keys(roleTargets).length > 0
 ? `${faNum(Object.values(roleTargets).reduce((s, v) => s + v, 0))} واحد مقرر`
 : 'تعیین‌نشده'}
 </td>
 </tr>
 </tbody>
 </table>
 </div>
 <p className="text-3xs text-slate-400 font-bold">حداقل تعداد هر نقش (COURSE_TYPES_COMPLETE) و سهم واحد هر نقش (ROLE_UNITS_COVERAGE) در تب «بررسی و خاتمه» کنترل می‌شود.</p>
 </div>
 )}

 {/* Rules */}
 {(detail.rules.length > 0) && (
 <div className="pt-3 border-t border-slate-200 space-y-2">
 <h5 className="font-extrabold text-slate-900 text-xs"><span aria-hidden="true">🔗</span> قواعد پیش‌نیاز / هم‌نیاز / نمرهٔ قبولی (از course_rules — درخت منطقی)</h5>
 <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
 {detail.rules.map((r, i) => (
 <div key={i} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-2xs">
 <span className="font-black text-indigo-900">{courseCodeOf.get(r.courseId) ?? r.courseId}</span>
 <span className="text-slate-400 mx-1">·</span>
 <span className="font-bold text-slate-600">
 {r.ruleType === 'PREREQ' ? 'پیش‌نیاز' : r.ruleType === 'COREQ' ? 'هم‌نیاز' : r.ruleType === 'PASSING_GRADE' ? 'نمرهٔ قبولی' : r.ruleType}
 </span>
 <div className="text-slate-700 font-bold mt-1">{describeLogicNode(r.logicTree, code => courseCodeOf.get(Number(code)) ?? code) || '—'}</div>
 </div>
 ))}
 </div>
 </div>
 )}

 {/* Approvals */}
 {(detail.approvals.length > 0) && (
 <div className="pt-3 border-t border-slate-200 space-y-1.5">
 <h5 className="font-extrabold text-slate-900 text-xs"><span aria-hidden="true">📜</span> تاریخچهٔ تأیید (append-only)</h5>
 {detail.approvals.map((a, i) => (
 <div key={a.id ?? i} className="flex items-center justify-between gap-2 bg-indigo-50/60 rounded-lg p-2 text-2xs">
 <span className="font-bold text-slate-700">
 {a.fromStatus} ← {a.toStatus} <span className="text-slate-400">({a.approvalType})</span>
 </span>
 <span className="text-slate-500">{faDate(a.approvedAt)}{a.decisionNote ? ` — ${a.decisionNote}` : ''}</span>
 </div>
 ))}
 </div>
 )}
 </div>
 )}
 </>
 );
}
