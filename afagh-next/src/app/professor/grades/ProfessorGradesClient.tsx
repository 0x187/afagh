'use client';

/**
 * ProfessorGradesClient — پوستهٔ اصلی (Orchestrator) ماژول نمرات استاد
 *
 * طبق نقشهٔ جراحی معماری (گام ۱ Component Splitting): این فایل فقط نگه‌دارندهٔ
 * تب‌ها و توزیع‌کنندهٔ داده‌هاست؛ منطق انتقال‌های وضعیت در gradesReducer.ts و
 * قواعد ریاضی در grades-core.ts (قابل Unit Test) و اکشن‌های سرور در actions.ts
 * قرار دارند. هر تب فقط مسئول رندر منطق خودش است:
 *
 *   /components/RosterTab.tsx      — جدول ورود نمرات (useOptimistic + Server Action)
 *   /components/RubricTab.tsx      — تنظیمات بارم‌بندی و سهم‌ها
 *   /components/AppealsTab.tsx     — کارتابل رسیدگی به اعتراضات
 *   /components/AnalyticsTab.tsx   — تحلیل آماری
 *   /components/CertificateTab.tsx — صورت‌جلسهٔ رسمی و بایگانی
 */
import React, { useEffect, useReducer } from 'react';
import type { GradeAppealItem, GradeTabType, GradingCourseOffering } from './types';
import { faNum } from './types';
import { gradesReducer, initialGradesState, flashToast } from './gradesReducer';
import { isOfferingFinalized } from './grades-core';
import { requestFinalizeOtpAction } from './actions';
import RosterTab from './components/RosterTab';
import RubricTab from './components/RubricTab';
import AppealsTab from './components/AppealsTab';
import AnalyticsTab from './components/AnalyticsTab';
import CertificateTab from './components/CertificateTab';

export type { GradingCourseOffering, RubricWeights, StudentGradeItem, GradeAppealItem } from './types';

interface Props {
  professor: {
    id: number;
    name: string;
    staffCode: string;
    universityTitle: string;
    universityLogoUrl?: string | null;
  };
  termTitle: string;
  initialOfferings: GradingCourseOffering[];
  defaultOfferingId?: number;
}

const TAB_DEFS: { key: GradeTabType; label: string; icon: string }[] = [
  { key: 'ROSTER', label: 'ورود نمرات', icon: '📝' },
  { key: 'RUBRIC', label: 'بارم‌بندی', icon: '⚖️' },
  { key: 'APPEALS', label: 'اعتراضات', icon: '📩' },
  { key: 'ANALYTICS', label: 'تحلیل آماری', icon: '📊' },
  { key: 'CERTIFICATE', label: 'صورت‌جلسه و بایگانی', icon: '📜' },
];

