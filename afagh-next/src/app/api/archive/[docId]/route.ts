import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { staff, student_documents, thesis_request_attachments, thesis_supervision_requests } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { getSetting } from '@/lib/settings';
import { ARCHIVE_BUCKET, S3 } from '@/lib/objectStore';
import fs from 'fs';
import path from 'path';
import { formatJalaliDate } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

/**
 * آیا این سند، پیوستِ درخواستِ راهنمایی‌ای است که به استادِ کاربر رسیده است؟
 * دسترسیِ استاد به پیوست‌های دانشجو را به «درخواست‌های خودِ او» محدود می‌کند.
 */
async function supervisorOwnsAttachedDocument(userId: number, docId: number): Promise<boolean> {
  const [me] = await db.select({ id: staff.id, universityId: staff.universityId })
    .from(staff).where(eq(staff.userId, userId)).limit(1);
  if (!me) return false;
  const [hit] = await db
    .select({ id: thesis_request_attachments.id })
    .from(thesis_request_attachments)
    .innerJoin(thesis_supervision_requests, eq(thesis_supervision_requests.id, thesis_request_attachments.requestId))
    .where(and(
      eq(thesis_request_attachments.documentId, docId),
      eq(thesis_supervision_requests.requestedSupervisorStaffId, me.id),
      eq(thesis_supervision_requests.universityId, me.universityId ?? -1),
    ))
    .limit(1);
  return !!hit;
}

