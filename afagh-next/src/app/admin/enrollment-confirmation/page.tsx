import { requireRole } from '@/lib/auth';
import SectionTabs, { type SectionTab } from '@/components/SectionTabs';
import EnrollConfirmAdminClient from './EnrollConfirmAdminClient';
import EnrollmentApprovalsClient from '../enrollment-approvals/EnrollmentApprovalsClient';

export const dynamic = 'force-dynamic';

const TABS: SectionTab[] = [
  { key: 'confirm', label: 'تأییدیهٔ انتخاب واحد', icon: '🖨️', href: '/admin/enrollment-confirmation' },
  { key: 'english', label: 'درخواست درس انگلیسی', icon: '🇬🇧', href: '/admin/enrollment-confirmation?tab=english' },
];

/**
 * بخشِ ادغام‌شدهٔ «تأییدیهٔ انتخاب واحد» + «تأییدیهٔ انتخاب واحد انگلیسی».
 * صدور برگهٔ چاپی با QR و بررسی درخواست ثبت‌نام درس انگلیسی، دو کارِ نزدیکِ
 * یک میز هستند؛ مسیرِ قبلی `/admin/enrollment-approvals` هم دست‌نخورده
 * باقی مانده است.
 */
export default async function EnrollConfirmAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const sp = await searchParams;
  const tab = sp?.tab === 'english' ? 'english' : 'confirm';

  return (
    <div className="space-y-4">
      <SectionTabs tabs={TABS} active={tab} />
      {tab === 'english' ? <EnrollmentApprovalsClient /> : <EnrollConfirmAdminClient />}
    </div>
  );
}
