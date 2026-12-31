'use client';

// گام ۴: گذار فاز، تأمین گروه و پیشنهاد هوشمند موتور
import { useState } from 'react';
import SubHeader from '@/components/SubHeader';
import { usePlanning } from '../PlanningProvider';
import { faNum, DAY_NAMES, PHASE_LABELS, AUTO_SCHEDULE_MODELS } from '../planning-core';
import { allocateRoomQuotasAction } from '../actions';

export default function SmartAssignTab() {
 const [allocatingRooms, setAllocatingRooms] = useState(false);
 const [roomMsg, setRoomMsg] = useState<string | null>(null);
 // پیش‌نمایش بازشدهٔ کدام مدل (ردیف‌های نمونه)
 const [expandedModelId, setExpandedModelId] = useState<string | null>(null);
 const {
 initial,
 courseDemands,
 currentPhase,
 currentRealScenario,
 currentScenario,
 displayedDemands,
 displayedScenarioOfferings,
 generatedTermSessionsCount,
 handlePhaseTransition,
 handleRunHealth,
 handleSuggestForDemand,
 handleSupplyFromSuggestion,
 hardConflictCount,
 health,
 healthLoading,
 isDeptScope,
 ownedDeptId,
 phaseBusy,
 reloadWorkspace,
 selectedTermId,
 setActiveMainTab,
 setOwnedDeptId,
 suggestLoading,
 suggestedDemandId,
 suggestions,
 supplying,
 teachingSlots,
 // گام ۴ — ۴ مدل چیدمان
 applyingModelId,
 compactModelAllowed,
 handleApplyModel,
 loadingPreviews,
 loadModelPreviews,
 modelPreviews,
 } = usePlanning();

 return (
 <div className="space-y-5">
 <SubHeader
  titleLevel={1}
  printHidden={false}
  title={<><span aria-hidden="true">🧠</span> پیشنهاد هوشمند موتور زمان‌بندی (واقعی — روی سرور)</>}
  subtitle={<>اسلات‌های پیشنهادی از روی <b>درٔ دسترس بودنِ اعلام‌شدهٔ استاد</b> (پنل استاد)، <b>اشغال واقعی سالن‌ها</b>، <b>زونینگ دانشکده</b> و <b>تناسب ظرفیت</b> محاسبه می‌شوند. ثبت هر پیشنهاد = درج واقعی offering + schedule + استاد در پایگاه داده (تراکنشی + قفل + audit).</>}
  controls={(
   <div className="flex items-center gap-2">
    <button
     onClick={() => handleSuggestForDemand(suggestedDemandId ?? displayedDemands[0]?.id ?? 0)}
     disabled={suggestLoading || !displayedDemands.length}
     className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow transition hover:bg-amber-600 disabled:opacity-50"
    >
     <span>{suggestLoading ? <><span aria-hidden="true">{"⏳"}</span>{" در حال محاسبه…"}</> : <><span aria-hidden="true">{"⚡"}</span>{" دریافت پیشنهاد موتور"}</>}</span>
    </button>
    <button
     onClick={handleRunHealth}
     disabled={healthLoading || !selectedTermId}
     className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
    >
     <span>{healthLoading ? <><span aria-hidden="true">{"⏳"}</span>{" …"}</> : <><span aria-hidden="true">{"🩺"}</span>{" عارضه‌یابی برنامه (Health)"}</>}</span>
    </button>
   </div>
  )}
 />

 {/* ماشین فاز‌ها — گذار واقعی (گیت انتشار در سرور) */}
 <div className="card space-y-3">
 <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
 <div className="flex items-center gap-2 text-xs flex-wrap">
 <span className="font-bold text-slate-700 dark:text-slate-200">ماشین فاز برنامه‌ریزی:</span>
 {(['SUPPLY', 'ALLOCATION', 'REVIEW', 'PUBLISHED'] as const).map(ph => (
 <span key={ph}
 className={`px-2.5 py-1 rounded-full font-extrabold text-2xs border ${
 currentPhase === ph
 ? 'bg-amber-400 text-slate-950 border-amber-300'
 : 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
 }`}
 >
 {PHASE_LABELS[ph] ?? ph}
 </span>
 ))}
 </div>
 <div className="flex items-center gap-2 flex-wrap">
 <span className="text-2xs text-slate-600 font-bold dark:text-slate-300">
 تداخل سخت فعلی: {faNum(hardConflictCount)} — انتشار فقط بدون قید سخت
 </span>
 {isDeptScope ? (
 <span className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-2xs font-bold text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200">
 
 <span aria-hidden="true">🔒</span> گذار فاز در اختیار مدیر آموزش است
 </span>
 ) : (
 <>
 {currentPhase === 'SUPPLY' && (
 <button onClick={() => handlePhaseTransition('ALLOCATION')} disabled={phaseBusy}
 className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold disabled:opacity-50">
 {phaseBusy ? '…' : 'تأیید تأمین ← تخصیص'}
 </button>
 )}
 {currentPhase === 'ALLOCATION' && (
 <button onClick={() => handlePhaseTransition('REVIEW')} disabled={phaseBusy}
 className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold disabled:opacity-50">
 {phaseBusy ? '…' : 'تأیید تخصیص ← بازبینی کارشناس'}
 </button>
 )}
 {currentPhase === 'REVIEW' && (
 <button onClick={() => handlePhaseTransition('PUBLISHED')} disabled={phaseBusy}
 className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-extrabold disabled:opacity-50"
 title={hardConflictCount > 0 ? 'ابتدا تداخل‌های سخت را رفع کنید' : ''}
 >
 {phaseBusy ? '…' : <><span aria-hidden="true">{"🚀"}</span>{" انتشار برنامهٔ نهایی"}</>}
 </button>
 )}
 </>
 )}
 </div>
 </div>

 {/* گزارش سلامت (در صورت اجرا) */}
 {health && (
 <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-2xs text-emerald-900 space-y-1 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200">
 <b>گزارش سلامت ترم (واقعی):</b>
 <div>• تداخل‌های پنهان استاد/سالن: {faNum(health.hiddenConflicts.length)}</div>
 <div>• عرضه در برابر تقاضا (گروه‌های کم‌عرضه): {faNum((health.supplyVsDemand ?? []).filter(x => (x.gap ?? 0) > 0).length)}</div>
 <div>• کلاس‌های مشترک بدون تخصیص: {faNum(health.unallocatedShared.length)}</div>
 <div>• سالن‌های با بهره‌وری کمتر از ۵۰٪: {faNum((health.roomShiftUsage ?? []).filter(x => x.utilization < 0.5).length)}</div>
 <div className={health.examConflicts?.hard?.length ? 'text-rose-700 font-black dark:text-rose-300' : ''}>
 • تداخل قطعی امتحانی: {faNum(health.examConflicts?.hard?.length ?? 0)}
 {(health.examConflicts?.soft?.length ?? 0) > 0 && ` · همان‌روز (نرم): ${faNum(health.examConflicts.soft.length)}`}
 </div>
 <div className={(health.fragmentedProfessorDays?.length ?? 0) > 0 ? 'text-amber-700 font-black dark:text-amber-300' : ''}>
 • روز‌های استاد با ساعت خالی: {faNum(health.fragmentedProfessorDays?.length ?? 0)}
 {(health.fragmentedProfessorDays?.length ?? 0) > 0 && ` (بیشترین ${faNum(health.fragmentedProfessorDays[0].gaps)} ساعت)`}
 </div>
 {(health.examConflicts?.hard?.length ?? 0) > 0 && (
 <div className="mt-1 space-y-0.5 border-t border-rose-200 pt-1 dark:border-rose-800">
 {health.examConflicts.hard.slice(0, 3).map((c, i) => (
 <div key={`${c.a}-${c.b}-${i}`} className="text-3xs text-rose-800 dark:text-rose-200">— {c.message}</div>
 ))}
 </div>
 )}
 </div>
 )}
 </div>

 {/* انتخاب درس برای پیشنهاد */}
 <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 space-y-3">
 <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
 <div className="flex-1">
 <label className="text-xs font-extrabold text-slate-700 block mb-1.5">درس متقاضی (از ارائه‌های واقعی ترم):</label>
 <select
 value={suggestedDemandId ?? ''}
 onChange={e => handleSuggestForDemand(Number(e.target.value))}
 className="w-full border-2 border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold bg-white focus:border-indigo-600"
 >
 <option value="" disabled>— انتخاب درس —</option>
 {displayedDemands.map(d => (
 <option key={d.id} value={d.id}>
 {d.code} — {d.title} (گروه {faNum(d.groupNumber)} — ظرفیت {faNum(d.capacity)}) {d.preferredProfId ? '' : '⚠ بدون استاد'}
 </option>
 ))}
 </select>
 </div>
 <div className="w-full sm:w-72">
 <label className="text-xs font-extrabold text-slate-700 block mb-1.5">گروه سازنده (ownerDepartmentId — پیش‌فرض: گروه درس):</label>
 <select
 value={ownedDeptId}
 onChange={e => setOwnedDeptId(Number(e.target.value))}
 className="w-full border-2 border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold bg-white focus:border-indigo-600"
 >
 {initial.departments.map(dep => (
 <option key={dep.id} value={dep.id}>{dep.name}</option>
 ))}
 </select>
 </div>
 </div>

 {/* پیشنهادهای موتور */}
 {suggestLoading ? (
 <div className="text-center py-8 text-xs font-bold text-slate-500"><span aria-hidden="true">⏳</span> موتور در حال محاسبهٔ اسلات‌های ممکن است…</div>
 ) : suggestions.length === 0 ? (
 <div className="text-center py-8 text-xs font-bold text-slate-500 space-y-1">
 <div><span aria-hidden="true">📭</span> هنوز پیشنهادی محاسبه نشده است.</div>
 <div className="text-3xs text-slate-400">یک درس انتخاب کنید؛ اگر استاد درٔ دسترس بودن اعلام نکرده باشد، موتور صادقانه هیچ پیشنهادی برمی‌گرداند.</div>
 </div>
 ) : (
 <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
 {suggestions.map((slot, idx) => {
 const d = courseDemands.find(x => x.id === suggestedDemandId);
 return (
 <div key={idx} className="border-2 border-indigo-100 rounded-2xl p-3.5 bg-gradient-to-br from-indigo-50/60 to-white space-y-2">
 <div className="flex items-center justify-between">
 <span className="text-xs font-extrabold text-indigo-900">
 {DAY_NAMES[slot.dayOfWeek] ?? '—'} — {slot.startTime} تا {slot.endTime}
 </span>
 <span className="text-3xs font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
 امتیاز {faNum(slot.score)}
 </span>
 </div>
 <div className="text-2xs text-slate-600 font-bold">
 
 <span aria-hidden="true">🏫</span> {slot.classroomName} (ظرفیت {faNum(slot.classroomCapacity)})
 </div>
 <div className="flex flex-wrap gap-1">
 {slot.reasons.map((r, i) => (
 <span key={i} className="text-3xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold">{r}</span>
 ))}
 </div>
 <button
 onClick={() => d && handleSupplyFromSuggestion(d, slot)}
 disabled={supplying || !d?.preferredProfId}
 className="w-full py-2 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white font-extrabold text-xs shadow disabled:opacity-40"
 >
 {supplying ? <><span aria-hidden="true">{"⏳"}</span>{" در حال ثبت در سرور…"}</> : <><span aria-hidden="true">{"📦"}</span>{" عرضهٔ گروه از این پیشنهاد (درج واقعی در DB)"}</>}
 </button>
 </div>
 );
 })}
 </div>
 )}
 </div>

 {/* ═══ گام ۴: ۴ مدل چیدمان — پیش‌نمایش واقعی + اعمال از مسیر موجود ═══ */}
 <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5 space-y-3">
 <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
 <div>
 <h3 className="font-extrabold text-slate-900 text-base">
 
 <span aria-hidden="true">🧩</span> مدل‌های چیدمان هوشمند ({faNum(AUTO_SCHEDULE_MODELS.length)} مدل)
 </h3>
 <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
 هر مدل یک‌بار روی <b>ارائه‌های واقعیِ همین ترم</b> در سرور اجرا می‌شود؛ اعداد کارت‌ها از همان اجرا
 می‌آیند (نه تخمین). «اعمال» از همان مسیر تأمین گروه عبور می‌کند و گاردهای فاز، قفل، ظرفیت و تکرار سر جای‌شان‌اند.
 </p>
 </div>
 <button
 type="button"
 onClick={() => loadModelPreviews()}
 disabled={loadingPreviews || !selectedTermId}
 className="px-4 py-2 rounded-xl bg-indigo-900 hover:bg-indigo-950 text-white text-xs font-extrabold shadow disabled:opacity-50 shrink-0"
 >
 {loadingPreviews ? <><span aria-hidden="true">{"⏳"}</span>{" در حال محاسبهٔ ۴ مدل…"}</> : <><span aria-hidden="true">{"🔄"}</span>{" پیش‌نمایش هر ۴ مدل"}</>}
 </button>
 </div>

 <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
 {AUTO_SCHEDULE_MODELS.map(model => {
 const preview = modelPreviews.find(p => p.id === model.id);
 const locked = model.id === 'COMPACT' && !compactModelAllowed;
 const isExpanded = expandedModelId === model.id;
 const isCompact = model.id === 'COMPACT';
 return (
 <div
 key={model.id}
 className={`rounded-2xl border-2 p-3.5 space-y-2.5 ${
 isCompact ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200 bg-slate-50/40'
 } ${locked ? 'opacity-80' : ''}`}
 >
 <div className="flex items-start justify-between gap-2">
 <div className="text-xs font-extrabold text-slate-900 leading-relaxed">{model.label}</div>
 {locked && <span className="text-sm" title="فقط مدیرگروه / مدیر آموزش"><span aria-hidden="true">🔒</span></span>}
 </div>
 <p className="text-3xs text-slate-500 font-bold leading-relaxed">{model.hint}</p>

 <div className="grid grid-cols-2 gap-1.5">
 {[
 { k: 'روز‌های هفته', v: preview ? faNum(preview.days) : '—', danger: false },
 { k: 'جلسات', v: preview ? faNum(preview.sessions) : '—', danger: false },
 { k: 'تداخل سخت', v: preview ? faNum(preview.conflicts) : '—', danger: (preview?.conflicts ?? 0) > 0 },
 { k: 'تناسب استاد', v: preview ? `${faNum(preview.profFit)}٪` : '—', danger: false },
 { k: 'تناسب سالن', v: preview ? `${faNum(preview.roomFit)}٪` : '—', danger: false },
 ].map(chip => (
 <span
 key={chip.k}
 className={`px-1.5 py-1 rounded-lg text-3xs font-extrabold text-center border ${
 chip.danger ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-white text-slate-600 border-slate-200'
 }`}
 >
 {chip.k}: {chip.v}
 </span>
 ))}
 </div>

 {locked ? (
 <div className="rounded-lg bg-amber-100/70 border border-amber-200 p-2 text-3xs font-bold text-amber-900 leading-relaxed">
 این مدل ویژهٔ <b>مدیرگروه / مدیر آموزش</b> است؛ برای شما فقط قابل مشاهده است. چیدمان فشرده
 ۲–۳ روزه با همین حساب شما قابل اعمال نیست.
 </div>
 ) : (
 <div className="flex items-center gap-1.5">
 <button
 type="button"
 onClick={() => {
 setExpandedModelId(isExpanded ? null : model.id);
 if (!preview) loadModelPreviews();
 }}
 disabled={loadingPreviews && !preview}
 className="flex-1 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-extrabold text-3xs disabled:opacity-50"
 >
 {isExpanded ? 'بستن پیش‌نمایش' : 'پیش‌نمایش'}
 </button>
 <button
 type="button"
 onClick={() => handleApplyModel(model.id)}
 disabled={!!applyingModelId || !preview || preview.sessions === 0}
 className="flex-1 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-3xs disabled:opacity-40"
 title={!preview ? 'ابتدا پیش‌نمایش بگیرید' : preview.sessions === 0 ? 'موتور برای این مدل جلسه‌ای نیافت' : ''}
 >
 {applyingModelId === model.id ? <><span aria-hidden="true">{"⏳"}</span>{" در حال ثبت…"}</> : 'اعمال'}
 </button>
 </div>
 )}

 {isExpanded && !locked && (
 <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-1">
 {!preview ? (
 <div className="text-3xs text-slate-400 font-bold text-center py-1">در حال محاسبه…</div>
 ) : preview.sample.length === 0 ? (
 <div className="text-3xs text-slate-400 font-bold text-center py-1">جلسه‌ای جای نگرفت.</div>
 ) : (
 preview.sample.map((s, i) => (
 <div key={i} className="text-3xs text-slate-600 font-bold flex items-center justify-between gap-1">
 <span className="truncate">
  {s.dayOfWeek != null ? (DAY_NAMES[s.dayOfWeek] ?? '—') : '—'} · {s.startTime}–{s.endTime}
 </span>
 <span className="text-slate-400 truncate">{s.courseTitle} (گروه {faNum(s.groupNumber)})</span>
 </div>
 ))
 )}
 </div>
 )}
 </div>
 );
 })}
 </div>
 <p className="text-3xs text-slate-400 font-bold">
 «تناسب استاد» = درصد جلساتِ داخل پنجرهٔ ترجیحی استاد · «تناسب سالن» = درصد جلسات با مازاد ظرفیت ۰ تا ۴۰ نفر ·
 تعداد روز‌ها/جلسات/تداخل‌ها شمارشِ واقعیِ همان اجراست.
 </p>
 </div>

 {/* وضعیت واقعی برنامه — KPI محاسبه‌شده از DB */}
 <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
 <div className="rounded-2xl p-4 border-2 border-slate-200 bg-white shadow-sm">
 <div className="text-3xs text-slate-400 font-bold">کلاس‌های مصوب</div>
 <div className="text-xl font-extrabold text-slate-900">{faNum(currentRealScenario.offerings.length)}</div>
 </div>
 <div className="rounded-2xl p-4 border-2 border-slate-200 bg-white shadow-sm">
 <div className="text-3xs text-slate-400 font-bold">جلسات تولیدشده</div>
 <div className="text-xl font-extrabold text-slate-900">{faNum(generatedTermSessionsCount)}</div>
 </div>
 <div className="rounded-2xl p-4 border-2 border-slate-200 bg-white shadow-sm">
 <div className="text-3xs text-slate-400 font-bold">تداخل سخت فعلی</div>
 <div className={`text-xl font-extrabold ${hardConflictCount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{faNum(hardConflictCount)}</div>
 </div>
 <div className="rounded-2xl p-4 border-2 border-slate-200 bg-white shadow-sm">
 <div className="text-3xs text-slate-400 font-bold">سالن‌های دارای سهمیه</div>
 <div className="text-xl font-extrabold text-slate-900">{faNum(initial.allocatedRoomIds.length)} / {faNum(initial.classrooms.length)}</div>
 <button
 type="button"
 onClick={() => setActiveMainTab('DEPT_ROOMS')}
 className="mt-1 px-3 py-1 rounded-lg bg-indigo-900 hover:bg-indigo-950 text-white font-extrabold text-3xs shadow"
 >
 
 <span aria-hidden="true">🏛️</span> مدیریت سهمیهٔ سالن‌ها
 </button>
 </div>
 </div>

 {/* جدول هفتگی برنامهٔ مصوب */}
 <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
 <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
 <div>
 <h3 className="font-extrabold text-slate-900 text-base">
 جدول هفتگی: {currentScenario.title}
 </h3>
 <p className="text-xs text-slate-500 mt-0.5">{currentScenario.description}</p>
 </div>
 <button
 onClick={() => setActiveMainTab('APPROVED')}
 className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-xs shadow-md flex items-center gap-1.5 transition"
 >
 <span><span aria-hidden="true">📋</span> رفتن به گام ۶ (برنامهٔ مصوب و ثبت نهایی)</span>
 </button>
 </div>

 <div className="overflow-x-auto">
 <table className="w-full border-collapse text-xs rt rt--scroll">
 <caption className="sr-only">جدول هفتگی تخصیص</caption>
 <thead>
 <tr className="bg-slate-900 text-white text-center">
 <th scope="col" className="p-3 border border-slate-800 w-28 font-extrabold">روز هفته</th>
 {teachingSlots.map(slot => (
 <th scope="col" key={slot.id} className="p-3 border border-slate-800 font-extrabold">
 <div>{slot.label}</div>
 <div className="text-3xs text-slate-300 font-normal mt-0.5">{slot.startTime} تا {slot.endTime}</div>
 </th>
 ))}
 </tr>
 </thead>
 <tbody>
 {DAY_NAMES.map((dayName, dayIdx) => (
 <tr key={dayIdx} className={dayIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
 <td className="p-3 border border-slate-200 font-extrabold text-center bg-slate-100 text-slate-900">
 {dayName}
 </td>
 {teachingSlots.map(slot => {
 const matchingOfferings = displayedScenarioOfferings.filter(o =>
 o.classSchedules.some(cs =>
 cs.dayOfWeek === dayIdx &&
 cs.startTime !== '' &&
 cs.startTime >= slot.startTime &&
 cs.startTime < slot.endTime
 )
 );
 return (
 <td
 key={slot.id}
 className={`p-2 border border-slate-200 align-top min-w-[200px] h-24 ${
 matchingOfferings.length === 0 ? 'bg-slate-50/30' : ''
 }`}
 >
 {matchingOfferings.length === 0 ? (
 <span className="text-3xs text-slate-300 flex items-center justify-center h-full">
  — خالی —
 </span>
 ) : (
 <div className="space-y-1.5">
  {matchingOfferings.map(offering => {
  const schedule = offering.classSchedules.find(cs =>
  cs.dayOfWeek === dayIdx && cs.startTime >= slot.startTime && cs.startTime < slot.endTime
  )!;
  return (
  <div
  key={offering.id}
  className="rounded-lg bg-indigo-50 border border-indigo-200 p-2 text-3xs space-y-0.5"
  >
  <div className="font-extrabold text-indigo-900">{offering.code} — {offering.title}</div>
  <div className="text-slate-600 font-bold">
  گروه {faNum(offering.groupNumber)} · {offering.professorName} · {schedule.roomName}
  </div>
  <div className="text-slate-400 font-mono">{schedule.startTime} تا {schedule.endTime}</div>
  </div>
  );
  })}
 </div>
 )}
 </td>
 );
 })}
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </div>
 </div>
 );
}
