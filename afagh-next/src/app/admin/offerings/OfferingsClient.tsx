'use client';

type Row = { id: number; code: string; title: string; group: number; cap: number; enr: number; deg: number | null; major: number | null; ys: number | null; ye: number | null; ts: number | null; te: number | null; typ: string | null; label: string };

const TYPE_FA: Record<string, string> = { NORMAL: 'عادی', SUMMER: 'تابستانه', DIRECTED_READING: 'معرفی به استاد' };

export default function OfferingsClient(props: {
 saveTargeting: (fd: FormData) => Promise<void>;
 saveType: (fd: FormData) => Promise<void>;
 rows: Row[];
 degrees: { id: number; title: string }[];
 majors: { id: number; name: string }[];
}) {
 return (
 <div className="overflow-x-auto">
 <table className="w-full text-right text-xs rt">
 <caption className="sr-only">ارائه‌های درسی</caption>
 <thead><tr className="text-slate-500"><th scope="col" className="p-2">درس</th><th scope="col" className="p-2">گروه</th><th scope="col" className="p-2">ظرفیت</th><th scope="col" className="p-2">نوع ارائه</th><th scope="col" className="p-2">مقطع هدف</th><th scope="col" className="p-2">رشتهٔ هدف</th><th scope="col" className="p-2">ورودی از (سال/نیمسال)</th><th scope="col" className="p-2">تا (سال/نیمسال)</th><th scope="col" className="p-2"></th></tr></thead> <tbody>
 {props.rows.map(r => (
 <tr key={r.id} className="border-t border-slate-100">
 <th scope="row" className="p-2 text-right font-normal"><span className="font-medium text-slate-900">{r.title}</span><span className="block font-mono text-3xs text-slate-400" dir="ltr">{r.code} · اکنون: {r.label}</span></th>
 <td className="p-2">{r.group}</td>
 <td className="p-2">{r.enr}/{r.cap}</td>
 <td className="p-2">
 <form id={`ft${r.id}`} action={props.saveType} className="flex items-center gap-1">
 <input type="hidden" name="offeringId" value={r.id} />
 <select name="otype" defaultValue={r.typ ?? 'NORMAL'} className="input !py-1.5 !px-2 min-h-[40px]">
 {Object.entries(TYPE_FA).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
 </select>
 <button className="btn-ghost !py-2 !px-3 min-h-[40px]" title="ذخیرهٔ نوع ارائه">✓</button>
 </form>
 </td>
 <td className="p-2"><select name="degree" form={`f${r.id}`} defaultValue={r.deg ?? ''} className="input !py-1.5 !px-2 min-h-[40px]"><option value="">همه</option>{props.degrees.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select></td>
 <td className="p-2"><select name="major" form={`f${r.id}`} defaultValue={r.major ?? ''} className="input !py-1.5 !px-2 min-h-[40px]"><option value="">همه</option>{props.majors.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></td>
 <td className="p-2"><div className="flex items-center gap-1"><input name="ys" form={`f${r.id}`} type="number" defaultValue={r.ys ?? ''} placeholder="—"
 className="input !py-1.5 !px-2 w-20 min-h-[40px]" dir="ltr" />
 <select name="termStart" form={`f${r.id}`} defaultValue={r.ts ?? ''} className="input !py-1.5 !px-1 w-[4.4rem] min-h-[40px]" aria-label="نیمسال شروع">
 <option value="">مهر</option><option value="2">بهمن</option><option value="3">تابستان</option>
 </select></div></td>
 <td className="p-2"><div className="flex items-center gap-1"><input name="ye" form={`f${r.id}`} type="number" defaultValue={r.ye ?? ''} placeholder="∞"
 className="input !py-1.5 !px-2 w-20 min-h-[40px]" dir="ltr" />
 <select name="termEnd" form={`f${r.id}`} defaultValue={r.te ?? ''} className="input !py-1.5 !px-1 w-[4.4rem] min-h-[40px]" aria-label="نیمسال پایان">
 <option value="">تابستان</option><option value="1">مهر</option><option value="2">بهمن</option>
 </select></div></td>
 <td className="p-2">
 <form id={`f${r.id}`} action={props.saveTargeting}>
 <input type="hidden" name="offeringId" value={r.id} />
 <button className="btn-ghost !py-2 !px-3 min-h-[40px]">ذخیره</button>
 </form>
 </td>
 </tr>
 ))}
 {props.rows.length === 0 && <tr><td colSpan={9} className="p-3 text-center text-slate-400">ارائه‌ای برای ترم جاری نیست.</td></tr>}
 </tbody>
 </table>
 </div>
 );
}
