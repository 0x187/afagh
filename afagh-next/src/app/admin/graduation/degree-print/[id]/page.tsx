import { notFound } from 'next/navigation';
import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { getPrintIssuer } from '@/lib/print-issuer';
import PrintIssuerFooter from '@/components/PrintIssuerFooter';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { DEGREE_TYPE_LABELS } from '@/lib/degree-labels';
import { degreeTypeToKind, isDocKind, renderDocTemplate } from '@/lib/doc-template';
import { buildDocVars, loadIssuedDegree } from '@/lib/doc-template-server';
import { faDigits } from '@/lib/calendar';
import PrintDegreeButton from './PrintDegreeButton';

export const dynamic = 'force-dynamic';

/**
 * چاپ سندِ مدرکِ صادرشده با قالبِ تعریف‌شده (HTML یا Word).
 * دسترسی فقط نقش آموزش؛ دانش‌آموخته از پورتال فقط سریال/کد استعلام می‌بیند.
 */
export default async function DegreePrintPage(props: { params: Promise<{ id: string }> }) {
  await requireRole(['ADMIN', 'GRADUATEAFFAIRS']);
  const issuer = await getPrintIssuer();
  const { id } = await props.params;
  const degreeId = Number(id);
  if (!Number.isFinite(degreeId) || degreeId <= 0) notFound();

  const uni = await getCurrentUniversity().catch(() => null);
  const uniId = isRealUniversityId(uni?.id ?? null) ? (uni as { id: number }).id : null;

  const degree = await loadIssuedDegree(degreeId, uniId);
  if (!degree) notFound();

  const kind = degreeTypeToKind(degree.degreeType);
  if (!isDocKind(kind)) notFound();

  const { vars, def } = await buildDocVars({ kind, universityId: uniId, degree });
  const isDocx = def.kind === 'DOCX' && def.hasDocx;
  const html = isDocx ? '' : renderDocTemplate(def.template, vars);
  const width = def.orientation === 'landscape' ? '297mm' : '210mm';
  const degreeLabel = DEGREE_TYPE_LABELS[degree.degreeType as keyof typeof DEGREE_TYPE_LABELS] ?? degree.degreeType;

  return (
    <div className="p-3 sm:p-4 space-y-3" dir="rtl">
      <div className="card p-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div>
          <h1 className="text-sm font-black text-slate-800">{degreeLabel} — {vars.fullName}</h1>
          <p className="text-2xs text-slate-500 font-bold mt-0.5">
            سریال <span dir="ltr" className="font-mono">{degree.serialNo}</span> · قالب: {isDocx ? 'فایل ورد (mail merge)' : def.source === 'DEFAULT' ? 'پیش‌فرض سیستم' : def.source === 'GLOBAL' ? 'تعریف سراسری' : 'تعریف این دانشگاه'}
            {degree.revokedAt ? <>{" · "}<span aria-hidden="true">{"⚠️"}</span>{" این سند باطل شده است"}</> : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isDocx ? (
            <>
              <a href={`/admin/graduation/degree-print/${degree.id}/docx`} className="px-4 py-2 rounded-lg bg-indigo-800 text-white text-xs font-black"><span aria-hidden="true">⬇️</span> دانلود Word سند</a>
              <a href={`/admin/graduation/degree-print/${degree.id}/docx?sample=1`} className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">خروجی آزمایشی</a>
            </>
          ) : (
            <PrintDegreeButton orientation={def.orientation} />
          )}
          {vars.qrUrl ? (
            <a href={vars.qrUrl} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">استعلام عمومی</a>
          ) : null}
          <Link prefetch={false} href="/admin/documents/templates" className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">قالب اسناد</Link>
          <Link prefetch={false} href="/admin/graduation" className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">← بازگشت</Link>
        </div>
      </div>

      {degree.revokedAt && (
        <div className="card p-3 bg-rose-50 text-rose-800 text-xs font-bold print:hidden">
          این مدرک در تاریخ {faDigits(String(degree.revokedAt))} باطل شده است{degree.revokeReason ? ` — دلیل: ${degree.revokeReason}` : ''}. چاپ مجدد آن فقط برای بایگانی است.
        </div>
      )}

      {isDocx ? (
        <div className="card p-4 space-y-2 print:hidden">
          <h2 className="text-xs font-black text-slate-800">قالب این مدرک فایل ورد است</h2>
          <p className="text-2xs text-slate-600 leading-6">
            با «دانلود Word سند» فایل .docx پرشده با دادهٔ همین دانشجو دریافت می‌شود؛ در Word باز کنید و چاپ/PDF بگیرید.
            «خروجی آزمایشی» همان فایل را با دادهٔ نمونه می‌دهد.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-2xs">
            {[
              ['نام', vars.fullName], ['شمارهٔ دانشجویی', vars.studentCode], ['رشته', vars.major],
              ['مقطع', vars.degree], ['معدل', vars.gpa], ['واحد گذرانده', vars.passedUnits],
              ['سریال', vars.serialNo], ['کد استعلام', vars.verifyCode],
              ['کد صحت وزارت', vars.ministryCode], ['تاریخ صدور', vars.issuedAtJalali],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 border-b border-slate-100 py-1">
                <span className="text-slate-500 font-bold">{k}</span>
                <span className="text-slate-800 font-bold">{v}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="print-area transcript-print-area mx-auto bg-white shadow" style={{ width, maxWidth: '100%' }}>
          <div dangerouslySetInnerHTML={{ __html: html }} />
          <PrintIssuerFooter issuer={issuer} className="border-t border-slate-300 px-4 py-1 text-[12px] text-slate-600 print:text-black" />
        </div>
      )}
    </div>
  );
}
