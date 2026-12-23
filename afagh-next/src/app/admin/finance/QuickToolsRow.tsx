'use client';

import { useState } from 'react';
import Link from 'next/link';

export type QuickTool = { href: string; icon: string; label: string };

/**
 * نوارِ «دسترسی سریع» — روی دسکتاپ همیشه باز است، ولی روی موبایل
 * جمع می‌شود تا کاربر مجبور نباشد ۶ ردیف دکمه را برای رسیدن به
 * محتوای اصلی رد کند.
 */
export default function QuickToolsRow({ tools }: { tools: QuickTool[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm print:hidden">
      <div className="flex items-center justify-between gap-2">
        <span className="px-1 text-2xs font-black text-slate-500">دسترسی سریع:</span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 text-2xs font-bold text-slate-700 sm:hidden"
        >
          {open ? 'بستن ابزار‌ها' : `نمایش ابزار‌ها (${tools.length})`}
        </button>
      </div>
      <div className={`${open ? 'flex' : 'hidden'} sm:flex flex-wrap items-center gap-1.5 mt-1.5`}>
        {tools.map((l) => (
          <Link
            key={l.href}
            prefetch={false}
            href={l.href}
            className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-50 px-2.5 py-1 text-2xs font-bold text-slate-700 transition hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-800"
          >
            <span>{l.icon}</span>
            {l.label}
          </Link>
        ))}
      </div>
    </div>
  );
}
