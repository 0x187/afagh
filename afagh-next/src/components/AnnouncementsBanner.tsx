import type { AnnouncementDto } from '@/lib/announcements-core';

/** نوار اعلان‌های زمان‌بندی‌شدهٔ فعال برای داشبورد دانشجو/استاد (P1-06) */
export default function AnnouncementsBanner({ items }: { items: AnnouncementDto[] }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="space-y-2" role="region" aria-label="اعلان‌های فعال">
      {items.map(a => (
        <div
          key={a.id}
          className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3 sm:p-4 text-amber-950 shadow-xs"
        >
          <p className="flex items-center gap-1.5 text-sm font-black">
            <span aria-hidden>📢</span>
            <span dir="auto">{a.title}</span>
          </p>
          <p className="mt-1.5 max-w-[70ch] whitespace-pre-wrap text-xs leading-6 font-medium text-amber-900/90" dir="auto">{a.body}</p>
        </div>
      ))}
    </div>
  );
}
