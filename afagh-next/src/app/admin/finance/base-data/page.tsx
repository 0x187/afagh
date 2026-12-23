import { requireRole } from '@/lib/auth';
import BaseDataClient from './BaseDataClient';
import { ENTITY_KEYS } from '@/lib/finance-base/entities';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'دادهٔ پایهٔ مالی' };

export default async function BaseDataPage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  await requireRole(['ADMIN', 'FINANCE_EXPERT', 'FINANCE']);
  // تب اولیه از query param (لینک‌های مستقیم مثل کاشی «کد‌های دوره و شهریه‌پردازی» میز کار)
  const sp = await searchParams;
  const initialEntity = sp?.entity && ENTITY_KEYS.includes(sp.entity) ? sp.entity : undefined;
  return <BaseDataClient initialEntity={initialEntity} />;
}