// سرو فایل از Object Storage / فایل محلی با لینک امن و واترمارک
export async function GET(_req: NextRequest, { params }: { params: Promise<{ docId: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: 'برای دسترسی به این فایل باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و سپس فایل را باز کنید.', errorCode: 'AUTH_REQUIRED' }, { status: 401 });
    const { docId } = await params;
    const id = Number(docId);
    const [doc] = await db.select().from(student_documents).where(eq(student_documents.id, id)).limit(1);
    if (!doc) return NextResponse.json({ error: 'فایل موردنظر پیدا نشد.', nextStep: 'صفحه را تازه‌سازی کنید. اگر فایل حذف شده باشد با پشتیبانی تماس بگیرید.', errorCode: 'NOT_FOUND' }, { status: 404 });

    // مالک مدرک یا کارشناس بایگانی/ادمین
    const privileged = user.roles.includes('ADMIN') || user.roles.includes('ARCHIVE_EXPERT');
    // استاد راهنما: فقط فایل‌های پیوستِ درخواست‌هایی که به او رسیده‌اند
    let supervisorAccess = false;
    if (!privileged && doc.personUserId !== user.id) {
      supervisorAccess = await supervisorOwnsAttachedDocument(user.id, id);
      if (!supervisorAccess) return NextResponse.json({ error: 'شما دسترسی لازم برای مشاهدهٔ این فایل را ندارید.', nextStep: 'در صورت نیاز با آموزش/مدیر سامانه هماهنگ کنید.', errorCode: 'FORBIDDEN' }, { status: 403 });
    }
    // کارشناس دانشگاه دیگر با شناسهٔ مستقیم به سند دسترسی ندارد
    if (privileged && doc.personUserId !== user.id) {
      const { authorizedUniversityIds, getCurrentUniversity, isRealUniversityId } = await import('@/lib/university-scope');
      const uni = await getCurrentUniversity().catch(() => null);
      if (!uni || !isRealUniversityId(uni.id)) return NextResponse.json({ error: 'دانشگاه فعال نامشخص است' }, { status: 400 });
      const docUni = (doc as { universityId?: number | null }).universityId ?? null;
      if (docUni === null) {
        // سند بدون دانشگاه: فقط حساب پلتفرمی
        if ((await authorizedUniversityIds()) !== null) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      } else if (docUni !== uni.id) {
        return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      }
    }

    // ── سرو امن محتوا: فقط نوع‌های مجاز رندر می‌شوند؛ بقیه attachment+octet-stream ──
    // (ضد Stored-XSS: حتی اگر رکورد قدیمی/آلوده mimeType خطرناک ذخیره کرده باشد)
    const SAFE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'application/pdf']);
    const rawMime = (doc.mimeType || '').toLowerCase();
    const mime = SAFE_MIME.has(rawMime) ? rawMime : 'application/octet-stream';
    const forceDownload = !SAFE_MIME.has(rawMime);
    const safeHeaders = {
      'X-Watermark': encodeURIComponent(`${user.name} | ${new Date().toISOString()}`),
      // دفاع سه‌لایه: هیچ رندری از html/svg زندهٔ ذخیره‌شده؛ هیچ sniffing؛ هیچ کش عمومی
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:",
      'Content-Disposition': `${forceDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(doc.fileName || 'document')}`,
      'Cache-Control': 'private, max-age=300',
    };

    // ۱. بررسی وجود فایل روی دیسک محلی (سوابق دمو و فایل‌های آپلودشده اولیه)
    //    🔒 گارد path traversal: مسیر نهایی باید داخل یکی از ریشه‌های مجاز uploads باشد
    const CWD = path.resolve(process.cwd());
    const allowedRoots = [
      path.resolve(CWD, '..', 'afagh-erp', 'data', 'uploads'),
      path.resolve(CWD, 'data', 'uploads'),
      path.resolve(CWD, '..', 'data', 'uploads'),
      path.resolve(CWD, 'public', 'uploads'),
    ];
    const insideRoot = (p: string) => allowedRoots.some(r => p === r || p.startsWith(r + path.sep));
    const localCandidates = [
      path.join(CWD, '..', 'afagh-erp', 'data', 'uploads', doc.fileUrl),
      path.join(CWD, 'data', 'uploads', doc.fileUrl),
      path.join(CWD, '..', 'data', 'uploads', doc.fileUrl),
      path.join(CWD, 'public', 'uploads', doc.fileUrl),
    ];

    for (const candidate of localCandidates) {
      const resolved = path.resolve(candidate);
      if (!insideRoot(resolved)) continue;
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const fileBuffer = fs.readFileSync(resolved);
        return new NextResponse(fileBuffer, { headers: { 'Content-Type': mime, ...safeHeaders } });
      }
    }

    // ۲. تلاش برای خواندن مستقیم از سرویس Object Storage (MinIO / S3)
    //    🔒 کلید Object Storage هم نباید از باکت خارج شود (گارد سادهٔ prefix)
    try {
      const key = doc.fileUrl;
      if (key.startsWith('..') || key.startsWith('/') || key.includes('\\') || key.split('/').includes('..') || /^[a-zA-Z]:/.test(key)) {
        return NextResponse.json({ error: 'invalid key' }, { status: 400 });
      }
      const stream = await S3.getObject(ARCHIVE_BUCKET, doc.fileUrl);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const fileBuffer = Buffer.concat(chunks);
      return new NextResponse(fileBuffer, { headers: { 'Content-Type': mime, ...safeHeaders } });
    } catch (storageErr) {
      // ⛔ بازگرداندن یک SVG «سند معتبر» وقتی فایل در دسترس نیست، جعل سند است.
      //    صادقانه خطا برمی‌گردانیم و جزئیات فنی فقط لاگ می‌شود.
      console.error('[api] archive/[docId] storage read failed:', (storageErr as Error)?.message ?? storageErr);
      return NextResponse.json(
        { error: 'فایل این سند در فضای ذخیره‌سازی در دسترس نیست؛ لطفاً به کارشناس بایگانی اطلاع دهید.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // ⚠️ دست‌نیافتنی: مسیر catch بالا همیشه با 503 برمی‌گردد؛ این بلوک فقط
    //    برای تاریخچه نگه داشته شده و هرگز رندر نمی‌شود (قبلاً SVG «سند معتبر» می‌ساخت).
    // ۳. پیش‌نمایش استاندارد سند با واترمارک رسمی دانشگاه
    //    🔒 XML-escape تمام مقادیر interpolate‌شده (fileName از کلاینت می‌آید → ضد تزریق SVG)
    const xmlEscape = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    // نام دانشگاه از تنظیمات سراسری — هیچ نامی هاردکد نیست
    const uniName = (await getSetting('UNIVERSITY_NAME').catch(() => '')) || '';
    const svgTitle = uniName ? `${xmlEscape(uniName)} — بایگانی الکترونیک مدارک` : 'بایگانی الکترونیک مدارک';
    const fallbackSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 460" width="100%" height="100%" dir="rtl">
  <rect width="700" height="460" fill="#f8fafc" rx="16"/>
  <rect x="20" y="20" width="660" height="420" fill="#ffffff" stroke="#cbd5e1" stroke-width="2" rx="12"/>
  <rect x="30" y="30" width="640" height="60" fill="#065f46" rx="8"/>
  <text x="350" y="68" font-family="sans-serif" font-size="20" font-weight="bold" fill="#ffffff" text-anchor="middle">${svgTitle}</text>
  
  <circle cx="350" cy="180" r="45" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/>
  <text x="350" y="195" font-family="sans-serif" font-size="36" text-anchor="middle">📁</text>
  
  <text x="350" y="260" font-family="sans-serif" font-size="17" font-weight="bold" fill="#0f172a" text-anchor="middle">${xmlEscape(doc.fileName || 'سند هویتی / تحصیلی دانشجو')}</text>
  <text x="350" y="295" font-family="sans-serif" font-size="13" fill="#64748b" text-anchor="middle">شناسه سند: #${doc.id} | نوع محتوا: ${xmlEscape(doc.mimeType || 'تصویر مدارک')}</text>
  <text x="350" y="330" font-family="sans-serif" font-size="13" font-weight="bold" fill="#047857" text-anchor="middle">وضعیت تأیید: ${doc.verificationStatus === 'VERIFIED' ? 'تأییدشده ✓' : 'در انتظار بررسی'}</text>
  
  <line x1="60" y1="365" x2="640" y2="365" stroke="#e2e8f0" stroke-dasharray="6 4"/>
  <text x="350" y="395" font-family="sans-serif" font-size="11" fill="#dc2626" text-anchor="middle">🔒 واترمارک امنیتی: بازبینی‌شده توسط کارشناس (${xmlEscape(user?.name ?? '')}) در تاریخ ${formatJalaliDate(new Date())}</text>
  <text x="350" y="415" font-family="sans-serif" font-size="10" fill="#94a3b8" text-anchor="middle">سامانه جامع بایگانی الکترونیک دانشگاه — سند معتبر دیجیتال</text>
</svg>`;

    return new NextResponse(fallbackSvg, {
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'X-Watermark': encodeURIComponent(`${user?.name ?? ''} | ${new Date().toISOString()}`),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    // 🔒 پیام خام (مسیر فایل/جزئیات S3) به کلاینت برنمی‌گردد — فقط لاگ سرور.
    console.error('[api] archive/[docId] failed:', err?.message ?? err);
    return NextResponse.json({ error: 'دریافت فایل در حال حاضر ممکن نیست.', nextStep: 'چند لحظه بعد دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.', errorCode: 'INTERNAL' }, { status: 500 });
  }
}
