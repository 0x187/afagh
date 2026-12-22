'use client';

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';

type Term = { id: number; title: string; isCurrent?: number };
type Row = {
 staffId: number; staffName: string; offeringId: number; courseCode: string; courseTitle: string;
 groupNumber: number | null; offeringType: string; offeringTypeFa: string; role: string; roleFa: string;
 enrolled: number; hasClass: boolean; nth: number; merged: boolean; memberCount: number;
 ruleId: number | null; ruleTitle: string | null; expression: string | null;
 missDim: string | null; missReason: string | null;
 rate: number; calcPath: 'RULE' | 'STANDARD' | 'NO_RATE';
 overrideCode: string | null; overrideTitle: string | null;
};

const faNum = (n: number) => Math.round(Number(n) || 0).toLocaleString('fa-IR');

const MISS_DIM_FA: Record<string, string> = {
 none: 'بدون قانون', offeringType: 'نوع درس', professorRole: 'نقش',
 academicRank: 'مرتبه', classMode: 'وضعیت کلاس', studentRange: 'بازه دانشجو',
 department: 'گروه آموزشی', courseType: 'نوع درس', repeat: 'تکرار تدریس', unknown: 'نامشخص',
};

async function api(url: string, init?: RequestInit) {
 const r = await fetch(url, init);
 const data = await r.json().catch(() => ({}));
 if (!r.ok) throw new Error(data.error || `خطا ${r.status}`);
 return data;
}

