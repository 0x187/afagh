import { requireRole } from '@/lib/auth';
import { listPollsForViewer } from '@/lib/polls';
import PollVoteClient from '@/components/polls/PollVoteClient';

export const dynamic = 'force-dynamic';

/** نظرسنجی/انتخاباتِ دانشجو — فهرست، رأی و نتایج تجمیعیِ مجاز برای دانشجو */
export default async function StudentPollsPage() {
  const user = await requireRole(['STUDENT']);
  const items = await listPollsForViewer({
    userId: user.id,
    universityId: user.universityId,
    roles: user.roles,
  });
  return <PollVoteClient items={items} surface="student" />;
}
