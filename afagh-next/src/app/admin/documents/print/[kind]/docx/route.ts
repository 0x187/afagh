import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { DOC_KIND_BY_CODE, isDocKind, sampleDocVars } from '@/lib/doc-template';
import { buildDocVars, loadDocxTemplate, qrPngBuffer } from '@/lib/doc-template-server';
import { renderDocxTemplate } from '@/lib/doc-docx';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED = ['ADMIN', 'GRADUATEAFFAIRS'];
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** خروجی Word سندِ دانشجویی (مثل گواهی اشتغال به تحصیل) — ?sample=1 برای دادهٔ نمونه. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  try {
    await requireRole(ALLOWED);
  } catch {
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز' }, { status: 403 });
  }

  const { kind } = await ctx.params;
  if (!isDocKind(kind)) return NextResponse.json({ ok: false, error: 'نوع سند نامعتبر است.' }, { status: 400 });
  const meta = DOC_KIND_BY_CODE[kind];
  if (meta.dataSource !== 'STUDENT') return NextResponse.json({ ok: false, error: 'این نوع سند از مسیر مدرک چاپ می‌شود.' }, { status: 400 });

  const { searchParams } = new URL(req.url);
  const studentId = Number(searchParams.get('studentId') ?? '');
  if (!Number.isFinite(studentId) || studentId <= 0) {
    return NextResponse.json({ ok: false, error: 'شناسهٔ دانشجو نامعتبر است.' }, { status: 400 });
  }

  const uni = await getCurrentUniversity().catch(() => null);
  const uniId = isRealUniversityId(uni?.id ?? null) ? (uni as { id: number }).id : null;

  const docx = await loadDocxTemplate(kind, uniId);
  if (!docx) {
    return NextResponse.json({ ok: false, error: 'برای این نوع سند قالب وردی تعریف نشده است؛ از صفحهٔ «قالب اسناد» آپلود کنید.' }, { status: 404 });
  }

  try {
    const useSample = searchParams.get('sample') === '1';
    const built = useSample
      ? { vars: sampleDocVars(kind), qrUrl: sampleDocVars(kind).qrUrl }
      : await buildDocVars({ kind, universityId: uniId, studentId });

    const png = await qrPngBuffer(built.qrUrl);
    const filled = renderDocxTemplate(docx.buffer, built.vars, { qrPng: png });
    const fileName = `${kind}-${studentId}${useSample ? '-sample' : ''}.docx`;
    return new NextResponse(new Uint8Array(filled), {
      headers: {
        'Content-Type': DOCX_MIME,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطای نامشخص' }, { status: 500 });
  }
}
