import Link from 'next/link';

export type SectionTab = {
  key: string;
  label: string;
  href: string;
  icon?: string;
};

/**
 * نوارِ زبانه‌های درون‌صفحه‌ای برای بخش‌های ادغام‌شده.
 * مشابه نوار کارتابل استاد؛ برای ادغام کاشی‌هایی که یک موضوع دارند ولی
 * پیش‌تر دو مقصد جدا بودند.
 */
export default function SectionTabs({
  title,
  subtitle,
  tabs,
  active,
}: {
  title?: string;
  subtitle?: string;
  tabs: SectionTab[];
  active: string;
}) {
  return (
    <div className="card !p-0 overflow-hidden">
      {title || subtitle ? (
        <div className="p-4 pb-3">
          {title ? <h1 className="text-base font-extrabold text-slate-900">{title}</h1> : null}
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
      ) : null}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-100 px-2 py-2">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <Link
              key={t.key}
              href={t.href}
              prefetch={false}
              aria-current={on ? 'page' : undefined}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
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
