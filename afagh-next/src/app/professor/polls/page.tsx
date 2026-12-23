import { requireRole } from '@/lib/auth';
import { listPollsForViewer } from '@/lib/polls';
import PollVoteClient from '@/components/polls/PollVoteClient';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

/**
 * نظرسنجی/انتخاباتِ استاد — همان موتور قواعد؛ رأی‌گیری‌هایی که مخاطبشان
 * «اساتید» یا «همه» باشد این‌جا نمایش داده می‌شوند.
 * (ثبتِ رأی از همان اکشن مشترک `votePollAction` انجام می‌شود.)
 */
export default async function ProfessorPollsPage() {
  const user = await requireRole(['PROFESSOR']);
  const items = await listPollsForViewer({
    userId: user.id,
    universityId: user.universityId,
    roles: user.roles,
  });
  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo"
        icon="🗳️"
        eyebrow="کارتابل استاد"
        title="نظرسنجی‌ها و انتخابات"
        subtitle="در رأی‌گیری‌های باز شرکت کنید. رأی شما یک‌باره و ناشناس است و نتایج به‌صورت تجمیعی نمایش داده می‌شود."
      />
      <PollVoteClient items={items} surface="professor" hideHeader />
    </div>
  );
}
