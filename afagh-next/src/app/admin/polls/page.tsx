import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { listPollsForUniversity } from '@/lib/polls';
import PollsClient from './PollsClient';

export const dynamic = 'force-dynamic';

export default async function AdminPollsPage() {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامشخص است.</p>;
  }
  const items = await listPollsForUniversity(uni.id);
  return <PollsClient items={items} />;
}
