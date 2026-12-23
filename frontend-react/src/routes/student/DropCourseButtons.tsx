// Drop / emergency-drop buttons — port of Next DropCourseButton +
// emergency-drop form on the student enroll page. Server enforces the
// add/drop window, budget, corequisite ordering and waitlist promotion.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { dropCourse, emergencyDropCourse } from '@/lib/enroll-api';

export function DropCourseButtons({
  enrollmentId, title, status, emergencyEligible, emergencyOpen, afterAddDrop,
  dropWindowOpen,
}: {
  enrollmentId: number;
  title: string;
  status: string;
  /** course has emergencyWithdrawal=1 */
  emergencyEligible?: boolean;
  /** global EMERGENCY_WITHDRAW_OPEN setting */
  emergencyOpen?: boolean;
  /** add/drop deadline already passed (emergency path applies) */
  afterAddDrop?: boolean;
  /** inside [addDropStart, addDropEnd]; undefined = unknown, server decides */
  dropWindowOpen?: boolean;
}) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (kind: 'drop' | 'emergency') =>
      kind === 'drop' ? dropCourse(enrollmentId) : emergencyDropCourse(enrollmentId),
    onSuccess: async (res, kind) => {
      setNotice(
        (kind === 'emergency' ? '✅ حذف اضطراری انجام شد.' : '✅ درس حذف شد.')
        + (res.promotedTo ? ` صندلی به «${res.promotedTo}» از لیست انتظار رسید.` : ''),
      );
      await qc.invalidateQueries({ queryKey: ['student-enroll'] });
      await qc.invalidateQueries({ queryKey: ['student-schedule'] });
    },
    onError: (e) => setNotice(`⚠️ ${e instanceof Error ? e.message : 'عملیات ناموفق بود.'}`),
  });

  if (status !== 'REGISTERED') {
    return <span className="text-[11px] text-muted-foreground">فقط دروس ثبت‌شده قابل حذف‌اند.</span>;
  }
  const showEmergency = Boolean(emergencyEligible && emergencyOpen && afterAddDrop);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Button
        size="sm" variant="outline" disabled={run.isPending || dropWindowOpen === false}
        title={dropWindowOpen === false ? 'خارج از مهلت حذف و اضافه' : undefined}
        onClick={() => {
          if (window.confirm(`درس «${title}» حذف شود؟`)) run.mutate('drop');
        }}>
        حذف درس
      </Button>
      {showEmergency && (
        <Button
          size="sm" variant="destructive" disabled={run.isPending}
          onClick={() => {
            if (window.confirm(`حذف اضطراری درس «${title}» انجام شود؟ این حذف در کارنامه ثبت می‌شود.`)) {
              run.mutate('emergency');
            }
          }}>
          حذف اضطراری
        </Button>
      )}
      {dropWindowOpen === false && !showEmergency && (
        <span className="text-[11px] text-muted-foreground">خارج از مهلت حذف و اضافه</span>
      )}
      {notice && (
        <span role="status" className={`text-[11px] font-bold ${
          notice.startsWith('✅') ? 'text-emerald-700' : 'text-rose-700'}`}>{notice}</span>
      )}
    </span>
  );
}
