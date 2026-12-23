'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { QUALITY_STATUS_FA, type ClientQualityMetrics } from '@/lib/document-quality';
import { toJalaliDisplay } from '@/lib/shamsi';

export type StudentRequestRow = {
  id: number;
  title: string;
  note: string | null;
  status: string;
  dueDate: string | null;
  createdAt: string | null;
  qualityStatus: string | null;
  qualityScore: number | null;
  qualityNotes: string | null;
  expertNote: string | null;
  documentId: number | null;
};

const STATUS_FA: Record<string, string> = {
  PENDING: 'در انتظار بارگذاری',
  UPLOADED: 'بارگذاری شد — در انتظار تأیید کارشناس',
  APPROVED: 'تأیید شد و در بایگانی اصلی ثبت شد',
  REJECTED: 'رد شد — نیاز به بارگذاری مجدد',
  CANCELLED: 'لغو شد',
};
const STATUS_CLS: Record<string, string> = {
  PENDING: 'bg-amber-100 text-amber-900',
  UPLOADED: 'bg-sky-100 text-sky-900',
  APPROVED: 'bg-emerald-100 text-emerald-800',
  REJECTED: 'bg-red-100 text-red-700',
  CANCELLED: 'bg-slate-100 text-slate-500',
};
const Q_CLS: Record<string, string> = {
  PASS: 'bg-emerald-100 text-emerald-800',
  WARN: 'bg-amber-100 text-amber-900',
  FAIL: 'bg-red-100 text-red-700',
};

/** تحلیل وضوح/روشنایی/ابعاد تصویر در مرورگر (بدون ارسال فایل) */
async function analyzeImageClient(file: File): Promise<ClientQualityMetrics | null> {
  if (!file.type.startsWith('image/')) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('load failed'));
      img.src = url;
    });
    const width = img.naturalWidth || 0;
    const height = img.naturalHeight || 0;
    const maxSide = 700;
    const scale = Math.min(1, maxSide / Math.max(1, width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { width, height };
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) {
      const g = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      gray[i] = g; sum += g;
    }
    const brightness = sum / Math.max(1, w * h);
    // واریانس لاپلاسین = سنجهٔ وضوح لبه‌ها
    let lapSum = 0, lapSq = 0, n = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
        lapSum += lap; lapSq += lap * lap; n++;
      }
    }
    const mean = n ? lapSum / n : 0;
    const sharpness = n ? lapSq / n - mean * mean : 0;
    return { width, height, sharpness: Math.max(0, sharpness), brightness };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function faDate(iso: string | null): string {
  // گارد شمسی + مستقل از منطقهٔ زمانی مرورگر (برچسب میلادی/شمسی هر دو).
  return toJalaliDisplay(iso);
}

