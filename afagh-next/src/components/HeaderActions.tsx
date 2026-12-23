import Link from 'next/link';
import ThemeToggle from '@/components/ThemeToggle';
import Icon from '@/components/ui/Icon';
import { logoutAction } from '@/app/login/actions';
import TourMenuItem from '@/components/tour/TourMenuItem';
import type { Surface } from '@/components/tour/tour-steps';
import type { UniTheme } from '@/lib/university-theme';

function surfaceFromHelpHref(helpHref: string): Surface | null {
  if (helpHref.includes('/help/admin')) return 'admin';
  if (helpHref.includes('/help/student')) return 'student';
  if (helpHref.includes('/help/professor')) return 'professor';
  return null;
}

/**
 * خوشهٔ ابزار‌های هدر — «راهنما / تم / خروج».
 * راهنما و PDF و تور در یک منوی واحد ادغام شده‌اند.
 */
export default function HeaderActions({
  helpHref,
  pdfHref,
  theme,
}: {
  helpHref: string;
  pdfHref?: string;
  /** رنگ‌های برندِ کارتابل (از `uniThemeResolved`) */
  theme?: Pick<UniTheme, 'soft' | 'ring'>;
}) {
  const ghost = `text-xs font-medium border px-3 min-h-[44px] sm:min-h-0 sm:h-8 inline-flex items-center gap-1.5 rounded-lg transition-colors ${
    theme ? `${theme.soft} ${theme.ring} hover:opacity-90` : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200'
  }`;
  const menuBox = 'absolute left-0 top-full z-50 mt-1 min-w-44 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-800';
  const menuItem = `flex w-full items-center gap-2 px-3 py-2 text-right text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-700 ${theme ? 'text-slate-700 dark:text-slate-200' : 'text-slate-700 dark:text-slate-200'}`;
  const surface = surfaceFromHelpHref(helpHref);

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <details className="relative hidden sm:block">
        <summary className={`${ghost} cursor-pointer list-none [&::-webkit-details-marker]:hidden select-none`}>
          <Icon emoji="📖" className="h-3.5 w-3.5" />
          <span>راهنما</span>
          <span className="text-3xs opacity-70">▾</span>
        </summary>
        <div className={menuBox}>
          <Link prefetch={false} href={helpHref} className={menuItem}>
            <span aria-hidden>📚</span>
            <span>راهنمای کارتابل</span>
          </Link>
          {pdfHref ? (
            <a href={pdfHref} download className={menuItem}>
              <span aria-hidden>📕</span>
              <span>دانلود PDF</span>
            </a>
          ) : null}
          {surface ? (
            <TourMenuItem surface={surface} className={menuItem} />
          ) : null}
        </div>
      </details>
      <ThemeToggle />
      <form action={logoutAction} className="shrink-0">
        <button
          type="submit"
          className="inline-flex min-h-[44px] items-center rounded-lg bg-rose-600 px-3 text-xs font-bold text-white transition-colors hover:bg-rose-500 sm:min-h-0 sm:h-8"
        >
          <span className="sm:hidden">خروج</span>
          <span className="hidden sm:inline">خروج از سامانه</span>
        </button>
      </form>
    </div>
  );
}
