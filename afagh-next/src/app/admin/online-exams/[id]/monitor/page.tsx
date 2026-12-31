import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth';
import { ALLOWED, isPrivileged } from '@/lib/online-exam-access';
import { listMonitor } from '@/lib/online-exam-proctor';
import MonitorClient from './MonitorClient';

export const dynamic = 'force-dynamic';

/**
 * داشبورد پایش زنده.
 *
 * دادهٔ اولیه سرور-ساید می‌آید (بدون پرش صفحه) و کلاینت هر ۵ ثانیه تازه می‌کند.
 * گارد نقش این‌جاست و در روت API هم تکرار می‌شود؛ صفحه بدون داده هم باید ۴۰۳
 * بدهد، نه اینکه خالی رندر شود.
 */
export default async function MonitorPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole(ALLOWED);
  const { id } = await params;
  const examId = Number(id);
  if (!Number.isFinite(examId) || examId <= 0) {
    redirect('/admin/online-exams?error=' + encodeURIComponent('شناسهٔ آزمون نامعتبر است.'));
  }

  const initial = await listMonitor(user, examId);
  if (!initial.ok) {
    redirect('/admin/online-exams?error=' + encodeURIComponent(initial.error));
  }

  return <MonitorClient examId={examId} initial={initial} canManageExtraTime={isPrivileged(user)} />;
}
