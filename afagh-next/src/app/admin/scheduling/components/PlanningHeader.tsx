'use client';

// بنر سراسری + نوار زمینه: نیمسال/رشته/ورودی/شیفت/نمای هفته
import { useMemo } from 'react';
import { usePlanning } from '../PlanningProvider';
import Link from 'next/link';
import SubHeader from '@/components/SubHeader';
import { faNum, PHASE_LABELS, AUTO_SCHEDULE_MODELS } from '../planning-core';
import type { ProgramShiftType } from '../types';

export default function PlanningHeader() {
 const {
 cohortOrdinal,
 cohorts,
 currentPhase,
 effectiveSemester,
 currentTerm,
 isLoadingWorkspace,
 isDeptScope,
 programs,
 reloadWorkspace,
 selectedCohortId,
 setActiveMainTab,
 selectedProgramId,
 selectedTermId,
 selectedWeekFilter,
 setSelectedCohortId,
 setSelectedProgramId,
 setSelectedTermId,
 setSelectedWeekFilter,
 setTargetShiftPreference,
 targetShiftPreference,
 terms,
 } = usePlanning();

 // کوهورت‌ها (ورودی‌ها) بر اساس رشتهٔ انتخاب‌شده فیلتر و جمع می‌شوند —
 // تا «جمع تعداد دانشجو» با فیلتر رشته و نیمسال ورود هم‌خوان شود.
 const visibleCohorts = useMemo(() => {
 const filtered = selectedProgramId > 0
 ? cohorts.filter(c => c.majorId == null || c.majorId === selectedProgramId)
 : cohorts;
 const map = new Map<string, typeof cohorts[number]>();
 for (const c of filtered) {
 const prev = map.get(c.id);
 if (prev) {
 prev.expectedStudents += c.expectedStudents;
 } else {
 map.set(c.id, { ...c });
 }
 }
 return [...map.values()];
 }, [cohorts, selectedProgramId]);

 return (
 <div className="space-y-4">
      <SubHeader
        titleLevel={1}
        printHidden={false}
        eyebrow={<span className="inline-flex flex-wrap items-center gap-2"><span className="px-2.5 py-0.5 rounded-full text-2xs font-bold bg-amber-100 text-amber-800">{isDeptScope ? 'کارتابل برنامه‌ریزی دپارتمان' : 'سامانه جامع نیمسال مجتمع دانشگاهی'}</span><span className="text-xs text-slate-500">{currentTerm?.title ?? 'نیمسال تعریف‌نشده'}</span><span className="text-3xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold">فاز: {PHASE_LABELS[currentPhase] ?? currentPhase}{isLoadingWorkspace ? ' — در حال بارگذاری…' : ''}</span></span>}
        title={<span className="flex items-center gap-2"><span aria-hidden="true">🗓️</span>{isDeptScope ? 'برنامه‌ریزی درسی هوشمند دپارتمان' : 'کارتابل یکپارچه برنامه‌ریزی درسی و نیمسال مجتمع مدیر گروه'}</span>}
        subtitle={isDeptScope ? 'داده‌ها فقط دپارتمان‌های تحت مدیریت شما را نشان می‌دهد — گذار فاز و تولید جلسات ترم در اختیار مدیر آموزش است.' : undefined}
        controls={<>
          {!isDeptScope && (
            <button
              onClick={() => setActiveMainTab('DEPT_ROOMS')}
              className="flex min-h-[44px] items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-extrabold text-xs shadow-md transition transform active:scale-95"
            >
              <span><span aria-hidden="true">🏛️</span> مدیریت سهمیهٔ سالن‌ها</span>
            </button>
          )}
          <button
            onClick={reloadWorkspace}
            disabled={isLoadingWorkspace}
            className="flex min-h-[44px] items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-extrabold text-xs sm:text-sm shadow-md transition transform active:scale-95 disabled:opacity-50"
          >
            <span>{isLoadingWorkspace ? <><span aria-hidden="true">{"⏳"}</span>{" در حال بازخوانی…"}</> : <><span aria-hidden="true">{"📥"}</span>{" بازخوانی کارتابل از سرور"}</>}</span>
          </button>
          <Link prefetch={false}
            href={isDeptScope ? '/group-manager' : '/admin/exams'}
            className="inline-flex min-h-[44px] items-center px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-700 to-indigo-800 hover:from-indigo-800 hover:to-indigo-900 text-white font-extrabold text-xs border border-indigo-500/50 flex items-center gap-1.5 shadow-md transition"
          >
            <span>{isDeptScope ? '← بازگشت به کارتابل مدیر گروه' : <><span aria-hidden="true">{"📝"}</span>{" ماژول مدیریت و تخصیص امتحانات ←"}</>}</span>
          </Link>
          {!isDeptScope && (
            <Link prefetch={false}
              href="/admin/curriculum"
              className="inline-flex min-h-[44px] items-center px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs transition"
            >
              <span aria-hidden="true">📚</span> چارت کلی دانشگاه
            </Link>
          )}
        </>}
      />

      {/* Global Context Bar */}
 <div className="card !p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 text-xs">
 <div>
 <label className="text-slate-600 font-bold block mb-1">۱. نیمسال تحصیلی:</label>
 <select
 value={selectedTermId}
 onChange={e => setSelectedTermId(Number(e.target.value))}
 className="w-full bg-white text-slate-800 border border-slate-300 rounded-lg px-2.5 py-2 font-bold focus:ring-2 focus:ring-amber-400"
 >
 {terms.map(t => (
 <option key={t.id} value={t.id}>{t.title}</option>
 ))}
 </select>
 </div>

 <div>
 <label className="text-slate-600 font-bold block mb-1">۲. رشته و گروه آموزشی:</label>
 <select
 value={selectedProgramId}
 onChange={e => setSelectedProgramId(Number(e.target.value))}
 className="w-full bg-white text-slate-800 border border-slate-300 rounded-lg px-2.5 py-2 font-bold focus:ring-2 focus:ring-amber-400"
 >
 {programs.map(p => (
 <option key={p.id} value={p.id}>{p.title} ({p.code}) — {(p as any).groupName ?? p.facultyName}</option>
 ))}
 </select>
 </div>

 <div>
 <label className="text-slate-600 font-bold block mb-1">۳. نیمسال ورود (دانشجویان در حال تحصیل):</label>
 <select
 value={selectedCohortId}
 onChange={e => setSelectedCohortId(e.target.value)}
 className="w-full bg-white text-slate-800 border border-slate-300 rounded-lg px-2.5 py-2 font-bold focus:ring-2 focus:ring-amber-400"
 >
 <option value="ALL">کلیه نیمسال‌های ورود</option>
 {visibleCohorts.map(c => (
 <option key={c.id} value={c.id}>{c.title} — {faNum(c.expectedStudents)} دانشجوی در حال تحصیل</option>
 ))}
 </select>
 {cohortOrdinal != null && (
 <p className="mt-1 text-3xs font-black text-amber-300">
 این ورودی الان در ترم {faNum(cohortOrdinal)} است — چارت به همان ترم محدود شد
 </p>
 )}
 {cohortOrdinal == null && selectedCohortId !== 'ALL' && effectiveSemester !== 'ALL' && (
 <p className="mt-1 text-3xs font-bold text-indigo-200">
 نمایش ترم {faNum(effectiveSemester === 'NONE' ? 0 : Number(effectiveSemester))} چارت
 </p>
 )}
 </div>

 <div>
 <label className="text-amber-300 font-bold block mb-1">۴. ترجیح شیفت زمانی:</label>
 <select
 value={targetShiftPreference}
 onChange={e => {
 const shift = e.target.value as ProgramShiftType;
 setTargetShiftPreference(shift);

 }}
 className="w-full bg-amber-500/20 text-amber-200 border border-amber-400/60 rounded-lg px-2.5 py-2 font-extrabold focus:ring-2 focus:ring-amber-400"
 >
 <option value="AFTERNOON_WORKING" className="bg-slate-900 text-white">🌆 شیفت عصر/شب (دانشجویان شاغل)</option>
 <option value="MORNING" className="bg-slate-900 text-white">☀️ شیفت صبح (دانشجویان تمام‌وقت)</option>
 <option value="FLEXIBLE" className="bg-slate-900 text-white">⚡ شناور و متوازن</option>
 <option value="COMPACT" disabled className="bg-slate-900 text-white">
 🗜️ فشرده ۲–۳ روز (ویژهٔ مدیرگروه) — از گام ۴
 </option>
 </select>
 <p className="mt-1 text-3xs font-bold text-amber-200/80">
 {faNum(AUTO_SCHEDULE_MODELS.length)} مدل چیدمان — همه در گام ۴
 </p>
 </div>

 <div>
 <label className="text-slate-600 font-bold block mb-1">۵. نمای هفته (زوج / فرد):</label>
 <div className="grid grid-cols-3 gap-1 bg-slate-900/90 p-1 rounded-lg border border-indigo-400/50">
 <button
 onClick={() => setSelectedWeekFilter('ALL_VIEW')}
 className={`py-1 rounded font-bold text-3xs transition ${
 selectedWeekFilter === 'ALL_VIEW' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
 }`}
 >
 کلیه
 </button>
 <button
 onClick={() => setSelectedWeekFilter('EVEN')}
 className={`py-1 rounded font-bold text-3xs transition ${
 selectedWeekFilter === 'EVEN' ? 'bg-cyan-600 text-white' : 'text-cyan-300 hover:text-white'
 }`}
 >
 
 زوج <span aria-hidden="true">🔷</span>
 </button>
 <button
 onClick={() => setSelectedWeekFilter('ODD')}
 className={`py-1 rounded font-bold text-3xs transition ${
 selectedWeekFilter === 'ODD' ? 'bg-amber-600 text-white' : 'text-amber-300 hover:text-white'
 }`}
 >
 
 فرد <span aria-hidden="true">🔶</span>
 </button>
 </div>
 </div>
 </div>

 </div>
 );
}
