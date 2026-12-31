'use client';
import JalaliDateTimeInput from '@/components/JalaliDateTimeInput';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { notify, askConfirm } from '@/lib/ui-feedback';
import RequestArchiveTabs, { type RequestListView } from '@/components/RequestArchiveTabs';
import { QUALITY_STATUS_FA } from '@/lib/document-quality';
import { toJalaliDisplay } from '@/lib/shamsi';
import { formatJalaliDateTime } from '@/lib/calendar';

type Row = {
 id: number; fileName: string; status: string; reason: string | null; uploadedAt: string | null;
 student: string; nationalCode: string; category: string; type: string;
 qualityStatus?: string | null; qualityScore?: number | null; qualityNotes?: string | null;
};

type RequestRow = {
 id: number; title: string; note: string | null; status: string; dueDate: string | null; createdAt: string | null;
 qualityStatus: string | null; qualityScore: number | null; qualityNotes: string | null; expertNote: string | null;
 documentId: number | null; fileName: string | null; docStatus: string | null;
 student: string; studentCode: string | null;
};

const REQ_STATUS_FA: Record<string, string> = {
 PENDING: 'در انتظار بارگذاری دانشجو',
 UPLOADED: 'بارگذاری شد — در انتظار کارشناس',
 APPROVED: 'تأیید شد — در بایگانی اصلی',
 REJECTED: 'رد شد',
 CANCELLED: 'لغو شد',
};
const REQ_STATUS_CLS: Record<string, string> = {
 PENDING: 'bg-slate-100 text-slate-700',
 UPLOADED: 'bg-amber-100 text-amber-900',
 APPROVED: 'bg-emerald-100 text-emerald-800',
 REJECTED: 'bg-red-100 text-red-700',
 CANCELLED: 'bg-slate-100 text-slate-500',
};
const Q_CLS: Record<string, string> = {
 PASS: 'bg-emerald-100 text-emerald-800',
 WARN: 'bg-amber-100 text-amber-900',
 FAIL: 'bg-red-100 text-red-700',
};

