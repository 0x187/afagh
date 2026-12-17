import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { listAnnouncementsForUniversity } from '@/lib/announcements';
import AnnouncementsClient from './AnnouncementsClient';

export const dynamic = 'force-dynamic';

export default async function AdminAnnouncementsPage() {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامشخص است.</p>;
  }
  const items = await listAnnouncementsForUniversity(uni.id);
  return <AnnouncementsClient items={items} />;
}
