import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { degreeTypeToKind, isDocKind, sampleDocVars } from '@/lib/doc-template';
import { buildDocVars, loadDocxTemplate, loadIssuedDegree, qrPngBuffer } from '@/lib/doc-template-server';
import { renderDocxTemplate } from '@/lib/doc-docx';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED = ['ADMIN', 'GRADUATEAFFAIRS'];
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** خروجی Word مدرک صادرشده با قالب وردِ تعریف‌شده (mail merge). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(ALLOWED);
  } catch {
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز' }, { status: 403 });
  }

  const { id } = await ctx.params;
  const degreeId = Number(id);
  if (!Number.isFinite(degreeId) || degreeId <= 0) {
    return NextResponse.json({ ok: false, error: 'شناسهٔ مدرک نامعتبر است.' }, { status: 400 });
  }

  const uni = await getCurrentUniversity().catch(() => null);
  const uniId = isRealUniversityId(uni?.id ?? null) ? (uni as { id: number }).id : null;

  const degree = await loadIssuedDegree(degreeId, uniId);
  if (!degree) return NextResponse.json({ ok: false, error: 'مدرک یافت نشد.' }, { status: 404 });

  const kind = degreeTypeToKind(degree.degreeType);
  if (!isDocKind(kind)) return NextResponse.json({ ok: false, error: 'نوع مدرک نامعتبر است.' }, { status: 400 });

  const docx = await loadDocxTemplate(kind, uniId);
  if (!docx) {
    return NextResponse.json({ ok: false, error: 'برای این نوع مدرک قالب وردی تعریف نشده است؛ از صفحهٔ «قالب اسناد» آپلود کنید.' }, { status: 404 });
  }

  try {
    const useSample = new URL(req.url).searchParams.get('sample') === '1';
    const built = useSample
      ? { vars: sampleDocVars(kind), qrUrl: sampleDocVars(kind).qrUrl }
      : await buildDocVars({ kind, universityId: uniId, degree });

    const png = await qrPngBuffer(built.qrUrl);
    const filled = renderDocxTemplate(docx.buffer, built.vars, { qrPng: png });
    const base = (degree.serialNo || `degree-${degree.id}`).replace(/[^\w.-]+/g, '-');
    const fileName = useSample ? `sample-${kind}.docx` : `${base}.docx`;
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