export default function CoverageClient() {
 const [terms, setTerms] = useState<Term[]>([]);
 const [termId, setTermId] = useState<number | null>(null);
 const [rows, setRows] = useState<Row[]>([]);
 const [ruleCount, setRuleCount] = useState(0);
 const [onlyMissing, setOnlyMissing] = useState(true);
 const [q, setQ] = useState('');
 const [busy, start] = useTransition();
 const [err, setErr] = useState<string | null>(null);
 const [loaded, setLoaded] = useState(false);

 useEffect(() => {
 api('/api/admin/enrollment-approvals?action=terms')
 .then(d => {
 const list: Term[] = d.terms ?? d.rows ?? [];
 setTerms(list);
 const cur = list.find(t => t.isCurrent === 1) ?? list[0];
 if (cur) setTermId(cur.id);
 })
 .catch(e => setErr((e as Error).message));
 }, []);

 const load = useCallback((tid: number) => {
 setErr(null);
 start(async () => {
 try {
 const d = await api(`/api/admin/payroll/rule-coverage?termId=${tid}`);
 setRows(d.rows ?? []);
 setRuleCount(d.ruleCount ?? 0);
 setLoaded(true);
 } catch (e) { setErr((e as Error).message); }
 });
 }, []);

 const changeTerm = (id: number) => {
 setTermId(id);
 setRows([]);
 setRuleCount(0);
 setLoaded(false);
 setErr(null);
 };

 const customMissing = useMemo(() => rows.filter(r => r.ruleId == null), [rows]);
 const noPath = useMemo(() => rows.filter(r => r.calcPath === 'NO_RATE'), [rows]);
 const standardCount = useMemo(() => rows.filter(r => r.calcPath === 'STANDARD').length, [rows]);
 const shown = useMemo(() => {
 let list = onlyMissing ? customMissing : rows;
 const needle = q.trim();
 if (needle) {
 list = list.filter(r =>
 r.courseTitle.includes(needle) || r.courseCode.includes(needle)
 || r.staffName.includes(needle) || (r.ruleTitle ?? '').includes(needle));
 }
 return list;
 }, [rows, customMissing, onlyMissing, q]);

 // پرتکرارترین علت‌ها — راهنمای «اول چی را درست کنم» (فقط ارائه‌هایی که هیچ مسیر محاسبه‌ای ندارند)
 const topDims = useMemo(() => {
 const m = new Map<string, number>();
 for (const r of noPath) m.set(r.missDim ?? 'unknown', (m.get(r.missDim ?? 'unknown') ?? 0) + 1);
 return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
 }, [noPath]);

 return (
 <div dir="rtl" className="p-6 max-w-7xl mx-auto space-y-5">
 <div className="flex flex-wrap items-center gap-3">
 <h1 className="text-xl font-bold">پوشش فرمول‌ها</h1>
 <span className="text-sm text-gray-500">کدام درس‌ها قانون سفارشی دارند و کدام از مسیر ضرایب استاندارد محاسبه می‌شوند</span>
 <div className="ms-auto flex items-center gap-2">
 <label className="text-sm text-gray-600">ترم:</label>
 <select
 className="border rounded px-2 py-1.5 text-sm"
 value={termId ?? ''}
 onChange={e => changeTerm(Number(e.target.value))}
 >
 {terms.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
 </select>
 <button onClick={() => termId && load(termId)} disabled={busy || !termId}
 className="rounded bg-indigo-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
 {busy ? 'در حال بررسی…' : loaded ? '↻ بررسی دوباره' : 'بررسی پوشش'}
 </button>
 </div>
 </div>

 <p className="text-xs text-gray-500">
 برای جلوگیری از محاسبهٔ سنگین، پوشش فقط با دکمهٔ «بررسی پوشش» محاسبه می‌شود؛ تغییر ترم یا فیلتر‌ها به‌تنهایی کوئری نمی‌زند.
 </p>
 <p className="text-xs text-gray-500">
 «بدون قانون سفارشی» یعنی فرمول اختصاصی برای آن ارائه تعریف نشده؛ نه اینکه حقوق صفر شود. در این حالت موتور از مسیر ضرایب استاندارد استفاده می‌کند.
 </p>

 {err && <div className="border border-red-300 bg-red-50 text-red-800 rounded p-3 text-sm">{err}</div>}

 {loaded && ruleCount === 0 && (
 <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
 <b>هیچ قانون سفارشیِ فعالی تعریف نشده است.</b> در این حالت ارائه‌ها از «مسیر ضرایب استاندارد» محاسبه می‌شوند
 (پس مبلغ حق‌التدریس صفر نمی‌شود). اگر فرمول اختصاصی می‌خواهید، در زبانهٔ «ضرایب و قوانین محاسبه» قانون بسازید.
 <a href="/admin/payroll" className="font-bold underline">رفتن به قوانین</a>
 </div>
 )}

 {/* نوار خلاصه */}
 <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
 <div className="border rounded-lg p-3 bg-white">
 <div className="text-xs text-gray-500">قانون سفارشی فعال</div>
 <div className="text-2xl font-bold">{loaded ? ruleCount : '—'}</div>
 </div>
 <div className="border rounded-lg p-3 bg-white">
 <div className="text-xs text-gray-500">ارائه‌ها</div>
 <div className="text-2xl font-bold">{loaded ? rows.length : '—'}</div>
 </div>
 <div className="border rounded-lg p-3 bg-emerald-50 border-emerald-200">
 <div className="text-xs text-emerald-700">با فرمول سفارشی <span aria-hidden="true">✅</span></div>
 <div className="text-2xl font-bold text-emerald-800">{loaded ? rows.length - customMissing.length : '—'}</div>
 </div>
 <div className="border rounded-lg p-3 bg-sky-50 border-sky-200">
 <div className="text-xs text-sky-700">مسیر ضرایب استاندارد</div>
 <div className="text-2xl font-bold text-sky-800">{loaded ? standardCount : '—'}</div>
 </div>
 </div>

 {loaded && noPath.length > 0 && (
 <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800">
 <b>{noPath.length} ارائه هیچ مسیر محاسبه‌ای ندارد</b> (نه قانون سفارشی، نه نرخ پایه)؛ برای این اساتید نرخ پایه یا قانون تعریف کنید.
 </div>
 )}

 {loaded && topDims.length > 0 && (
 <div className="border rounded-lg p-3 bg-amber-50 border-amber-200 text-sm">
 <span className="font-bold">اول این‌ها را درست کنید: </span>
 {topDims.map(([d, n]) => (
 <span key={d} className="inline-block bg-white border border-amber-300 rounded-full px-2.5 py-0.5 mx-1">
 {MISS_DIM_FA[d] ?? d} — {n} مورد
 </span>
 ))}
 </div>
 )}

 {/* فیلتر‌ها */}
 <div className="flex flex-wrap items-center gap-3 text-sm">
 <label className={`flex items-center gap-1.5 ${loaded ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
 <input type="checkbox" checked={onlyMissing} disabled={!loaded} onChange={e => setOnlyMissing(e.target.checked)} />
 فقط بدون قانون سفارشی
 </label>
 <input
 className="border rounded px-2 py-1.5 w-64 disabled:bg-gray-50 disabled:text-gray-400" placeholder="جستجو: درس، کد، استاد، قانون…"
 value={q} disabled={!loaded} onChange={e => setQ(e.target.value)}
 />
 <span className="text-gray-500">{loaded ? `${shown.length} سطر` : '—'}</span>
 </div>

 {/* جدول */}
 <div className="border rounded-lg overflow-x-auto bg-white">
 <table className="w-full text-sm min-w-[900px] rt rt--scroll">
 <caption className="sr-only">پوشش محاسبهٔ حق‌التدریس</caption>
 <thead className="bg-gray-50">
 <tr>
 <th scope="col" className="p-2 text-right">درس</th>
 <th scope="col" className="p-2 text-right">استاد</th>
 <th scope="col" className="p-2 text-right">نوع / نقش</th>
 <th scope="col" className="p-2 text-center">دانشجو</th>
 <th scope="col" className="p-2 text-center">کلاس</th>
 <th scope="col" className="p-2 text-right">مسیر محاسبه / فرمول</th>
 </tr>
 </thead>
 <tbody>
 {busy && Array.from({ length: 6 }).map((_, i) => (
 <tr key={`coverage-skeleton-${i}`} className="border-t">
 <td colSpan={6} className="p-3">
 <div className="h-4 animate-pulse rounded bg-gray-100" />
 </td>
 </tr>
 ))}
 {!busy && shown.map(r => (
 <tr key={`${r.staffId}-${r.offeringId}`} className="border-t hover:bg-gray-50/60">
 <td className="p-2">
 <div className="font-medium">{r.courseTitle}</div>
 <div className="text-xs text-gray-500">
 {r.courseCode} · گروه {r.groupNumber ?? '—'}
 {r.merged && <span className="text-indigo-600">  · <span aria-hidden="true">🔗</span> ادغامی ({r.memberCount})</span>}
 {r.nth > 1 && <span className="text-amber-700"> · تکرار {r.nth}اُم</span>}
 </div>
 </td>
 <td className="p-2">{r.staffName}</td>
 <td className="p-2 text-xs">
 <div>{r.offeringTypeFa}</div>
 <div className="text-gray-500">{r.roleFa}</div>
 {r.overrideTitle && (
 <div className="mt-0.5 inline-block bg-violet-100 text-violet-800 rounded px-1.5 py-0.5 text-3xs font-medium">
 نقش دستی: {r.overrideTitle}
 </div>
 )}
 </td>
 <td className="p-2 text-center">{r.enrolled}</td>
 <td className="p-2 text-center">{r.hasClass ? <><span aria-hidden="true">{"✅"}</span></> : '—'}</td>
 <td className="p-2">
 {r.ruleId != null ? (
 <div>
 <span className="inline-block bg-emerald-100 text-emerald-800 rounded px-2 py-0.5 text-xs font-medium">
 {r.ruleTitle ?? `#${r.ruleId}`}
 </span>
 {r.expression && (
 <div dir="ltr" className="text-left font-mono text-xs text-gray-600 mt-1">{r.expression}</div>
 )}
 </div>
 ) : r.calcPath === 'STANDARD' ? (
 <div>
 <span className="inline-block bg-sky-100 text-sky-800 rounded px-2 py-0.5 text-xs font-medium">
 مسیر ضرایب استاندارد
 </span>
 <div className="text-xs text-gray-600 mt-1">
 نرخ ساعتی: {faNum(r.rate)} ریال — بدون قانون سفارشی
 </div>
 </div>
 ) : (
 <div>
 <span className="inline-block bg-rose-100 text-rose-800 rounded px-2 py-0.5 text-xs font-medium">
 بدون مسیر محاسبه · {MISS_DIM_FA[r.missDim ?? 'unknown'] ?? r.missDim}
 </span>
 <div className="text-xs text-gray-600 mt-1">{r.missReason}</div>
 </div>
 )}
 </td>
 </tr>
 ))}
 {!busy && shown.length === 0 && (
 <tr><td colSpan={6} className="p-6 text-center text-gray-500">
 {!loaded
 ? 'برای شروع، ترم را انتخاب و دکمهٔ «بررسی پوشش» را بزنید.'
 : rows.length === 0
 ? 'برای این ترم هیچ ارائه‌ای ثبت نشده است.'
 : onlyMissing
 ? <>{"همهٔ ارائه‌های این ترم قانون سفارشی دارند "}<span aria-hidden="true">{"✅"}</span></>
 : 'موردی با این فیلتر پیدا نشد.'}
 </td></tr>
 )}
 </tbody>
 </table>
 </div>
 </div>
 );
}
