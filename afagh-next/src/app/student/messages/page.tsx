import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { listInboxForUser, type InboxPage } from '@/lib/message-center';
import MessageCenterInbox from '@/components/MessageCenterInbox';

export const dynamic = 'force-dynamic';

const EMPTY_INBOX: InboxPage = {
  items: [],
  page: 1,
  pageSize: 20,
  total: 0,
  totalPages: 1,
  hasPrev: false,
  hasNext: false,
  unreadCount: 0,
};

export default async function StudentMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const user = await requireRole(['STUDENT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامشخص است.</p>;
  }
  const sp = await searchParams;
  const data = await listInboxForUser(user.id, uni.id, sp.page).catch(() => EMPTY_INBOX);
  return <MessageCenterInbox data={data} basePath="/student/messages" title="پیام‌های من" />;
}
