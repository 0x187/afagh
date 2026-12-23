'use client';

import { useMemo, useRef, useState, useTransition } from 'react';
import Button from '@/components/ui/Button';
import RequestArchiveTabs, { type RequestListView } from '@/components/RequestArchiveTabs';
import { THESIS_REQUEST_TERMINAL_STATUSES, splitActiveArchived } from '@/lib/request-status';
import { askConfirm, notify } from '@/lib/ui-feedback';
import { formatJalaliDate } from '@/lib/calendar';

type Supervisor = { id: number; supervisorName: string | null; majorName: string | null; remaining: number; areas: { id: number; title: string }[] };
type Attachment = { documentId: number; label: string | null; fileName: string };
type RequestRow = { id: number; status: string; academicYear: number; titleFa: string | null; supervisorName: string | null; researchAreaTitle: string | null; createdAt: string | null; supervisorDecisionNote: string | null; attachments: Attachment[] };
type Eligibility = { ok: boolean; mode: string; warning?: string; reason?: string };
type Res<T = unknown> = { ok: true } & T | { ok: false; error: string };

const STATUS: Record<string, string> = {
  SUBMITTED: 'در انتظار پاسخ استاد', SUPERVISOR_APPROVED: 'تأیید استاد', SUPERVISOR_REJECTED: 'ردشده توسط استاد',
  CONFIRMED: 'قطعی‌شده', RETURNED: 'ارجاع‌شده برای اصلاح', CANCELLED: 'لغوشده', EXPIRED: 'منقضی', SUPERSEDED: 'جایگزین‌شده',
};

/** سقف حجم هر فایل پیوست — هم‌راستا با سرویس بارگذاری (۱۰ مگابایت). */
const MAX_FILE_MB = 10;
const MAX_FILES = 5;

/** بارگذاری یک فایل در بایگانی الکترونیکی → شناسهٔ سند (همان مسیر پروپوزال). */
async function uploadAttachment(file: File, categoryId: number, studentUserId: number): Promise<{ docId: number } | { error: string }> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) return { error: `حجم «${file.name}» بیش از ${MAX_FILE_MB} مگابایت است.` };
  const fd = new FormData();
  fd.append('file', file);
  fd.append('studentUserId', String(studentUserId));
  fd.append('categoryId', String(categoryId));
  const resp = await fetch('/api/admin/archive/upload', { method: 'POST', body: fd });
  const j = (await resp.json()) as { ok?: boolean; docId?: number; error?: string };
  if (!j.ok || !j.docId) return { error: j.error || `بارگذاری «${file.name}» ناموفق بود.` };
  return { docId: j.docId };
}

