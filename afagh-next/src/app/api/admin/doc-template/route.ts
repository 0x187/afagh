import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { isDocKind } from '@/lib/doc-template';
import { loadDocxTemplate, saveDocxTemplate } from '@/lib/doc-template-server';
import { buildSampleDocx, scanDocxPlaceholders } from '@/lib/doc-docx';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * بارگذاری/دریافت قالب ورد برای هر نوع سند.
 *
 * چرا route handler و نه server action: سقف بدنهٔ server action پیش‌فرض ۱MB است
 * و فایل .docx سربرگ‌دار از آن رد می‌شود؛ اینجا سقف ۵MB و multipart مستقیم داریم.
 */
const ALLOWED = ['ADMIN', 'GRADUATEAFFAIRS'];
const MAX_DOCX = 5 * 1024 * 1024;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function guard(): Promise<NextResponse | null> {
  try {
    await requireRole(ALLOWED);
    return null;
  } catch {
    return NextResponse.json({ ok: false, error: 'دسترسی غیرمجاز' }, { status: 403 });
  }
}

async function activeUniversityId(): Promise<number | null> {
  const uni = await getCurrentUniversity().catch(() => null);
  const id = uni?.id ?? null;
  return isRealUniversityId(id) ? id : null;
}

function docxResponse(buffer: Buffer, fileName: string): NextResponse {
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': DOCX_MIME,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Cache-Control': 'no-store',
    },
  });
}

/** GET ?kind=GRAD_DIPLOMA&mode=sample|current */
export async function GET(req: NextRequest) {
  const denied = await guard();
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const kind = searchParams.get('kind') ?? '';
  const mode = searchParams.get('mode') === 'current' ? 'current' : 'sample';
  if (!isDocKind(kind)) return NextResponse.json({ ok: false, error: 'نوع سند نامعتبر است.' }, { status: 400 });

  try {
    if (mode === 'sample') return docxResponse(await buildSampleDocx(kind), `sample-${kind}.docx`);
    const uniId = await activeUniversityId();
    const current = await loadDocxTemplate(kind, uniId);
    if (!current) return NextResponse.json({ ok: false, error: 'برای این نوع سند قالب وردی آپلود نشده است.' }, { status: 404 });
    return docxResponse(current.buffer, current.fileName);
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطای نامشخص' }, { status: 500 });
  }
}

/** POST multipart: kind + file */
export async function POST(req: NextRequest) {
  const denied = await guard();
  if (denied) return denied;

  try {
    const fd = await req.formData();
    const kind = String(fd.get('kind') ?? '');
    if (!isDocKind(kind)) return NextResponse.json({ ok: false, error: 'نوع سند نامعتبر است.' }, { status: 400 });

    const file = fd.get('file');
    if (!(file instanceof File)) return NextResponse.json({ ok: false, error: 'فایلی ارسال نشده است.' }, { status: 400 });
    if (!/\.docx$/i.test(file.name)) {
      return NextResponse.json({ ok: false, error: 'فقط فایل .docx پذیرفته می‌شود (فایل .doc قدیمی را در Word با «Save As» تبدیل کنید).' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_DOCX) {
      return NextResponse.json({ ok: false, error: 'حجم فایل باید بین ۱ بایت و ۵ مگابایت باشد.' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return NextResponse.json({ ok: false, error: 'فایل، یک بستهٔ ورد معتبر نیست.' }, { status: 400 });
    }

    let placeholders: string[] = [];
    try {
      placeholders = scanDocxPlaceholders(buffer);
    } catch {
      return NextResponse.json({ ok: false, error: 'فایل ورد باز نشد؛ احتمالاً خراب یا رمزدار است.' }, { status: 400 });
    }
    if (!placeholders.length) {
      return NextResponse.json({
        ok: false,
        error: 'در فایل هیچ فیلدی پیدا نشد. فیلد‌ها را {{fullName}} بنویسید یا از Insert → Field → MergeField استفاده کنید.',
      }, { status: 400 });
    }

    const user = await requireRole(ALLOWED);
    const uniId = await activeUniversityId();
    await saveDocxTemplate({ kind, buffer, fileName: file.name, userId: user.id, universityId: uniId });

    return NextResponse.json({ ok: true, placeholders, fileName: file.name, size: buffer.length });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطای نامشخص' }, { status: 500 });
  }
}