export default function DocumentRequestUploader({ requests }: { requests: StudentRequestRow[] }) {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Record<number, ClientQualityMetrics | null>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [okMsg, setOkMsg] = useState<Record<number, string>>({});
  const inputs = useRef<Record<number, HTMLInputElement | null>>({});

  async function onPick(requestId: number, file: File | null) {
    setErrors(e => ({ ...e, [requestId]: '' }));
    setOkMsg(m => ({ ...m, [requestId]: '' }));
    if (!file) { setMetrics(m => ({ ...m, [requestId]: null })); return; }
    const m = await analyzeImageClient(file);
    setMetrics(prev => ({ ...prev, [requestId]: m }));
  }

  async function upload(requestId: number) {
    const file = inputs.current[requestId]?.files?.[0];
    if (!file) { setErrors(e => ({ ...e, [requestId]: 'ابتدا فایل مدرک را انتخاب کنید.' })); return; }
    setBusyId(requestId);
    setErrors(e => ({ ...e, [requestId]: '' }));
    try {
      const fd = new FormData();
      fd.append('requestId', String(requestId));
      fd.append('file', file);
      const m = metrics[requestId];
      if (m) fd.append('clientQuality', JSON.stringify(m));
      const r = await fetch('/api/student/document-requests/upload', { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        const q = j.quality;
        setOkMsg(msg => ({
          ...msg,
          [requestId]: '✓ مدرک بارگذاری شد' + (q ? ` — بررسی خودکار کیفیت: ${QUALITY_STATUS_FA[q.status] ?? q.status} (امتیاز ${q.score})` : '') + '؛ در انتظار بررسی کارشناس بایگانی.',
        }));
        router.refresh();
      } else {
        const issues = j.quality?.issues?.length ? ` (${j.quality.issues.join(' | ')})` : '';
        const next = j.nextStep ? ` ${j.nextStep}` : ' لطفاً دوباره تلاش کنید. اگر مشکل ادامه داشت با کارشناس آموزش تماس بگیرید.';
        setErrors(e => ({ ...e, [requestId]: ((j.error ?? 'بارگذاری فایل انجام نشد.') + issues + next) }));
      }
    } catch {
      setErrors(e => ({ ...e, [requestId]: 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره برای بارگذاری تلاش کنید.' }));
    } finally {
      setBusyId(null);
    }
  }

  if (requests.length === 0) return null;

  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-bold"><span aria-hidden="true">📩</span> مدارک درخواستی آموزش از شما</h2>
        <p className="mt-1 text-xs text-slate-500">
          مدارکی که کارشناسان از شما خواسته‌اند این‌جا نمایش داده می‌شود. پس از بارگذاری، کیفیت فایل (ابعاد، وضوح و حجم)
          به‌صورت خودکار بررسی می‌شود و سپس کارشناس بایگانی آن را تأیید یا رد می‌کند؛ با تأیید، مدرک در بایگانی اصلی شما ثبت می‌شود.
        </p>
      </div>

      <div className="space-y-3">
        {requests.map(rq => {
          const canUpload = rq.status === 'PENDING' || rq.status === 'REJECTED';
          const m = metrics[rq.id];
          return (
            <div key={rq.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-sm text-slate-900">{rq.title}</span>
                  {rq.note && <p className="mt-0.5 text-2xs text-slate-600">{rq.note}</p>}
                  <p className="mt-0.5 text-3xs text-slate-400">
                    درخواست: {faDate(rq.createdAt)}{rq.dueDate ? ` · مهلت بارگذاری: ${faDate(rq.dueDate)}` : ''}
                  </p>
                </div>
                <span className={'badge ' + (STATUS_CLS[rq.status] ?? 'bg-slate-100 text-slate-600')}>
                  {STATUS_FA[rq.status] ?? rq.status}
                </span>
              </div>

              {rq.expertNote && rq.status === 'REJECTED' && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-2xs text-red-800">
                  دلیل رد توسط کارشناس: {rq.expertNote}
                </p>
              )}

              {(rq.qualityStatus || rq.qualityNotes) && (
                <div className="flex flex-wrap items-center gap-2 text-2xs">
                  {rq.qualityStatus && (
                    <span className={'rounded px-1.5 py-0.5 font-bold ' + (Q_CLS[rq.qualityStatus] ?? 'bg-slate-100')}>
                      بررسی خودکار کیفیت: {QUALITY_STATUS_FA[rq.qualityStatus] ?? rq.qualityStatus}
                      {rq.qualityScore != null ? ` (${rq.qualityScore} از ۱۰۰)` : ''}
                    </span>
                  )}
                  {rq.qualityNotes && <span className="text-slate-600">{rq.qualityNotes}</span>}
                </div>
              )}

              {rq.documentId && (
                <a className="inline-block text-2xs font-bold text-indigo-700 underline" href={'/api/archive/' + rq.documentId} target="_blank" rel="noreferrer">
                  مشاهدهٔ فایل بارگذاری‌شده
                </a>
              )}

              {canUpload && (
                <div className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-white p-2.5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      ref={el => { inputs.current[rq.id] = el; }}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={e => onPick(rq.id, e.target.files?.[0] ?? null)}
                      className="input text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => upload(rq.id)}
                      disabled={busyId === rq.id}
                      className="btn-primary shrink-0"
                    >
                      {busyId === rq.id ? 'در حال بارگذاری…' : rq.status === 'REJECTED' ? 'بارگذاری مجدد' : 'بارگذاری مدرک'}
                    </button>
                  </div>
                  {m && (
                    <div className="text-2xs text-slate-600 leading-5">
                      پیش‌بررسی در مرورگر: ابعاد {m.width ?? '—'}×{m.height ?? '—'} پیکسل
                      {typeof m.sharpness === 'number' && (
                        <> · وضوح: {m.sharpness >= 120 ? 'مناسب' : m.sharpness >= 40 ? 'متوسط' : 'تار (نیاز به عکس واضح‌تر)'}</>
                      )}
                      {typeof m.brightness === 'number' && (
                        <> · روشنایی: {m.brightness < 60 ? 'کم' : m.brightness > 225 ? 'زیاد' : 'مناسب'}</>
                      )}
                    </div>
                  )}
                  <p className="text-3xs text-slate-400">
                    فرمت‌های مجاز: JPG، PNG، WebP یا PDF — حداکثر ۱۰ مگابایت. فایل‌های تار، خیلی کوچک یا خیلی تاریک به‌صورت خودکار رد می‌شوند.
                  </p>
                </div>
              )}

              {errors[rq.id] && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-2xs font-bold text-red-800">{errors[rq.id]}</p>
              )}
              {okMsg[rq.id] && (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-2xs font-bold text-emerald-900">{okMsg[rq.id]}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
