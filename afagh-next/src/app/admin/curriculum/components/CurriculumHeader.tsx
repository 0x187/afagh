'use client';

// بنر + فیلتر درختی دانشکده ← گروه ← رشته + جستجوی رشته + دکمهٔ «نسخهٔ جدید»
import { useState } from 'react';
import { useCurriculum } from '../curriculum-context';
import { faNum } from '../curriculum-core';
import { termCountForDegree } from '@/lib/term-plan';
import PrintChartButton from './PrintChartButton';
import SyncRequisitesButton from './SyncRequisitesButton';
import SubHeader from '@/components/SubHeader';

export default function CurriculumHeader() {
 const {
 departments,
 deptFilter,
 faculties,
 facultyFilter,
 filteredMajors,
 majorVersions,
 majors,
 selectedMajorId,
 setDeptFilter,
 setDetail,
 setFacultyFilter,
 setModal,
 setSelectedMajorId,
 setSelectedVersionId,
 tracks,
 } = useCurriculum();

 // جستجوی رشته: هم با کد، هم نام، هم دانشکده/گروه/مقطع — بدون نیاز به اسکرول در سلکت
 const [majorQuery, setMajorQuery] = useState('');
 const q = majorQuery.trim();
 const shownMajors = q
 ? filteredMajors.filter(m => {
 const hay = `${m.code} ${m.name} ${m.degreeTitle ?? ''} ${m.facultyName ?? ''} ${m.departmentName ?? ''}`;
 return hay.includes(q) || hay.replace(/ي/g, 'ی').replace(/ك/g, 'ک').includes(q);
 })
 : filteredMajors;

 return (
 <>
 <SubHeader
  titleLevel={1}
  printHidden={false}
  eyebrow={(
   <div className="flex flex-wrap items-center gap-2">
    <span className="px-2.5 py-0.5 rounded-full text-2xs font-bold bg-amber-400 text-slate-950">ماژول برنامه درسی</span>
    <span className="text-xs text-slate-500 dark:text-slate-400">{faNum(majorVersions.length)} نسخه در {majors.find(m => m.id === selectedMajorId)?.name ?? '—'}</span>
   </div>
  )}
  title={<><span aria-hidden="true">📚</span> مدیریت نسخه‌بندی برنامه درسی (نظام حیاط مصوب)</>}
  controls={(
   <div className="flex flex-wrap items-center gap-2 print:hidden">
    <button
     onClick={() => setModal('NEW_VERSION')}
     className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 text-slate-950 font-extrabold text-xs shadow-md transition"
    >
     <span aria-hidden="true">➕</span> نسخه‌ی جدید
    </button>
    <PrintChartButton />
    <SyncRequisitesButton />
   </div>
  )}
 />

 <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900 print:hidden">
  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
   <div>
    <label className="text-slate-600 dark:text-slate-300 font-bold block mb-1">دانشکده:</label>
    <select
     value={facultyFilter}
     onChange={e => { setFacultyFilter(e.target.value); setDeptFilter(''); }}
     className="w-full min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
    >
     <option value="">همه دانشکده‌ها</option>
     {faculties.map(f => (
      <option key={f} value={f}>{f}</option>
     ))}
    </select>
   </div>
   <div>
    <label className="text-slate-600 dark:text-slate-300 font-bold block mb-1">گروه آموزشی:</label>
    <select
     value={deptFilter}
     onChange={e => setDeptFilter(e.target.value)}
     className="w-full min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
    >
     <option value="">همه گروه‌ها</option>
     {departments.map(d => (
      <option key={d} value={d}>{d}</option>
     ))}
    </select>
   </div>
   <div>
    <label className="text-slate-600 dark:text-slate-300 font-bold block mb-1">رشته / مقطع {shownMajors.length !== majors.length ? `(${faNum(shownMajors.length)} از ${faNum(majors.length)})` : `(${faNum(majors.length)})`}:</label>
    <input
     value={majorQuery}
     onChange={e => setMajorQuery(e.target.value)}
     placeholder="جستجوی رشته: کد، نام، دانشکده یا گروه…"
     className="mb-1 w-full min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-2xs font-bold text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
    />
    <select
     value={selectedMajorId}
     onChange={e => { setSelectedMajorId(Number(e.target.value)); setSelectedVersionId(null); setDetail(null); }}
     className="w-full min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
    >
     {shownMajors.map(m => (
      <option key={m.id} value={m.id}>
       {m.code} — {m.name} — {m.degreeTitle ?? '—'}{m.facultyName ? ` (${m.facultyName}${m.departmentName ? ` / ${m.departmentName}` : ''})` : ''}
      </option>
     ))}
     {shownMajors.length === 0 && <option value={selectedMajorId}>— رشته‌ای با «{q}» یافت نشد —</option>}
    </select>
   </div>
  </div>
  <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
   <div>
    {(() => { const m = majors.find(x => x.id === selectedMajorId); if (!m) return null; return (
     <p className="text-3xs text-slate-500 dark:text-slate-400 font-bold leading-relaxed">
      کد {m.code} · {m.facultyName ?? '—'} · {m.departmentName ?? '—'} · {m.degreeTitle ?? '—'}
      {m.degreeIsGraduate === 1 ? ' (تکمیلی)' : ''} · نرمال {faNum(termCountForDegree({ termCount: m.degreeTermCount, code: m.degreeCode, title: m.degreeTitle }))} ترم
      {' '}· {faNum(m.minUnits ?? 0)} واحد الزامی
      {m.tracks && m.tracks.length > 0 ? ` · گرایش: ${m.tracks.join('، ')}` : ''}
     </p>
    ); })()}
   </div>
   <div className="sm:col-span-2 flex items-end">
    <p className="text-2xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800 rounded-xl p-3 border border-slate-200 dark:border-slate-700">
     هر تغییر پس از تصویب فقط با <b>نسخه‌ی جدید (R1, R2,…)</b> انجام می‌شود؛ نسخه‌ی تصویب‌شده قفلِ دائمی نمی‌شود.
     وضعیت هر نسخه و «چارت‌گذاری اعتبارسنجی» (CheckResult) مسلماً از مصوبِ والدِ خوانده می‌شود.
    </p>
   </div>
  </div>
 </div>
 </>
 );
}
