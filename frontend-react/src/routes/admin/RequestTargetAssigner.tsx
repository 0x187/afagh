import { useEffect, useId, useState } from 'react';
import { Modal } from '@/components/ui/dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { assignRequestTarget } from '@/lib/comms-api';
import { getGradeMajors } from '@/lib/grade-codes-api';

// ═══ تخصیص هدف درخواست — port of admin/RequestTargetAssigner.tsx ═══
// Mounted where the reference mounts it: the admin dashboard council inbox
// (InboxTableClient) and the workflows inbox (AdminWorkflowsClient).
// Majors are fetched lazily on first open (the reference passes them from
// the server on the workflows page and omits them on the dashboard).

export type RequestTargets = {
  targetMajorId?: number | null;
  targetDegreeLevel?: string | null;
  targetField?: string | null;
  targetGroup?: string | null;
  targetAcademicStatus?: string | null;
};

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

const fieldCls =
  'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100';

export function RequestTargetAssigner({
  requestId,
  currentTargets,
}: {
  requestId: number;
  currentTargets?: RequestTargets | null;
}) {
  const qc = useQueryClient();
  const uid = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [targetMajorId, setTargetMajorId] = useState<number | ''>(currentTargets?.targetMajorId ?? '');
  const [targetDegreeLevel, setTargetDegreeLevel] = useState(currentTargets?.targetDegreeLevel ?? '');
  const [targetField, setTargetField] = useState(currentTargets?.targetField ?? '');
  const [targetGroup, setTargetGroup] = useState(currentTargets?.targetGroup ?? '');
  const [targetAcademicStatus, setTargetAcademicStatus] = useState(currentTargets?.targetAcademicStatus ?? '');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const majorsQ = useQuery({
    queryKey: ['grade-majors'],
    queryFn: getGradeMajors,
    enabled: isOpen,
    staleTime: 300_000,
  });

  const save = useMutation({
    mutationFn: () =>
      assignRequestTarget({
        requestId,
        targetMajorId: targetMajorId === '' ? null : Number(targetMajorId),
        targetDegreeLevel: targetDegreeLevel || null,
        targetField: targetField || null,
        targetGroup: targetGroup || null,
        targetAcademicStatus: targetAcademicStatus || null,
      }),
    onSuccess: r => {
      setMessage({ type: 'success', text: r.message || 'هدف با موفقیت تخصیص یافت.' });
      void qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      window.setTimeout(() => setIsOpen(false), 1200);
    },
    onError: (e: Error) => setMessage({ type: 'error', text: e.message || 'خطا در تخصیص هدف.' }),
  });

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const hasAnyTarget = !!(
    currentTargets?.targetMajorId ||
    currentTargets?.targetDegreeLevel ||
    currentTargets?.targetField ||
    currentTargets?.targetGroup ||
    currentTargets?.targetAcademicStatus
  );

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`rounded-md border px-2 py-1 text-xs transition-colors ${
          hasAnyTarget
            ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200'
            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
        }`}
      >
        <span aria-hidden="true">🎯</span>
        {hasAnyTarget ? ' تخصیص هدف ✓' : ' تخصیص هدف'}
      </button>
    );
  }

  return (
    <Modal label="تخصیص هدف درخواست" onClose={() => setIsOpen(false)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-2xl dark:bg-slate-800">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
            <span aria-hidden="true">🎯</span> تخصیص هدف درخواست
          </h3>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="بستن"
            className="text-xl text-slate-400 hover:text-slate-600"
          >
            ×
          </button>
        </div>

        {message && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-md p-2 text-xs ${message.type === 'success' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200'}`}
          >
            {message.text}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label htmlFor={`${uid}-major`} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              رشته هدف
            </label>
            <select
              id={`${uid}-major`}
              value={targetMajorId}
              onChange={e => setTargetMajorId(e.target.value === '' ? '' : Number(e.target.value))}
              className={fieldCls}
            >
              <option value="">— انتخاب نشده —</option>
              {(majorsQ.data ?? []).map(m => (
                <option key={m.id} value={m.id}>
                  {m.name} {m.code ? `(${m.code})` : ''}
                </option>
              ))}
            </select>
            {majorsQ.isError && (
              <p className="mt-1 text-[11px] font-bold text-red-600">دریافت فهرست رشته‌ها ناموفق بود.</p>
            )}
          </div>

          <div>
            <label htmlFor={`${uid}-degree`} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              مقطع هدف
            </label>
            <select
              id={`${uid}-degree`}
              value={targetDegreeLevel}
              onChange={e => setTargetDegreeLevel(e.target.value)}
              className={fieldCls}
            >
              <option value="">— انتخاب نشده —</option>
              {DEGREE_LEVELS.map(d => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-field`} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              دوره/گرایش هدف
            </label>
            <input
              id={`${uid}-field`}
              type="text"
              value={targetField}
              onChange={e => setTargetField(e.target.value)}
              placeholder="مثلاً: روزانه"
              className={fieldCls}
            />
          </div>

          <div>
            <label htmlFor={`${uid}-group`} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              گروه هدف
            </label>
            <input
              id={`${uid}-group`}
              type="text"
              value={targetGroup}
              onChange={e => setTargetGroup(e.target.value)}
              placeholder="مثلاً: گروه ۱"
              className={fieldCls}
            />
          </div>

          <div>
            <label htmlFor={`${uid}-status`} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              وضعیت تحصیلی هدف
            </label>
            <select
              id={`${uid}-status`}
              value={targetAcademicStatus}
              onChange={e => setTargetAcademicStatus(e.target.value)}
              className={fieldCls}
            >
              <option value="">— انتخاب نشده —</option>
              {ACADEMIC_STATUSES.map(s => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="flex-1 rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={() => save.mutate()}
            disabled={save.isPending}
            className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {save.isPending ? '...' : 'ذخیره'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
