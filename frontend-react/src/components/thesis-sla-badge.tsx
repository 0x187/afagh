import { Badge } from '@/components/ui/badge';
import { faNumber } from '@/lib/fa';
import type { ThesisSLA } from '@/lib/edu-api';

/** Waiting-time badge for a supervision request awaiting the supervisor's
 * decision (THESIS_SUPERVISOR_DECISION_SLA_DAYS /
 * THESIS_SUPERVISOR_ESCALATION_DAYS). */
export function ThesisSlaBadge({ sla }: { sla: Partial<ThesisSLA> }) {
  if (!sla.slaStatus || sla.slaStatus === 'NOT_WAITING') return null;
  const waiting = faNumber(sla.waitingDays ?? 0);
  if (sla.slaStatus === 'ESCALATED') {
    return (
      <Badge className="bg-rose-600 text-white hover:bg-rose-600">
        ⏰ {waiting} روز در انتظار پاسخ — از مهلت ارجاع به مدیر گروه ({faNumber(sla.escalationDays ?? 0)} روز) گذشته است
      </Badge>
    );
  }
  if (sla.slaStatus === 'SLA_BREACHED') {
    return (
      <Badge className="bg-amber-500 text-white hover:bg-amber-500">
        ⏰ {waiting} روز در انتظار پاسخ — از مهلت پاسخ استاد ({faNumber(sla.decisionSlaDays ?? 0)} روز) گذشته است
      </Badge>
    );
  }
  return <Badge variant="outline">در انتظار پاسخ: {waiting} روز (مهلت {faNumber(sla.decisionSlaDays ?? 0)} روز)</Badge>;
}
