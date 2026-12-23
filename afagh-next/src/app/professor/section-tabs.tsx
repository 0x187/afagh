import Link from 'next/link';

export type SectionTab = {
  key: string;
  label: string;
  href: string;
  icon?: string;
  hint?: string;
};

/**
 * سربرگ مشترک بخش‌های ادغام‌شدهٔ کارتابل استاد.
 *
 * چرا: پیش‌تر «قرارداد و مالی» و «اسناد و امضا» دو کاشیِ جدا در داشبورد و دو
 * مقصدِ جدا در منو داشتند، در حالی که هر دو یک پروندهٔ مالی/سندیِ استاد را
 * نشان می‌دهند. همین برای «عملکرد» و «ارزشیابی» هم بود. حالا هر جفت یک مقصد با
 * دو زبانهٔ درون‌صفحه‌ای است؛ این کامپوننت فقط نوارِ زبانه‌ها را می‌سازد.
 */
export default function SectionTabs({
  title,
  subtitle,
  tabs,
  active,
}: {
  /** تیترِ اختیاری — صفحاتی که بالای این نوار `PanelHero` دارند تیتر نمی‌دهند */
  title?: string;
  subtitle?: string;
  tabs: SectionTab[];
  active: string;
}) {
  const hasHeader = Boolean(title || subtitle);
  return (
    <div className="card !p-0 overflow-hidden">
      {hasHeader ? (
        <div className="p-4 pb-3">
          {title ? <h2 className="text-base font-extrabold text-slate-900">{title}</h2> : null}
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
      ) : null}
      <div className={`flex gap-1 overflow-x-auto px-2 py-2 ${hasHeader ? 'border-t border-slate-100' : ''}`}>
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <Link
              key={t.key}
              href={t.href}
              prefetch={false}
              aria-current={on ? 'page' : undefined}
              className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                on
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.icon ? <span aria-hidden>{t.icon}</span> : null}
              <span>{t.label}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
