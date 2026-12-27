import React from 'react';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  قاعدهٔ کلی سربرگ فرعی کارتابل‌ها (SubHeader Rule)
 *  ─────────────────────────────────────────────────────────────────────────
 *  مبنا: کارتابل استاد (PanelHeroِ روشن + سربرگ فرعیِ کارتِ روشن).
 *  همهٔ صفحاتِ تمامی نقش‌ها از این الگو پیروی می‌کنند:
 *
 *  ۱) «سربرگ اصلی» هر صفحه = PanelHero (روشن، بدون گرادینت تیره) با
 *     eyebrow=`کارتابل <نقش>`، title، subtitle و آمار (stats) در همان سربرگ.
 *     آمار تکراری در کارت جداگانهٔ پایین نمایش داده نمیشود.
 *
 *  ۲) «سربرگ فرعی» = همین مؤلفهٔ <SubHeader>: یک کارتِ روشن (`.card`) با
 *     · راست (meta/context): خط خلاصه از جنس term / کد / تعداد / توضیح
 *       با text-2xs/text-xs، بدون پسزمینهٔ تیره یا backdrop-blur.
 *     · چپ (actions/controls): دکمه‌ها و انتخابگرها با min-h-[44px] در موبایل،
 *       برچسب کوتاه در موبایل و کامل در دسکتاپ (shortLabel/fullLabel).
 *     · در موبایل: اگر کنترل کاربردی نداشته باشد کاملاً پنهان است (کم‌کردن اسکرول؛
 *       تصمیم محصول)؛ با کنترل، نسخهٔ فشردهٔ تک‌ردیفه (فقط عنوان + کنترل) می‌ماند.
 *
 *  ۳) ممنوع: بنرهای گرادینتی تیره (from-indigo-950 / from-slate-900 /
 *     text-white / backdrop-blur) در سربرگ صفحات؛ یکدستی نوری و خوانایی
 *     در روشن و تاریک و چاپ.
 * ═══════════════════════════════════════════════════════════════════════════
 */

export type SubHeaderAction = {
  /** برچسب کوتاه برای موبایل (مثلاً «چاپ») */
  shortLabel: string;
  /** برچسب کامل برای دسکتاپ (مثلاً «چاپ برنامه هفتگی») */
  fullLabel?: string;
  icon?: React.ReactNode;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'secondary' | 'danger' | 'success';
  title?: string;
};

const ACTION_TONE: Record<NonNullable<SubHeaderAction['tone']>, string> = {
  primary: 'bg-indigo-700 text-white hover:bg-indigo-800',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700',
  danger: 'bg-rose-700 text-white hover:bg-rose-800',
  secondary: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100',
};

/** دکمهٔ استاندارد سربرگ فرعی — ۴۴px لمسی، برچسب کوتاه/کامل، قابل چاپ‌پنهان‌سازی */
export function SubHeaderButton({ action }: { action: SubHeaderAction }) {
  const cls = `min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold shadow-sm transition disabled:opacity-50 ${ACTION_TONE[action.tone ?? 'secondary']}`;
  const content = (
    <>
      {action.icon && <span aria-hidden="true">{action.icon}</span>}
      <span className="sm:hidden">{action.shortLabel}</span>
      <span className="hidden sm:inline">{action.fullLabel ?? action.shortLabel}</span>
    </>
  );
  if (action.href) {
    return (
      <a href={action.href} title={action.title} className={cls}>
        {content}
      </a>
    );
  }
  return (
    <button type="button" onClick={action.onClick} disabled={action.disabled} title={action.title} className={cls}>
      {content}
    </button>
  );
}

export default function SubHeader({
  eyebrow,
  title,
  subtitle,
  meta,
  actions,
  controls,
  className = '',
  printHidden = true,
  titleLevel = 2,
}: {
  /** برچسب کوچک بالای عنوان (مثلاً «نیمسال جاری») */
  eyebrow?: React.ReactNode;
  title?: React.ReactNode;
  /** سطح هدینگ عنوان: h1 برای سربرگ اصلی صفحه، h2 برای سربرگ فرعی (پیش‌فرض) */
  titleLevel?: 1 | 2;
  subtitle?: React.ReactNode;
  /** خط توضیحی خلاصه (ترم، کد، تعداد…) */
  meta?: React.ReactNode;
  /** فهرست دکمه‌های عمل استاندارد */
  actions?: SubHeaderAction[];
  /** انتخابگرها/فیلترهای سفارشی */
  controls?: React.ReactNode;
  className?: string;
  printHidden?: boolean;
}) {
  const hasRight = Boolean(eyebrow || title || subtitle || meta);
  const hasLeft = Boolean((actions && actions.length > 0) || controls);
  if (!hasRight && !hasLeft) return null;
  return (
    /* موبایل: سربرگ فرعیِ صرفاً نمایشی (عنوان/دکمه) کاملاً پنهان است تا صفحه اسکرول نگیرد؛
       اگر کنترل کاربردی (فیلتر/انتخابگر) داشته باشد، فقط نسخهٔ فشردهٔ تک‌ردیفه می‌ماند.
       از sm به بالا چیدمان کاملِ دسکتاپ برمی‌گردد. */
    <div className={`card cartable-header ${controls ? 'flex' : 'hidden sm:flex'} flex-row flex-wrap items-center justify-between gap-2 sm:gap-3 sm:items-end !p-3 sm:!p-4 ${printHidden ? 'print:hidden' : ''} ${className}`}>
      {hasRight && (
        <div className="min-w-0 flex-1 basis-52">
          {eyebrow && <div className="hidden text-2xs font-bold text-slate-500 dark:text-slate-400 sm:block">{eyebrow}</div>}
          {title && (titleLevel === 1
            ? <h1 className="truncate text-sm font-black text-slate-900 dark:text-slate-100 sm:whitespace-normal">{title}</h1>
            : <h2 className="truncate text-sm font-black text-slate-900 dark:text-slate-100 sm:whitespace-normal">{title}</h2>)}
          {subtitle && <p className="mt-0.5 hidden text-xs text-slate-600 dark:text-slate-300 sm:block">{subtitle}</p>}
          {meta && <p className="mt-1 hidden text-2xs text-slate-500 dark:text-slate-400 sm:block">{meta}</p>}
        </div>
      )}
      {hasLeft && (
        <div className="flex flex-wrap items-center gap-2">
          {actions?.map((a, i) => <SubHeaderButton key={i} action={a} />)}
          {controls}
        </div>
      )}
    </div>
  );
}
