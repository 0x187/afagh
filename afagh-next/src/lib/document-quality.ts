/**
 * بررسی خودکار کیفیت مدارک بارگذاری‌شده (مهاجرت ۰۱۶۷)
 *
 * در سمت سرور: نوع/حجم/ابعاد تصویر از هدر فایل (PNG/JPEG/WebP) و برای PDF فقط
 * حجم و امضای فایل سنجیده می‌شود. سنجه‌های وضوح (شارپنس/روشنایی) از تحلیل
 * بوم‌رنگ سمت مرورگر (کلاینت) می‌آید و این‌جا با قواعد سرور ترکیب می‌شود؛
 * تصمیم نهایی (PASS/WARN/FAIL) همیشه سمت سرور گرفته می‌شود.
 */

export type QualityStatus = 'PASS' | 'WARN' | 'FAIL';

export type ClientQualityMetrics = {
  width?: number;
  height?: number;
  /** واریانس لاپلاسین (۰..∞) — هرچه بیشتر، لبه‌ها واضح‌تر */
  sharpness?: number;
  /** میانگین روشنایی ۰..۲۵۵ */
  brightness?: number;
  contrast?: number;
};

export type DocumentQualityResult = {
  status: QualityStatus;
  score: number; // 0..100
  issues: string[];
  metrics: {
    sizeKB: number;
    mime: string;
    width: number | null;
    height: number | null;
    sharpness: number | null;
    brightness: number | null;
  };
};

export const QUALITY_STATUS_FA: Record<string, string> = {
  PASS: 'کیفیت مناسب',
  WARN: 'کیفیت متوسط — بازبینی شود',
  FAIL: 'کیفیت نامناسب',
};

/** ابعاد تصویر را از هدر بایت‌ها می‌خواند (بدون کتابخانهٔ خارجی) */
export function readImageDimensions(buf: Buffer, mime: string): { width: number; height: number } | null {
  try {
    if (mime === 'image/png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          const height = buf.readUInt16BE(i + 5);
          const width = buf.readUInt16BE(i + 7);
          return width > 0 && height > 0 ? { width, height } : null;
        }
        i += 2 + len;
      }
      return null;
    }
    if (mime === 'image/webp' && buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF') {
      const fourcc = buf.toString('ascii', 12, 16);
      if (fourcc === 'VP8X') {
        const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width, height };
      }
      if (fourcc === 'VP8 ') {
        const width = buf.readUInt16LE(26) & 0x3fff;
        const height = buf.readUInt16LE(28) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (fourcc === 'VP8L') {
        const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
        const width = 1 + (((b1 & 0x3f) << 8) | b0);
        const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
        return width > 0 && height > 0 ? { width, height } : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function analyzeDocumentQuality(input: {
  buf: Buffer;
  mime: string;
  fileName: string;
  client?: ClientQualityMetrics | null;
}): DocumentQualityResult {
  const { buf, mime, client } = input;
  const issues: string[] = [];
  const sizeKB = Math.round(buf.length / 1024);
  let score = 100;

  const isImage = mime.startsWith('image/');
  const dims = isImage ? readImageDimensions(buf, mime) : null;
  const width = dims?.width ?? (client?.width && client.width > 0 ? Math.round(client.width) : null);
  const height = dims?.height ?? (client?.height && client.height > 0 ? Math.round(client.height) : null);
  const sharpness = typeof client?.sharpness === 'number' && Number.isFinite(client.sharpness) ? client.sharpness : null;
  const brightness = typeof client?.brightness === 'number' && Number.isFinite(client.brightness) ? client.brightness : null;

  let fail = false;
  const warn = (msg: string, penalty: number) => { issues.push(msg); score -= penalty; };
  const bad = (msg: string, penalty: number) => { issues.push(msg); score -= penalty; fail = true; };

  // ── حجم فایل ──
  if (buf.length < 12 * 1024) bad('حجم فایل بسیار کم است؛ احتمالاً تصویر/سند ریز یا ناخواناست.', 40);
  else if (buf.length < 60 * 1024) warn('حجم فایل کم است؛ ممکن است جزئیات سند واضح نباشد.', 15);

  if (isImage) {
    // ── ابعاد ──
    if (width != null && height != null) {
      const minSide = Math.min(width, height);
      if (minSide < 400) bad(`ابعاد تصویر خیلی کوچک است (${width}×${height})؛ حداقل بعد باید ۴۰۰ پیکسل باشد.`, 35);
      else if (minSide < 800) warn(`ابعاد تصویر کوچک است (${width}×${height})؛ برای خوانایی بهتر حداقل ۸۰۰ پیکسل توصیه می‌شود.`, 12);
      const ratio = Math.max(width, height) / Math.max(1, minSide);
      if (ratio > 6) warn('نسبت ابعاد تصویر نامتعارف است (بسیار کشیده/باریک).', 8);
    } else {
      warn('ابعاد تصویر قابل تشخیص نبود؛ از مرورگر مدرن و فایل JPG/PNG استفاده کنید.', 10);
    }
    // ── وضوح (شارپنس) ──
    if (sharpness != null) {
      if (sharpness < 40) bad('تصویر تار به نظر می‌رسد؛ لطفاً با نور کافی و فوکوس دقیق دوباره عکس بگیرید.', 35);
      else if (sharpness < 120) warn('وضوح تصویر متوسط است؛ ممکن است متن‌ها در چاپ/بازبینی خوانا نباشد.', 12);
    }
    // ── روشنایی ──
    if (brightness != null) {
      if (brightness < 35) bad('تصویر بسیار تاریک است؛ لطفاً در نور مناسب دوباره بارگذاری کنید.', 25);
      else if (brightness > 240) bad('تصویر بیش از حد روشن/سوخته است؛ جزئیات قابل تشخیص نیست.', 25);
      else if (brightness < 60) warn('تصویر کمی تاریک است.', 8);
      else if (brightness > 225) warn('تصویر کمی پرنور است.', 8);
    }
  } else if (mime === 'application/pdf') {
    if (buf.length < 25 * 1024) warn('حجم PDF کم است؛ مطمئن شوید همهٔ صفحات اسکن شده‌اند.', 10);
    if (!buf.toString('ascii', 0, 5).includes('%PDF-')) bad('فایل PDF معتبر نیست.', 40);
  } else {
    bad('نوع فایل پشتیبانی‌نشده است.', 40);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const status: QualityStatus = fail ? 'FAIL' : issues.length > 0 ? 'WARN' : 'PASS';
  return {
    status,
    score,
    issues,
    metrics: { sizeKB, mime, width, height, sharpness, brightness },
  };
}
