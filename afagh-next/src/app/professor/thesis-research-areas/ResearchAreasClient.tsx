'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Button from '@/components/ui/Button';
import { faDigits } from '@/lib/calendar';
import { askConfirm, notify } from '@/lib/ui-feedback';

type Quota = { id: number; majorName: string | null; academicYear: number; status: string };
type Area = { id: number; quotaId: number | null; title: string; description: string | null; keywords: string | null; isActive: boolean; sortOrder: number };
type Res<T = unknown> = { ok: true } & T | { ok: false; error: string };

export default function ResearchAreasClient({ quotas, areas, onCreate, onUpdate, onDeactivate }: {
  quotas: Quota[];
  areas: Area[];
  onCreate: (input: { quotaId: number; title: string; description?: string; keywords?: string; sortOrder?: number }) => Promise<Res<{ id: number }>>;
  onUpdate: (input: { id: number; title?: string; description?: string | null; keywords?: string | null; isActive?: boolean; sortOrder?: number | null }) => Promise<Res>;
  onDeactivate: (input: { id: number }) => Promise<Res>;
}) {
  const router = useRouter();
  const approved = quotas.filter((q) => q.status === 'APPROVED');
  const [pending, start] = useTransition();
  const [quotaId, setQuotaId] = useState<number | ''>(approved[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [keywords, setKeywords] = useState('');

  const create = () => start(async () => {
    if (!quotaId) return notify('سهمیهٔ تأییدشده را انتخاب کنید.', 'error');
    if (title.trim().length < 3) return notify('عنوان حداقل ۳ نویسه باشد.', 'error');
    const res = await onCreate({ quotaId: Number(quotaId), title, description: description || undefined, keywords: keywords || undefined });
    if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
    notify('حوزهٔ پژوهشی ثبت شد.', 'success');
    setTitle(''); setDescription(''); setKeywords('');
    router.refresh();
  });

  const toggle = (a: Area) => start(async () => {
    const res = await onUpdate({ id: a.id, isActive: !a.isActive });
    if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
    notify(a.isActive ? 'غیرفعال شد.' : 'فعال شد.', 'success');
    router.refresh();
  });

  const remove = (a: Area) => start(async () => {
    const ok = await askConfirm({ title: `حوزهٔ «${a.title}» غیرفعال شود؟` });
    if (!ok) return;
    const res = await onDeactivate({ id: a.id });
    if (!res.ok) return notify(((res.error || 'عملیات انجام نشد.') + ((res as any).nextStep ? ' ' + (res as any).nextStep : '')), 'error');
    notify('حوزه غیرفعال شد.', 'success');
    router.refresh();
  });

  return (
    <div className="space-y-4">
      {approved.length === 0 && (
        <div className="card p-4 text-amber-800 bg-amber-50 border-amber-200 text-sm">
          سهمیهٔ تأییدشده برای سال تحصیلی انتخاب‌شده ندارید؛ پس از تأیید معاون آموزش می‌توانید حوزهٔ پژوهشی ثبت کنید.
        </div>
      )}
      <div className="card p-4 space-y-3">
        <div className="font-bold text-sm">ثبت حوزهٔ پژوهشی جدید</div>
        <div className="grid md:grid-cols-2 gap-3">
          <label className="text-sm space-y-1">
            <div className="text-slate-600">سهمیهٔ تأییدشده</div>
            <select className="input w-full" value={quotaId} onChange={(e) => setQuotaId(Number(e.target.value) || '')} disabled={approved.length === 0}>
              <option value="">انتخاب...</option>
              {approved.map((q) => <option key={q.id} value={q.id}>{q.majorName ?? 'رشته'} — {faDigits(q.academicYear)}</option>)}
            </select>
          </label>
          <label className="text-sm space-y-1">
            <div className="text-slate-600">عنوان</div>
            <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </label>
          <label className="text-sm space-y-1 md:col-span-2">
            <div className="text-slate-600">توضیح</div>
            <textarea className="input w-full min-h-24" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
          </label>
          <label className="text-sm space-y-1 md:col-span-2">
            <div className="text-slate-600">کلیدواژه‌ها</div>
            <input className="input w-full" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="با ویرگول جدا کنید" />
          </label>
        </div>
        <Button onClick={create} disabled={pending || approved.length === 0}>ثبت حوزه</Button>
      </div>

      <div className="card p-0 overflow-x-auto">
        <table className="w-full text-sm rt">
              <caption className="sr-only">جدول حوزه‌های پژوهشی</caption>
          <thead className="bg-slate-50 text-slate-600">
            <tr><th scope="col" className="p-3 text-right">عنوان</th><th scope="col" className="p-3 text-right">توضیح/کلیدواژه</th><th scope="col" className="p-3">وضعیت</th><th scope="col" className="p-3">عملیات</th></tr>
          </thead>
          <tbody>
            {areas.map((a) => (
              <tr key={a.id} className="border-t">
                <td className="p-3 font-medium">{a.title}</td>
                <td className="p-3 text-slate-600"><div>{a.description ?? '—'}</div>{a.keywords && <div className="text-xs mt-1">{a.keywords}</div>}</td>
                <td className="p-3 text-center">{a.isActive ? <span className="text-emerald-700">فعال</span> : <span className="text-slate-500">غیرفعال</span>}</td>
                <td className="p-3 text-center">
                  <div className="flex gap-2 justify-center">
                    <Button size="sm" variant="secondary" onClick={() => toggle(a)} disabled={pending}>{a.isActive ? 'غیرفعال' : 'فعال'}</Button>
                    {a.isActive && <Button size="sm" variant="danger" onClick={() => remove(a)} disabled={pending}>حذف</Button>}
                  </div>
                </td>
              </tr>
            ))}
            {areas.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-slate-500">حوزه‌ای ثبت نشده است.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
