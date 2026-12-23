'use client';

import { useState } from 'react';

/**
 * جستجوی دانشجو برای چاپ سند دانشجویی (مثل گواهی اشتغال به تحصیل).
 * چرا فرم GET: نتیجه قابل نشانک/اشتراک است و دوباره‌کاری سمت کلاینت ندارد.
 */
export default function StudentDocSearch({ kind }: { kind: string }) {
  const [code, setCode] = useState('');
  return (
    <form method="get" className="flex flex-wrap items-end gap-2">
      <label className="text-2xs font-bold text-slate-600">
        شمارهٔ دانشجویی
        <input
          name="studentCode"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="مثلاً ۴۰۱۲۳۴۵۶"
          className="mt-1 block w-48 border border-slate-200 rounded-lg px-3 py-1.5 text-xs"
        />
      </label>
      <input type="hidden" name="kind" value={kind} />
      <button className="px-4 py-2 rounded-lg bg-indigo-800 text-white text-xs font-black">جست‌وجو و چاپ</button>
    </form>
  );
}