export default function ArchiveClient(props: {
 rows: Row[];
 requests: RequestRow[];
 stFa: Record<string, string>;
 stColor: Record<string, string>;
 cats: { id: number; title: string }[];
 types: { id: number; title: string; categoryId: number }[];
}) {
 const router = useRouter();
 const [busy, setBusy] = useState(false);
 const [msg, setMsg] = useState('');
 const [reqMsg, setReqMsg] = useState('');
  const [view, setView] = useState<RequestListView>('active');
  const [archivedFilter, setArchivedFilter] = useState<'ALL' | 'VERIFIED' | 'REJECTED'>('ALL');
 const fileRef = useRef<HTMLInputElement>(null);
 const [reqStudentCode, setReqStudentCode] = useState('');
 const [reqTitle, setReqTitle] = useState('');
 const [reqNote, setReqNote] = useState('');
 const [reqCategory, setReqCategory] = useState('');
 const [reqDue, setReqDue] = useState('');

  const activeRows = props.rows.filter(r => r.status === 'PENDING');
  const archivedRows = props.rows.filter(r => r.status === 'VERIFIED' || r.status === 'REJECTED');
  const rows = view === 'active'
    ? activeRows
    : archivedRows.filter(r => archivedFilter === 'ALL' || r.status === archivedFilter);
  const openRequests = props.requests.filter(r => r.status === 'PENDING' || r.status === 'UPLOADED');
  const closedRequests = props.requests.filter(r => !['PENDING', 'UPLOADED'].includes(r.status));

 async function upload(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 const f = fileRef.current?.files?.[0];
 const fd = new FormData(e.currentTarget);
 if (!f) { setMsg('فایلی انتخاب نشده.'); return; }
 setBusy(true); setMsg('');
 const r = await fetch('/api/admin/archive/upload', { method: 'POST', body: fd });
 const j = await r.json().catch(() => ({}));
 setBusy(false);
 setMsg(r.ok ? 'بارگذاری شد ✓ (' + (j.size ?? 0) + ' بایت در ' + j.key + ')' : 'خطا: ' + (j.error ?? r.status));
 if (r.ok) { e.currentTarget.reset(); router.refresh(); }
 }

 async function verify(docId: number, decision: 'VERIFIED' | 'REJECTED') {
 const reason = decision === 'REJECTED' ? prompt('دلیل رد مدرک:') ?? '' : undefined;
 setBusy(true);
 const r = await fetch('/api/admin/archive/verify', {
 method: 'POST', headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ docId, decision, reason }),
 });
 setBusy(false);
 if (r.ok) router.refresh(); else notify('خطا: ' + r.status, 'error');
 }

 async function createRequest(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 if (!reqStudentCode.trim() || !reqTitle.trim()) { setReqMsg('کد دانشجویی و عنوان مدرک الزامی است.'); return; }
 setBusy(true); setReqMsg('');
 const r = await fetch('/api/admin/archive/requests', {
 method: 'POST', headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 studentCode: reqStudentCode.trim(), title: reqTitle.trim(), note: reqNote.trim(),
 categoryId: reqCategory ? Number(reqCategory) : null, dueDate: reqDue || null,
 }),
 });
 const j = await r.json().catch(() => ({}));
 setBusy(false);
 if (r.ok) {
   setReqMsg('درخواست ثبت شد ✓ برای ' + (j.student || reqStudentCode));
   setReqTitle(''); setReqNote(''); setReqDue(''); setReqStudentCode('');
   router.refresh();
 } else {
   setReqMsg('خطا: ' + (j.error ?? r.status));
 }
 }

 async function cancelRequest(requestId: number) {
 if (!(await askConfirm({ title: 'لغو درخواست مدرک', body: 'این درخواست مدرک لغو شود؟ دانشجو دیگر نخواهد توانست برای آن فایل بارگذاری کند.', danger: true }))) return;
 setBusy(true);
 const r = await fetch('/api/admin/archive/requests', {
 method: 'PATCH', headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({ requestId }),
 });
 setBusy(false);
 if (r.ok) router.refresh(); else notify('خطا: ' + r.status, 'error');
 }

 function QualityBadge({ status, score, notes }: { status?: string | null; score?: number | null; notes?: string | null }) {
   if (!status) return null;
   return (
     <span title={notes || ''} className={'inline-block text-3xs font-bold px-1.5 py-0.5 rounded ' + (Q_CLS[status] ?? 'bg-slate-100 text-slate-600')}>
       {QUALITY_STATUS_FA[status] ?? status}{score != null ? ` (${score})` : ''}
     </span>
   );
 }

 return (
 <div className="space-y-4">
 {/* ── درخواست مدرک از دانشجو ── */}
 <section className="card space-y-3">
   <div>
     <h3 className="font-bold text-sm"><span aria-hidden="true">📩</span> درخواست مدرک از دانشجو</h3>
     <p className="mt-1 text-2xs leading-5 text-slate-500">
       سندی را از دانشجو بخواهید؛ دانشجو از کارتابل خود بارگذاری می‌کند، کیفیت فایل (ابعاد/وضوح/حجم) خودکار سنجیده می‌شود
       و پس از تأیید کارشناس بایگانی، سند در بایگانی اصلی می‌نشیند.
     </p>
   </div>
   <form onSubmit={createRequest} className="grid gap-2 md:grid-cols-6">
     <input value={reqStudentCode} onChange={e => setReqStudentCode(e.target.value)} className="input" placeholder="کد دانشجویی *" required />
     <input value={reqTitle} onChange={e => setReqTitle(e.target.value)} className="input md:col-span-2" placeholder="عنوان مدرک درخواستی * (مثلاً اصل مدرک دیپلم)" required />
     <select value={reqCategory} onChange={e => setReqCategory(e.target.value)} className="input">
       <option value="">دستهٔ بایگانی (اختیاری)</option>
       {props.cats.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
     </select>
     <JalaliDateTimeInput value={reqDue ? `${reqDue}T00:00` : ''} onChange={v => setReqDue(v.slice(0,10))} withTime={false} className="w-full" />
     <button className="btn-primary" disabled={busy}>ارسال درخواست</button>
     <input value={reqNote} onChange={e => setReqNote(e.target.value)} className="input md:col-span-6" placeholder="توضیح برای دانشجو (اختیاری)…" />
     {reqMsg && <p className="md:col-span-6 text-xs text-slate-600">{reqMsg}</p>}
   </form>

   {openRequests.length > 0 && (
     <div className="overflow-x-auto">
       <table className="w-full text-right text-xs rt rt--scroll">
         <caption className="sr-only">درخواست‌های باز مدرک</caption>
         <thead><tr className="text-2xs text-slate-500">
           <th scope="col" className="p-2">دانشجو</th><th scope="col" className="p-2">مدرک درخواستی</th>
           <th scope="col" className="p-2">مهلت</th><th scope="col" className="p-2">وضعیت</th>
           <th scope="col" className="p-2">فایل / کیفیت خودکار</th><th scope="col" className="p-2">اقدام</th>
         </tr></thead>
         <tbody>
           {openRequests.map(rq => (
             <tr key={rq.id} className="border-t border-slate-100 align-top">
               <th scope="row" className="p-2 font-normal">{rq.student}<span className="block font-mono text-3xs text-slate-400" dir="ltr">{rq.studentCode ?? ''}</span></th>
               <td className="p-2">
                 <span className="font-bold">{rq.title}</span>
                 {rq.note && <span className="block text-3xs text-slate-500">{rq.note}</span>}
               </td>
               <td className="p-2 text-3xs text-slate-500">{toJalaliDisplay(rq.dueDate)}</td>
               <td className="p-2">
                 <span className={'badge ' + (REQ_STATUS_CLS[rq.status] ?? '')}>{REQ_STATUS_FA[rq.status] ?? rq.status}</span>
               </td>
               <td className="p-2">
                 {rq.documentId ? (
                   <div className="space-y-1">
                     <a className="text-indigo-700 underline text-2xs" href={'/api/archive/' + rq.documentId} target="_blank" rel="noreferrer">{rq.fileName ?? 'مشاهدهٔ فایل'}</a>
                     <div><QualityBadge status={rq.qualityStatus} score={rq.qualityScore} notes={rq.qualityNotes} /></div>
                     {rq.qualityNotes && <span className="block text-3xs text-slate-500">{rq.qualityNotes}</span>}
                   </div>
                 ) : <span className="text-3xs text-slate-400">هنوز بارگذاری نشده</span>}
               </td>
               <td className="p-2">
                 {rq.documentId && rq.status === 'UPLOADED' ? (
                   <div className="flex gap-1 text-2xs">
                     <button className="rounded-lg bg-emerald-100 px-2 py-1 text-emerald-800" disabled={busy} onClick={() => verify(rq.documentId!, 'VERIFIED')}>تأیید و بایگانی</button>
                     <button className="rounded-lg bg-red-100 px-2 py-1 text-red-700" disabled={busy} onClick={() => verify(rq.documentId!, 'REJECTED')}>رد</button>
                   </div>
                 ) : rq.status === 'PENDING' ? (
                   <button className="rounded-lg bg-slate-100 px-2 py-1 text-2xs text-slate-600" disabled={busy} onClick={() => cancelRequest(rq.id)}>لغو</button>
                 ) : null}
               </td>
             </tr>
           ))}
         </tbody>
       </table>
     </div>
   )}

   {closedRequests.length > 0 && (
     <details>
       <summary className="cursor-pointer text-xs font-bold text-slate-600">درخواست‌های مختومه ({closedRequests.length})</summary>
       <div className="mt-2 space-y-1.5">
         {closedRequests.map(rq => (
           <div key={rq.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 p-2 text-2xs">
             <span className={'rounded px-1.5 py-0.5 font-bold ' + (REQ_STATUS_CLS[rq.status] ?? 'bg-slate-100')}>{REQ_STATUS_FA[rq.status] ?? rq.status}</span>
             <span className="font-bold">{rq.title}</span>
             <span className="text-slate-600">{rq.student} ({rq.studentCode ?? '—'})</span>
             {rq.qualityStatus && <QualityBadge status={rq.qualityStatus} score={rq.qualityScore} notes={rq.qualityNotes} />}
             {rq.expertNote && <span className="text-3xs text-slate-500">یادداشت کارشناس: {rq.expertNote}</span>}
             {rq.documentId && <a className="text-indigo-700 underline" href={'/api/archive/' + rq.documentId} target="_blank" rel="noreferrer">فایل</a>}
           </div>
         ))}
       </div>
     </details>
   )}
 </section>

 <form onSubmit={upload} className="card grid gap-3 md:grid-cols-5">
 <input name="studentUserId" className="input" type="number" placeholder="userId دانشجو/متقاضی" required />
 <select name="categoryId" className="input" required>
 <option value="">دسته…</option>
 {props.cats.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
 </select>
 <select name="typeId" className="input">
 <option value="">نوع (اختیاری)</option>
 {props.types.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
 </select>
 <input ref={fileRef} name="file" type="file" className="input" required />
 <button className="btn-primary" disabled={busy}>بارگذاری فایل</button>
 {msg && <p className="md:col-span-5 text-xs text-slate-600">{msg}</p>}
 </form>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <RequestArchiveTabs
          view={view}
          activeCount={activeRows.length}
          archivedCount={archivedRows.length}
          onChange={setView}
          activeLabel="در انتظار بررسی"
          archivedLabel="بایگانی"
        />
        {view === 'archived' && (
          <div className="flex gap-2">
            {(['ALL', 'VERIFIED', 'REJECTED'] as const).map(f => (
              <button key={f} onClick={() => setArchivedFilter(f)} className={'rounded-full px-3 py-1 ' + (archivedFilter === f ? 'bg-indigo-900 text-white' : 'bg-slate-200 text-slate-700')}>
                {f === 'ALL' ? 'همه بایگانی' : props.stFa[f]}
              </button>
            ))}
          </div>
        )}
      </div>

 <div className="card overflow-x-auto">
 <table className="w-full text-right text-sm rt rt--scroll">
 <caption className="sr-only">فهرست درخواست‌های مدرک</caption>
 <thead><tr className="text-xs text-slate-500">
 <th scope="col" className="p-2">#</th><th scope="col" className="p-2">شخص</th><th scope="col" className="p-2">دسته/نوع</th>
 <th scope="col" className="p-2">فایل</th><th scope="col" className="p-2">کیفیت خودکار</th><th scope="col" className="p-2">زمان</th><th scope="col" className="p-2">وضعیت</th><th scope="col" className="p-2">اقدام</th>
 </tr></thead>
 <tbody>
 {rows.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-slate-400">{view === 'active' ? 'مدرک در انتظار بررسی نیست.' : 'مدرکی در بایگانی نیست.'}</td></tr>}
 {rows.map(r => (
 <tr key={r.id} className="border-t border-slate-100">
 <th scope="row" className="p-2 font-mono font-normal text-xs">{r.id}</th>
 <td className="p-2">{r.student}<span className="block font-mono text-3xs text-slate-400" dir="ltr">{r.nationalCode}</span></td>
 <td className="p-2 text-xs">{r.category} / {r.type}</td>
 <td className="p-2 text-xs">
 <a className="text-indigo-700 underline" href={'/api/archive/' + r.id} target="_blank" rel="noreferrer">{r.fileName}</a>
 </td>
 <td className="p-2 text-2xs"><QualityBadge status={r.qualityStatus} score={r.qualityScore} notes={r.qualityNotes} /></td>
 <td className="p-2 text-xs text-slate-500">{r.uploadedAt ? formatJalaliDateTime(r.uploadedAt) : '—'}</td>
 <td className="p-2">
 <span className={'badge ' + (props.stColor[r.status] ?? '')}>{props.stFa[r.status] ?? r.status}</span>
 {r.status === 'REJECTED' && r.reason && <span className="block text-3xs text-red-600">{r.reason}</span>}
 </td>
 <td className="p-2">
 <div className="flex gap-1 text-2xs">
 <button className="rounded-lg bg-emerald-100 px-2 py-1 text-emerald-800" disabled={busy} onClick={() => verify(r.id, 'VERIFIED')}>تایید</button>
 <button className="rounded-lg bg-red-100 px-2 py-1 text-red-700" disabled={busy} onClick={() => verify(r.id, 'REJECTED')}>رد</button>
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </div>
 );
}
