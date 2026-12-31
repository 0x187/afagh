import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ALLOWED, isPrivileged } from '@/lib/online-exam-access';
import { readBodyWithLimit } from '@/lib/api-validation';
import { guardedRateLimit } from '@/lib/rateLimit';
import { assertCsrf } from '@/lib/security';
import { matchesUploadMagic, maxMultipartBodyBytes } from '@/lib/online-exam-wave1-policy';
import { ARCHIVE_BUCKET, putArchiveObject } from '@/lib/objectStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};

/** آپلود تصویر صورت سؤال/گزینه توسط استاد (فقط jpg/png/webp با بررسی magic bytes). */
export async function POST(req: NextRequest) {
  try {
    const csrf = assertCsrf(req);
    if (csrf) return csrf;
    const user = await requireRole(ALLOWED);
    if (isPrivileged(user)) {
      return NextResponse.json({ ok: false, error: 'بارگذاری تصویر سؤال فقط برای استاد مجاز است.' }, { status: 403 });
    }
    const staff = await getStaffByUser(user.id);
    if (!staff) return NextResponse.json({ ok: false, error: 'پروندهٔ استاد پیدا نشد.' }, { status: 400 });
    const rl = await guardedRateLimit(`exam:media:u${user.id}`, 30, 60);
    if (!rl.ok) return NextResponse.json({ ok: false, error: rl.error }, { status: 429 });

    const raw = await readBodyWithLimit(req, maxMultipartBodyBytes(MAX_BYTES));
    if (!raw.ok) return NextResponse.json({ ok: false, error: raw.error }, { status: raw.status });
    const form = await new Response(new Uint8Array(raw.buffer), {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
    const file = form.get('file');
    if (!(file instanceof File)) return NextResponse.json({ ok: false, error: 'تصویری انتخاب نشده است.' }, { status: 400 });
    if (file.size === 0 || file.size > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: 'حجم تصویر باید بین ۱ بایت تا ۲ مگابایت باشد.' }, { status: 400 });
    }
    const ext = (file.name.split('.').pop() ?? '').toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return NextResponse.json({ ok: false, error: 'فقط تصاویر JPG/PNG/WebP مجازند.' }, { status: 400 });
    }
    const buf = Buffer.from(await file.arrayBuffer());
    if (!matchesUploadMagic(buf, ext)) {
      return NextResponse.json({ ok: false, error: 'محتوای فایل با پسوند تصویر مطابقت ندارد.' }, { status: 400 });
    }
    const key = `exam-media/${staff.id}/${randomUUID()}.${ext}`;
    await putArchiveObject(key, buf, MIME_BY_EXT[ext]!);
    return NextResponse.json({ ok: true, key, name: file.name.slice(0, 160) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'بارگذاری تصویر ناموفق بود.' }, { status: 400 });
  }
}
