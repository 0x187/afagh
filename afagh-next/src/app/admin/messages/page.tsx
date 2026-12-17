import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { listAdminMessages, type AdminMessagesPage } from '@/lib/message-center';
import AdminMessagesClient from './AdminMessagesClient';

export const dynamic = 'force-dynamic';

const EMPTY_PAGE: AdminMessagesPage = {
  items: [],
  page: 1,
  pageSize: 20,
  total: 0,
  totalPages: 1,
  hasPrev: false,
  hasNext: false,
};

export default async function AdminMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireRole(['ADMIN']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامشخص است.</p>;
  }
  const sp = await searchParams;
  const data = await listAdminMessages(uni.id, sp.page).catch(() => EMPTY_PAGE);
  return (
    <div className="max-w-4xl mx-auto p-4">
      <AdminMessagesClient data={data} />
    </div>
  );
}
