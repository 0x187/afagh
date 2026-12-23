'use client';

import { useState, useTransition } from 'react';
import { assignRequestTargetAction } from './actions';

interface RequestTargetAssignerProps {
  requestId: number;
  currentTargets?: {
    targetMajorId?: number | null;
    targetDegreeLevel?: string | null;
    targetField?: string | null;
    targetGroup?: string | null;
    targetAcademicStatus?: string | null;
  };
  majors?: Array<{ id: number; name: string; majorCode?: string }>;
}

const DEGREE_LEVELS = [
  { value: 'BS', label: 'کارشناسی' },
  { value: 'MS', label: 'کارشناسی ارشد' },
  { value: 'PhD', label: 'دکتری' },
  { value: 'DIPLOMA', label: 'دیپلم' },
  { value: 'ASSOCIATE', label: 'کاردانی' },
];

const ACADEMIC_STATUSES = [
  { value: 'active', label: 'در حال تحصیل' },
  { value: 'graduated', label: 'فارغ‌التحصیل' },
  { value: 'suspended', label: 'معلق' },
  { value: 'withdrawn', label: 'انصرافی' },
  { value: 'expelled', label: 'اخراجی' },
];

export default function RequestTargetAssigner({ requestId, currentTargets, majors }: RequestTargetAssignerProps) {
  const [isPending, startTransition] = useTransition();
  const [isOpen, setIsOpen] = useState(false);
  const [targetMajorId, setTargetMajorId] = useState<number | ''>(currentTargets?.targetMajorId ?? '');
  const [targetDegreeLevel, setTargetDegreeLevel] = useState(currentTargets?.targetDegreeLevel ?? '');
  const [targetField, setTargetField] = useState(currentTargets?.targetField ?? '');
  const [targetGroup, setTargetGroup] = useState(currentTargets?.targetGroup ?? '');
  const [targetAcademicStatus, setTargetAcademicStatus] = useState(currentTargets?.targetAcademicStatus ?? '');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const hasAnyTarget = !!(
    currentTargets?.targetMajorId ||
    currentTargets?.targetDegreeLevel ||
    currentTargets?.targetField ||
    currentTargets?.targetGroup ||
    currentTargets?.targetAcademicStatus
  );

  function handleSave() {
    startTransition(async () => {
      const result = await assignRequestTargetAction(requestId, {
        targetMajorId: targetMajorId === '' ? null : Number(targetMajorId),
        targetDegreeLevel: targetDegreeLevel || null,
        targetField: targetField || null,
        targetGroup: targetGroup || null,
        targetAcademicStatus: targetAcademicStatus || null,
      });
      if (result.ok) {
        setMessage({ type: 'success', text: result.message || 'هدف با موفقیت تخصیص یافت.' });
        setTimeout(() => setIsOpen(false), 1500);
      } else {
        setMessage({ type: 'error', text: result.error || 'خطا در تخصیص هدف.' });
      }
    });
  }

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        className={`text-xs px-2 py-1 rounded-md border transition-colors ${
          hasAnyTarget
            ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
        }`}
      >
        {hasAnyTarget ? <><span aria-hidden="true">{"🎯"}</span>{" تخصیص هدف ✓"}</> : <><span aria-hidden="true">{"🎯"}</span>{" تخصیص هدف"}</>}
      </button>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 space-y-4 dark:bg-slate-800">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100"><span aria-hidden="true">🎯</span> تخصیص هدف درخواست</h3>
          <button onClick={() => setIsOpen(false)} className="text-slate-400 hover:text-slate-600 text-xl">×</button>
        </div>

        {message && (
          <div className={`text-xs p-2 rounded-md ${message.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
            {message.text}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">رشته هدف</label>
            <select
              value={targetMajorId}
              onChange={(e) => setTargetMajorId(e.target.value === '' ? '' : Number(e.target.value))}
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-100"
            >
              <option value="">— انتخاب نشده —</option>
              {majors?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} {m.majorCode ? `(${m.majorCode})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">مقطع هدف</label>
            <select
              value={targetDegreeLevel}
              onChange={(e) => setTargetDegreeLevel(e.target.value)}
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-100"
            >
              <option value="">— انتخاب نشده —</option>
              {DEGREE_LEVELS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">گروه هدف</label>
            <input
              type="text"
              value={targetGroup}
              onChange={(e) => setTargetGroup(e.target.value)}
              placeholder="مثلاً: گروه ۱"
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">وضعیت تحصیلی هدف</label>
            <select
              value={targetAcademicStatus}
              onChange={(e) => setTargetAcademicStatus(e.target.value)}
              className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-100"
            >
              <option value="">— انتخاب نشده —</option>
              {ACADEMIC_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            onClick={() => setIsOpen(false)}
            className="flex-1 text-sm px-4 py-2 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 transition-colors dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            انصراف
          </button>
          <button
            onClick={handleSave}
            disabled={isPending}
            className="flex-1 text-sm px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
          >
            {isPending ? '...' : 'ذخیره'}
          </button>
        </div>
      </div>
    </div>
  );
}