export default function ThesisSupervisorClient({ studentUserId, quotaEnabled, eligibility, supervisors, requests, basisYear, basis, allowOtherEntryYears, defaultBasisYear, onSubmit, onCancel, onRevise, onAttachmentCategory }: {
  studentUserId: number;
  quotaEnabled: boolean;
  eligibility: Eligibility;
  supervisors: Supervisor[];
  requests: RequestRow[];
  basisYear: number;
  basis: 'ACADEMIC_YEAR' | 'STUDENT_ENTRY_YEAR';
  allowOtherEntryYears: boolean;
  defaultBasisYear: number;
  onSubmit: (input: { quotaId: number; requestedResearchAreaId?: number | null; titleFa: string; titleEn?: string; abstractText?: string; keywords?: string; attachments?: { documentId: number; label?: string | null }[] }) => Promise<Res<{ requestId: number; warning?: string }>>;
  onCancel: (input: { requestId: number }) => Promise<Res>;
  onRevise: (input: { requestId: number; titleFa?: string; titleEn?: string; abstractText?: string; keywords?: string; attachments?: { documentId: number; label?: string | null }[] }) => Promise<Res>;
  onAttachmentCategory: () => Promise<Res<{ categoryId: number }>>;
}) {
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState<number | ''>('');
  const [requestView, setRequestView] = useState<RequestListView>('active');
  const [areaId, setAreaId] = useState<number | ''>('');
  const [titleFa, setTitleFa] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [keywords, setKeywords] = useState('');
  const [abstractText, setAbstractText] = useState('');
  /* فایل‌های انتخاب‌شدهٔ فرم ثبت (هنوز بارگذاری نشده) */
  const fileRef = useRef<HTMLInputElement>(null);
  /* فرم اصلاحِ درخواستِ ارجاع‌شده */
  const [reviseId, setReviseId] = useState<number | null>(null);
  const [reviseTitle, setReviseTitle] = useState('');
  const [reviseAbstract, setReviseAbstract] = useState('');
  const reviseFileRef = useRef<HTMLInputElement>(null);
  const selectedSup = useMemo(() => supervisors.find((s) => s.id === selected) ?? null, [supervisors, selected]);

  const returned = useMemo(() => requests.find((r) => r.status === 'RETURNED') ?? null, [requests]);

  const collectFiles = async (files: FileList | null): Promise<{ documentId: number; label?: string | null }[] | null> => {
    if (!files || files.length === 0) return [];
    if (files.length > MAX_FILES) {
      notify(`حداکثر ${MAX_FILES} فایل پیوست مجاز است.`, 'error');
      return null;
    }
    const cat = await onAttachmentCategory();
    if (!cat.ok) {
      notify(cat.error, 'error');
      return null;
    }
    const out: { documentId: number; label?: string | null }[] = [];
    for (const f of Array.from(files)) {
      const up = await uploadAttachment(f, cat.categoryId, studentUserId);
      if ('error' in up) {
        notify(up.error, 'error');
        return null;
      }
      out.push({ documentId: up.docId, label: f.name });
    }
    return out;
  };

  const submit = () => start(async () => {
    if (!selected) return notify('یک استاد را انتخاب کنید.', 'error');
    if (titleFa.trim().length < 5) return notify('عنوان فارسی حداقل ۵ نویسه باشد.', 'error');
    const atts = await collectFiles(fileRef.current?.files ?? null);
    if (atts === null) return;
    const res = await onSubmit({
      quotaId: Number(selected),
      requestedResearchAreaId: areaId ? Number(areaId) : null,
      titleFa, titleEn: titleEn || undefined, abstractText: abstractText || undefined, keywords: keywords || undefined,
      attachments: atts.length ? atts : undefined,
    });
    if (!res.ok) return notify(((res.error || 'عملیات ناموفق بود.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : ' لطفاً دوباره تلاش کنید.')), 'error');
    if ('warning' in res && res.warning) notify(`درخواست ثبت شد ولی پیوست‌ها ثبت نشدند: ${res.warning}`, 'error');
    notify('درخواست ثبت شد و برای استاد ارسال شد.', 'success');
    window.location.reload();
  });

  const cancel = (r: RequestRow) => start(async () => {
    const ok = await askConfirm({ title: 'درخواست لغو شود؟ ظرفیت رزروشده آزاد می‌شود. (پس از تأیید استاد، لغو ممکن نیست)' });
    if (!ok) return;
    const res = await onCancel({ requestId: r.id });
    if (!res.ok) return notify(((res.error || 'عملیات ناموفق بود.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : ' لطفاً دوباره تلاش کنید.')), 'error');
    notify('درخواست لغو شد.', 'success');
    window.location.reload();
  });

  const openRevise = (r: RequestRow) => {
    setReviseId(r.id);
    setReviseTitle(r.titleFa ?? '');
    setReviseAbstract('');
  };

  const sendRevise = () => start(async () => {
    if (!reviseId) return;
    if (reviseTitle.trim().length < 5) return notify('عنوان فارسی حداقل ۵ نویسه باشد.', 'error');
    const atts = await collectFiles(reviseFileRef.current?.files ?? null);
    if (atts === null) return;
    const res = await onRevise({
      requestId: reviseId,
      titleFa: reviseTitle,
      abstractText: reviseAbstract || undefined,
      attachments: atts,
    });
    if (!res.ok) return notify(((res.error || 'عملیات ناموفق بود.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : ' لطفاً دوباره تلاش کنید.')), 'error');
    notify('اصلاحات ثبت شد و درخواست برای استاد ارسال مجدد شد.', 'success');
    window.location.reload();
  });

  const fmtDate = (v: string | null) => v ? formatJalaliDate(v) : '—';
  const canSubmit = quotaEnabled && eligibility.ok && !requests.some((r) => ['SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED', 'RETURNED'].includes(r.status));

  /* درخواست‌های ردشده/لغوشده/منقضی از فهرست اصلی جدا می‌شوند. */
  const { active: activeRequests, archived: archivedRequests } = useMemo(
    () => splitActiveArchived(requests, (r) => r.status, THESIS_REQUEST_TERMINAL_STATUSES),
    [requests],
  );
  const visibleRequests = requestView === 'active' ? activeRequests : archivedRequests;

  const years = Array.from({ length: 6 }, (_, i) => defaultBasisYear - 2 + i);
  const attachmentLinks = (r: RequestRow) => (
    r.attachments.length > 0 && (
      <div className="text-xs mt-1">
        {r.attachments.map((a) => (
          <a key={a.documentId} href={`/api/archive/${a.documentId}`} target="_blank" rel="noreferrer"
            className="inline-block mr-1 mb-1 px-2 py-0.5 rounded bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200">
            
            <span aria-hidden="true">📎</span> {a.label || a.fileName}
          </a>
        ))}
      </div>
    )
  );

  return (
    <div className="space-y-4">
      {allowOtherEntryYears && basis === 'STUDENT_ENTRY_YEAR' && (
        <div className="card p-3 flex items-center gap-3 text-sm">
          <span className="text-slate-600">سال مبنا (ورودی):</span>
          <select className="input !py-1 !px-2 w-36" value={basisYear} onChange={(e) => { window.location.href = `?year=${e.target.value}`; }}>
            {years.map((y) => <option key={y} value={y}>{`${y}-${y + 1}`}</option>)}
          </select>
          <span className="text-xs text-slate-500">ادمین اجازهٔ مشاهده/درخواست سهمیهٔ ورودی‌های دیگر را داده است.</span>
        </div>
      )}
      {!quotaEnabled && <div className="card p-4 bg-slate-50 text-slate-700 text-sm">جریان سهمیهٔ راهنمایی برای این دانشگاه هنوز فعال نشده است. در صورت نیاز با کارشناس آموزش تماس بگیرید.</div>}
      {eligibility.reason && <div className="card p-4 bg-rose-50 text-rose-800 border-rose-200 text-sm">{eligibility.reason}</div>}
      {eligibility.warning && <div className="card p-4 bg-amber-50 text-amber-800 border-amber-200 text-sm">{eligibility.warning}</div>}

      {/* درخواستِ ارجاع‌شده — پیام روشن + فرم اصلاح */}
      {returned && (
        <div className="card p-4 border-amber-300 bg-amber-50 space-y-3">
          <div className="text-sm font-extrabold text-amber-900">
            
            <span aria-hidden="true">🔄</span> استاد راهنمای انتخابی، درخواست شما را برای اصلاح ارجاع داده است.
          </div>
          {returned.supervisorDecisionNote && (
            <div className="text-xs text-amber-900 bg-white border border-amber-200 rounded-lg p-2">
              <span className="font-bold">دلیل استاد:</span> {returned.supervisorDecisionNote}
            </div>
          )}
          {reviseId === returned.id ? (
            <div className="space-y-3 bg-white rounded-xl border border-amber-200 p-3">
              <label className="block text-sm space-y-1">
                <span className="text-slate-600">عنوان اصلاح‌شده <span className="text-rose-600">*</span></span>
                <input className="input w-full" value={reviseTitle} onChange={(e) => setReviseTitle(e.target.value)} maxLength={300} />
              </label>
              <label className="block text-sm space-y-1">
                <span className="text-slate-600">چکیدهٔ اصلاح‌شده (اختیاری)</span>
                <textarea className="input w-full min-h-24" value={reviseAbstract} onChange={(e) => setReviseAbstract(e.target.value)} maxLength={4000} />
              </label>
              <label className="block text-xs text-slate-600">
                پیوست جدید (اختیاری — تا {MAX_FILES} فایل، هر فایل حداکثر {MAX_FILE_MB} مگابایت)
                <input ref={reviseFileRef} type="file" multiple className="input w-full mt-1" />
              </label>
              <div className="flex gap-2">
                <Button onClick={sendRevise} disabled={pending}>ارسال مجدد به استاد</Button>
                <Button variant="secondary" onClick={() => setReviseId(null)} disabled={pending}>انصراف</Button>
              </div>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => openRevise(returned)} disabled={pending}>اصلاح و ارسال مجدد</Button>
          )}
        </div>
      )}

      {canSubmit && (
        <div className="card p-4 space-y-4">
          <div className="font-bold text-sm">انتخاب استاد و ثبت درخواست</div>
          <div className="grid md:grid-cols-2 gap-3">
            {supervisors.map((s) => (
              <button key={s.id} type="button" onClick={() => { setSelected(s.id); setAreaId(''); }}
                className={`text-right border rounded-xl p-3 transition ${selected === s.id ? 'border-teal-600 bg-teal-50' : 'border-slate-200 bg-white'}`}>
                <div className="font-medium">{s.supervisorName ?? 'استاد'}</div>
                <div className="text-xs text-slate-500 mt-1">{s.majorName ?? ''} • ظرفیت باقی‌مانده: {s.remaining.toLocaleString('fa-IR')}</div>
                {s.areas.length > 0 && <div className="flex flex-wrap gap-1 mt-2">{s.areas.map((a) => <span key={a.id} className="text-2xs px-2 py-0.5 rounded bg-slate-100">{a.title}</span>)}</div>}
              </button>
            ))}
            {supervisors.length === 0 && <div className="text-sm text-slate-500">در حال حاضر استادی با ظرفیت آزاد برای رشتهٔ شما یافت نشد.</div>}
          </div>

          {selectedSup && (
            <div className="grid md:grid-cols-2 gap-3">
              {selectedSup.areas.length > 0 && (
                <label className="text-sm space-y-1 md:col-span-2">
                  <div className="text-slate-600">حوزهٔ پژوهشی (اختیاری)</div>
                  <select className="input w-full" value={areaId} onChange={(e) => setAreaId(Number(e.target.value) || '')}>
                    <option value="">بدون انتخاب حوزه</option>
                    {selectedSup.areas.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                  </select>
                </label>
              )}
              <label className="text-sm space-y-1 md:col-span-2">
                <div className="text-slate-600">عنوان فارسی پیشنهادی <span className="text-rose-600">*</span></div>
                <input className="input w-full" value={titleFa} onChange={(e) => setTitleFa(e.target.value)} maxLength={300} />
              </label>
              <label className="text-sm space-y-1">
                <div className="text-slate-600">عنوان انگلیسی (اختیاری)</div>
                <input className="input w-full" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} maxLength={300} dir="ltr" />
              </label>
              <label className="text-sm space-y-1">
                <div className="text-slate-600">کلیدواژه‌ها (اختیاری)</div>
                <input className="input w-full" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
              </label>
              <label className="text-sm space-y-1 md:col-span-2">
                <div className="text-slate-600">چکیدهٔ اولیه (اختیاری)</div>
                <textarea className="input w-full min-h-28" value={abstractText} onChange={(e) => setAbstractText(e.target.value)} maxLength={4000} />
              </label>
              <label className="text-xs text-slate-600 space-y-1 md:col-span-2">
                <div>پیوست‌ها (اختیاری — پیشینهٔ تحقیق و…؛ تا {MAX_FILES} فایل، هر فایل حداکثر {MAX_FILE_MB} مگابایت)</div>
                <input ref={fileRef} type="file" multiple className="input w-full" />
              </label>
            </div>
          )}
          <Button onClick={submit} disabled={pending || !selected}>ثبت درخواست</Button>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RequestArchiveTabs
            view={requestView}
            activeCount={activeRequests.length}
            archivedCount={archivedRequests.length}
            onChange={setRequestView}
            activeLabel="درخواست‌های فعال"
            archivedLabel="ردشده / لغوشده"
          />
          <span className="text-xs text-slate-500">
            {requestView === 'active'
              ? 'درخواست‌هایی که در جریان بررسی هستند.'
              : 'درخواست‌های پایانی‌یافته — فقط برای پیگیری و سابقه.'}
          </span>
        </div>
        <div className="card p-0 overflow-x-auto">
          <table className="w-full text-sm rt">
              <caption className="sr-only">جدول درخواست‌های استاد راهنما</caption>
            <thead className="bg-slate-50 text-slate-600">
              <tr><th scope="col" className="p-3 text-right">استاد</th><th scope="col" className="p-3 text-right">عنوان</th><th scope="col" className="p-3">وضعیت</th><th scope="col" className="p-3">تاریخ</th><th scope="col" className="p-3">عملیات</th></tr>
            </thead>
            <tbody>
              {visibleRequests.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="p-3">{r.supervisorName ?? '—'}{r.researchAreaTitle && <div className="text-xs text-slate-500">حوزه: {r.researchAreaTitle}</div>}</td>
                  <td className="p-3">
                    {r.titleFa ?? '—'}
                    {r.supervisorDecisionNote && <div className={`text-xs mt-1 ${r.status === 'RETURNED' ? 'text-amber-800 font-bold' : 'text-amber-700'}`}>توضیح استاد: {r.supervisorDecisionNote}</div>}
                    {attachmentLinks(r)}
                  </td>
                  <td className="p-3 text-center"><span className={`px-2 py-1 rounded text-xs ${r.status === 'RETURNED' ? 'bg-amber-100 text-amber-800 font-bold' : 'bg-slate-100'}`}>{STATUS[r.status] ?? r.status}</span></td>
                  <td className="p-3 text-center">{fmtDate(r.createdAt)}</td>
                  <td className="p-3 text-center">
                    {/* لغو فقط پیش از پاسخ استاد ممکن است */}
                    {requestView === 'active' && r.status === 'SUBMITTED' && <Button size="sm" variant="danger" onClick={() => cancel(r)} disabled={pending}>لغو</Button>}
                    {requestView === 'active' && r.status === 'RETURNED' && <Button size="sm" onClick={() => openRevise(r)} disabled={pending}>اصلاح و ارسال مجدد</Button>}
                  </td>
                </tr>
              ))}
              {visibleRequests.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-slate-500">
                  {requestView === 'active' ? 'درخواست فعالی ثبت نشده است.' : 'درخواست ردشده/لغوشده‌ای ثبت نشده است.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