export default function ProfessorGradesClient({
  professor,
  termTitle,
  initialOfferings,
  defaultOfferingId,
}: Props) {
  const [state, dispatch] = useReducer(
    gradesReducer,
    initialOfferings,
    (offerings) => initialGradesState(offerings, defaultOfferingId)
  );

  const currentOffering = state.offerings.find(o => o.id === state.selectedOfferingId) || state.offerings[0];
  const isOfferingFullyFinalized = isOfferingFinalized(currentOffering);
  const coTaught = !!currentOffering?.isCoTaught && !!currentOffering?.coTaughtDetails;

  // زمان «ذخیرهٔ خودکار» از پاسخ واقعی سرور (saveGradeAction) به‌روز می‌شود — نه تایمر محلی

  /** سازوکار «مشاهدهٔ اعتراض از جدول» — انتقال به تب اعتراضات */
  const openAppealFromRoster = (_appeal: GradeAppealItem) => {
    dispatch({ type: 'SET_TAB', payload: 'APPEALS' });
  };

  /** درخواست کد OTP هنگام باز شدن مودال قفل — نتیجه (کد دمو) به مودال بازمی‌گردد */
  const requestOtp = async (offeringId: number, memberOfferingIds?: number[]) => {
    try {
      const res = await requestFinalizeOtpAction({ ok: true } as any, { offeringId, memberOfferingIds });
      return { ok: res.ok, demoOtp: res.demoOtp, error: res.error };
    } catch {
      return { ok: false, error: 'خطا در درخواست کد تأیید.' };
    }
  };

  if (!currentOffering) {
    return <div className="card text-center p-8 text-slate-600 font-bold">درسی برای این نیمسال یافت نشد.</div>;
  }

  return (
    <div className="space-y-4" dir="rtl">
      {/* انتخاب درس فعال — سربرگ اصلی در صفحهٔ والد */}
      <div className="card flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-2xs font-bold text-slate-500">{termTitle || 'نیمسال تعیین نشده'} · کد پرسنلی {professor.staffCode}</p>
          <p className="mt-1 text-xs font-bold text-slate-700 dark:text-slate-200">تعداد دروس این نیمسال: {faNum(state.offerings.length)}</p>
        </div>
        <div className="w-full sm:w-72">
          <label className="mb-1.5 block text-2xs font-bold text-slate-600 dark:text-slate-300">درس فعال</label>
          <select
            value={currentOffering.id}
            onChange={e => dispatch({ type: 'SET_OFFERING', payload: Number(e.target.value) })}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/35 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          >
            {state.offerings.map(o => (
              <option key={o.id} value={o.id}>
                {o.title} (گروه {o.groupNumber}) — {o.isCoTaught ? 'مشترک' : 'تک‌استادی'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* سوییچ نقش در درس مشترک */}
      {coTaught && currentOffering.coTaughtDetails && (
        <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-black text-slate-700">
            
            <span aria-hidden="true">🔗</span> درس به‌صورت مشترک برگزار می‌شود:
            <span className="text-indigo-800"> {currentOffering.coTaughtDetails.theoryProfName} </span>
            (تئوری، سهم {faNum(currentOffering.coTaughtDetails.theoryWeightRatio * 100)}٪)
            و
            <span className="text-purple-800"> {currentOffering.coTaughtDetails.labProfName} </span>
            (عملی، سهم {faNum(currentOffering.coTaughtDetails.labWeightRatio * 100)}٪)
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => dispatch({ type: 'SWITCH_CO_ROLE', payload: 'THEORY' })}
              className={`px-3 py-1.5 rounded-xl text-2xs font-black transition ${currentOffering.coTaughtDetails.currentProfRole === 'THEORY' ? 'bg-indigo-900 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              دیدگاه تئوری
            </button>
            <button
              onClick={() => dispatch({ type: 'SWITCH_CO_ROLE', payload: 'LAB' })}
              className={`px-3 py-1.5 rounded-xl text-2xs font-black transition ${currentOffering.coTaughtDetails.currentProfRole === 'LAB' ? 'bg-purple-800 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              دیدگاه عملی
            </button>
          </div>
        </div>
      )}

      {/* نوار تب‌ها */}
      <div className="flex flex-wrap gap-2">
        {TAB_DEFS.map(tab => {
          const active = state.activeTab === tab.key;
          if (tab.key === 'RUBRIC' && coTaught) return null;
          return (
            <button
              key={tab.key}
              onClick={() => dispatch({ type: 'SET_TAB', payload: tab.key })}
              className={`px-3.5 py-2 rounded-xl text-xs font-black transition flex items-center gap-1.5 ${
                active
                  ? tab.key === 'CERTIFICATE'
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-indigo-900 text-white shadow-sm'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* بدنهٔ تب‌ها */}
      {state.activeTab === 'ROSTER' && (
        <RosterTab
          offering={currentOffering}
          termTitle={termTitle}
          lastAutoSaveTime={state.lastAutoSaveTime}
          onRequestFinalizeOtp={() => requestOtp(currentOffering.id, currentOffering.memberOfferingIds)}
          dispatch={dispatch}
        />
      )}

      {state.activeTab === 'RUBRIC' && !coTaught && (
        <RubricTab offering={currentOffering} dispatch={dispatch} />
      )}

      {state.activeTab === 'APPEALS' && (
        <AppealsTab offering={currentOffering} dispatch={dispatch} onOpenAppeal={openAppealFromRoster} />
      )}

      {state.activeTab === 'ANALYTICS' && <AnalyticsTab offering={currentOffering} />}

      {state.activeTab === 'CERTIFICATE' && (
        <CertificateTab
          offering={currentOffering}
          termTitle={termTitle}
          professorName={professor.name}
          universityTitle={professor.universityTitle}
          universityLogoUrl={professor.universityLogoUrl ?? null}
          dispatch={dispatch}
        />
      )}

      {/* Toast */}
      {state.toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md bg-slate-950 text-white rounded-2xl px-5 py-3.5 shadow-2xl text-xs font-black leading-6 animate-pulse">
          {state.toastMessage}
        </div>
      )}
    </div>
  );
}
