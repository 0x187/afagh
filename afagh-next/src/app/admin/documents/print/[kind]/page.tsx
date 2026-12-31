import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { getPrintIssuer } from '@/lib/print-issuer';
import PrintIssuerFooter from '@/components/PrintIssuerFooter';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { DOC_KIND_BY_CODE, isDocKind, renderDocTemplate } from '@/lib/doc-template';
import { buildDocVars, findStudentIdByCode } from '@/lib/doc-template-server';
import StudentDocSearch from './StudentDocSearch';
import DocPrintButton from './DocPrintButton';

export const dynamic = 'force-dynamic';

/**
 * چاپ سند بر پایهٔ پروندهٔ دانشجو (فعلاً گواهی اشتغال به تحصیل).
 *
 * مسیر: /admin/documents/print/ENROLLMENT_CERT?studentCode=40123456
 * برای اسناد مدرک (دانشنامه/گواهی موقت/ریزنمرات) مسیر اختصاصی
 * /admin/graduation/degree-print/[id] استفاده می‌شود.
 */
export default async function StudentDocPrintPage(props: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ studentId?: string; studentCode?: string }>;
}) {
  await requireRole(['ADMIN', 'GRADUATEAFFAIRS']);
  const { kind } = await props.params;
  if (!isDocKind(kind)) notFound();
  const meta = DOC_KIND_BY_CODE[kind];
  if (meta.dataSource !== 'STUDENT') {
    // اسناد مدرک از مسیر اختصاصی خودشان (با شناسهٔ مدرک) چاپ می‌شوند
    redirect('/admin/graduation');
  }

  const sp = await props.searchParams;
  const uni = await getCurrentUniversity().catch(() => null);
  const uniId = isRealUniversityId(uni?.id ?? null) ? (uni as { id: number }).id : null;

  let studentId = Number(sp.studentId ?? '') || null;
  if (!studentId && sp.studentCode) studentId = await findStudentIdByCode(sp.studentCode, uniId);

  return (
    <div className="p-3 sm:p-4 space-y-3" dir="rtl">
      <div className="card p-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div>
          <h1 className="text-sm font-black text-slate-800">{meta.title}</h1>
          <p className="text-2xs text-slate-500 font-bold mt-0.5">{meta.hint}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link prefetch={false} href="/admin/documents/templates" className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">قالب اسناد</Link>
          <Link prefetch={false} href="/admin/graduation" className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">← بازگشت</Link>
        </div>
      </div>

      {!studentId ? (
        <div className="card p-4 space-y-2">
          <h2 className="text-xs font-black text-slate-800">دانشجو را انتخاب کنید</h2>
          <p className="text-2xs text-slate-600 leading-6">
            با شمارهٔ دانشجویی جست‌وجو کنید؛ سند با دادهٔ همین دانشجو و قالب تعریف‌شده ساخته می‌شود.
            {sp.studentCode ? ' دانشجویی با این شماره در دانشگاه فعال یافت نشد.' : ''}
          </p>
          <StudentDocSearch kind={kind} />
        </div>
      ) : (
        <StudentDocBody kind={kind} studentId={studentId} uniId={uniId} />
      )}
    </div>
  );
}

async function StudentDocBody({ kind, studentId, uniId }: { kind: string; studentId: number; uniId: number | null }) {
  const issuer = await getPrintIssuer();
  if (!isDocKind(kind)) notFound();
  const built = await buildDocVars({ kind, universityId: uniId, studentId }).catch((e: unknown) => {
    return { error: e instanceof Error ? e.message : 'ساخت سند ناموفق بود.' };
  });
  if ('error' in built) {
    return <div className="card p-3 bg-rose-50 text-rose-800 text-xs font-bold">{built.error}</div>;
  }

  const { vars, def } = built;
  const isDocx = def.kind === 'DOCX' && def.hasDocx;
  const html = isDocx ? '' : renderDocTemplate(def.template, vars);
  const width = def.orientation === 'landscape' ? '297mm' : '210mm';

  return (
    <>
      <div className="card p-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="text-2xs text-slate-600 font-bold">
          {vars.fullName} — {vars.studentCode} · {vars.major} · {vars.termTitle}
          <span className="text-slate-400"> · قالب: {isDocx ? 'ورد' : def.source === 'DEFAULT' ? 'پیش‌فرض' : 'تعریف‌شده'}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isDocx ? (
            <>
              <a href={`/admin/documents/print/${kind}/docx?studentId=${studentId}`} className="px-4 py-2 rounded-lg bg-indigo-800 text-white text-xs font-black"><span aria-hidden="true">⬇️</span> دانلود Word</a>
              <a href={`/admin/documents/print/${kind}/docx?studentId=${studentId}&sample=1`} className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">خروجی آزمایشی</a>
            </>
          ) : (
            <DocPrintButton orientation={def.orientation} />
          )}
          {vars.qrUrl ? (
            <a href={vars.qrUrl} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg bg-slate-100 text-xs font-black text-slate-700">استعلام</a>
          ) : null}
        </div>
      </div>

      {isDocx ? (
        <div className="card p-4 text-2xs text-slate-600 leading-6 print:hidden">
          قالب این سند فایل ورد است؛ با «دانلود Word» فایل پرشده را بگیرید و از Word چاپ/PDF بگیرید.
        </div>
      ) : (
        <div className="print-area transcript-print-area mx-auto bg-white shadow" style={{ width, maxWidth: '100%' }}>
          <div dangerouslySetInnerHTML={{ __html: html }} />
          {/* صادرکنندهٔ نسخه — داخل ناحیهٔ چاپی تا روی کاغذ بیاید */}
          <PrintIssuerFooter issuer={issuer} className="border-t border-slate-300 px-4 py-1 text-[12px] text-slate-600 print:text-black" />
        </div>
      )}
    </>
  );
}
