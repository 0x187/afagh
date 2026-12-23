import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { listInboxForUser, type InboxPage } from '@/lib/message-center';
import MessageCenterInbox from '@/components/MessageCenterInbox';
import PanelHero from '@/components/PanelHero';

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

export default async function ProfessorMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const user = await requireRole(['PROFESSOR']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامشخص است.</p>;
  }
  const sp = await searchParams;
  const data = await listInboxForUser(user.id, uni.id, sp.page).catch(() => EMPTY_INBOX);
  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo"
        icon="✉️"
        eyebrow="کارتابل استاد"
        title="صندوق پیام‌ها"
        subtitle="خواندن و پاسخ به پیام‌های دریافتی از دانشجویان، همکاران و مدیریت"
      />
      <MessageCenterInbox data={data} basePath="/professor/messages" title="صندوق پیام‌ها" hideHeader />
    </div>
  );
}
