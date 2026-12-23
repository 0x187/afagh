'use client';

import Button from '@/components/ui/Button';

export type RequestListView = 'active' | 'archived';

/**
 * زبانهٔ مشترک «فعال / بایگانی» برای کارتابل‌های درخواست.
 *
 * درخواست‌های ردشده/لغوشده/منقضی از فهرست اصلی جدا می‌شوند تا کارتابل
 * شلوغ نشود، اما برای پیگیری و سابقه در زبانهٔ بایگانی می‌مانند.
 */
export default function RequestArchiveTabs({
  view,
  activeCount,
  archivedCount,
  onChange,
  activeLabel = 'فعال',
  archivedLabel = 'ردشده‌ها',
  className,
}: {
  view: RequestListView;
  activeCount?: number | null;
  archivedCount?: number | null;
  onChange: (view: RequestListView) => void;
  activeLabel?: string;
  archivedLabel?: string;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className ?? ''}`}>
      <Button
        size="sm"
        variant={view === 'active' ? 'primary' : 'secondary'}
        onClick={() => onChange('active')}
      >
        {activeLabel}{typeof activeCount === 'number' ? ` (${activeCount.toLocaleString('fa-IR')})` : ''}
      </Button>
      <Button
        size="sm"
        variant={view === 'archived' ? 'primary' : 'secondary'}
        onClick={() => onChange('archived')}
      >
        {archivedLabel}{typeof archivedCount === 'number' ? ` (${archivedCount.toLocaleString('fa-IR')})` : ''}
      </Button>
    </div>
  );
}
