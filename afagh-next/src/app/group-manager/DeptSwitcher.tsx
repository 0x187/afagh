'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import type { HeadedDept } from '@/lib/group-manager';

/**
 * جعبهٔ تعویض گروه — فقط وقتی دیده می‌شود که شخص مدیر بیش از یک گروه باشد
 * (حالت رایج: مدیر گروه تخصصی خودش + مدیر گروه دروس عمومی و مشترک).
 * انتخاب در کوکی می‌نشیند تا در همهٔ صفحه‌های پنل یکسان بماند.
 */
export default function DeptSwitcher({ depts, activeId, variant = 'header' }: { depts: HeadedDept[]; activeId: number; variant?: 'header' | 'sheet' }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const pick = (id: number) =>
    start(() => {
      const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; secure' : '';
      document.cookie = `gm_dept=${id}; path=/; max-age=31536000; samesite=lax${secure}`;
      router.refresh();
    });

  return (
    /* `sheet`: همان سوییچر داخلِ نوارِ ابزارِ تیرهٔ شیتِ موبایل — ظرفِ
       هدر (حاشیه/عرضِ پوسته) لازم نیست و برچسب باید روی زمینهٔ تیره
       خوانا بماند؛ دکمه‌ها (سفید/فیروزه‌ای) در هر دو حالت یکی‌اند. */
    <div className={variant === 'sheet'
      ? 'flex flex-wrap items-center gap-2 px-1 py-0.5 text-xs text-slate-200'
      : 'mx-auto flex max-w-[var(--portal-shell-max)] flex-wrap items-center gap-2 px-4 pb-2 text-xs'}>
      <span className="opacity-70">گروه فعال:</span>
      {depts.map(d => (
        <button
          key={d.id}
          disabled={pending}
          onClick={() => pick(d.id)}
          className={
            'inline-flex min-h-[44px] items-center rounded-lg border px-2.5 py-1 transition-colors disabled:opacity-50 ' +
            (d.id === activeId
              ? 'border-white bg-white font-bold text-teal-900'
              : 'border-teal-700 bg-teal-800/60 text-teal-100 hover:bg-teal-800')
          }
        >
          {d.name}
          {d.kind === 'GENERAL' && <span className="mr-1 opacity-70">(عمومی)</span>}
        </button>
      ))}
    </div>
  );
}
