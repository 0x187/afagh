import 'server-only';
import { getPublicBaseUrl, getSetting } from '@/lib/settings';
import { qrSvg as renderQrSvg } from '@/lib/qr';
import crypto from 'crypto';

export interface CertificateData {
  certCode: string;
  learnerName: string;
  learnerNameEn?: string;
  nationalIdMasked: string;
  courseName: string;
  courseNameEn?: string;
  durationHours: number;
  instructorName: string;
  grade: number;
  issueDateFa: string;
  issueDateEn: string;
}

/** نمک هش گواهی از ENV — در production بدون آن گواهی صادر نمی‌شود. */
function certificateSalt(): string {
  const s = (process.env.AFAGH_CERT_SALT || '').trim();
  if (s) return s;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[certificate] AFAGH_CERT_SALT در production ست نشده است — صدور گواهی متوقف شد (fail-closed).');
  }
  console.error('⚠ [certificate] AFAGH_CERT_SALT ست نشده است — از مقدار توسعه استفاده می‌شود (فقط محیط محلی).');
  return 'afagh-dev-cert-salt';
}

/**
 * تولید هش اعتبارسنجی رمزنگاری‌شده SHA-256 جهت جلوگیری از جعل مدرک
 */
export function generateCertificateVerificationHash(data: CertificateData): string {
  const payload = `${data.certCode}|${data.learnerName}|${data.nationalIdMasked}|${data.courseName}|${data.grade}|${data.issueDateFa}|${certificateSalt()}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * تولید QR واقعی و قابل اسکن (SVG برداری) برای اصالت‌سنجی مدرک.
 * پیش‌تر یک الگوی ساختگی (Mock) بود که اسکن نمی‌شد؛ اکنون از موتور QR واقعی
 * (`@/lib/qr`) تولید می‌شود تا نگهبان/کارفرما بتواند مدرک را اسکن و استعلام کند.
 */
export async function generateSvgQrCode(url: string, size = 120): Promise<string> {
  let svg = await renderQrSvg(url, { errorCorrectionLevel: 'M', size });
  // qrSvg حالا width/height صریح دارد؛ برای پرکردن ظرف والد، ۱۰۰٪ جایگزین می‌کنیم (viewBox حفظ می‌شود)
  svg = svg.replace(/width="[^"]*"\s*height="[^"]*"/, 'width="100%" height="100%"');
  return `<div class="certificate-qr" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">${svg}</div>`;
}

/**
 * قالب استاندارد HTML گواهینامه رسمی با طراحی لوکس جهت پرینت و تبدیل به PDF
 */
export async function buildCertificateHtml(data: CertificateData): Promise<string> {
  const verifyUrl = `${await getPublicBaseUrl()}/verify-certificate/${encodeURIComponent(data.certCode)}`;
  const qrSvg = await generateSvgQrCode(verifyUrl);
  const hash = generateCertificateVerificationHash(data);
  // 🔒 فرار HTML همهٔ فیلد‌های درون‌یابی‌شده (نام فراگیر/دوره/مدرس از ورودی ادمین می‌آید)
  const esc = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  const learnerName = esc(data.learnerName);
  const courseName = esc(data.courseName);
  const instructorName = esc(data.instructorName);
  const certCode = esc(data.certCode);
  const nationalIdMasked = esc(data.nationalIdMasked);
  const uniNameFa = esc(await getSetting('UNIVERSITY_NAME').catch(() => ''));
  const uniNameEn = esc(await getSetting('UNIVERSITY_NAME_EN').catch(() => ''));

  return `
    <!DOCTYPE html>
    <html dir="rtl" lang="fa">
    <head>
      <meta charset="UTF-8" />
      <title>گواهینامه ${certCode}</title>
      <style>
        @page { size: A4 landscape; margin: 0; }
        body {
          margin: 0;
          padding: 40px;
          font-family: 'Vazirmatn', 'Tahoma', sans-serif;
          background: #f8fafc;
          color: #0f172a;
          box-sizing: border-box;
          width: 297mm;
          height: 210mm;
        }
        .cert-card {
          border: 12px double #1e1b4b;
          border-radius: 24px;
          background: #ffffff;
          padding: 40px 60px;
          height: calc(100% - 80px);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          position: relative;
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 2px solid #e2e8f0;
          padding-bottom: 20px;
        }
        .title {
          font-size: 28px;
          font-weight: 900;
          color: #1e1b4b;
          text-align: center;
          margin-top: 15px;
        }
        .body-text {
          font-size: 18px;
          line-height: 2.2;
          text-align: justify;
          margin: 20px 0;
        }
        .highlight {
          color: #1e1b4b;
          font-weight: bold;
          text-decoration: underline #f59e0b 3px;
        }
        .footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-top: 2px solid #e2e8f0;
          padding-top: 20px;
        }
                .certificate-qr svg { width: 120px; height: 120px; display: block; margin: 0 auto; }
        .qr-box {
          text-align: center;
          font-size: 11px;
          font-family: monospace;
        }
      </style>
    </head>
    <body>
      <div class="cert-card">
        <div class="header">
          <div>
            <h3>${uniNameFa}</h3>
            <p style="font-size: 12px; color: #64748b;">مرکز آموزش‌های تخصصی و آزاد</p>
          </div>
          <div style="font-size: 32px; font-weight: bold; color: #1e1b4b;">${uniNameFa}</div>
          <div style="text-align: left; font-family: sans-serif;" dir="ltr">
            ${uniNameEn ? `<h4>${uniNameEn}</h4><p style="font-size: 11px; color: #64748b;">Continuing Education Center</p>` : ''}
          </div>
        </div>

        <div class="title">گواهینـامـه پـایـان دوره تـخصـصی</div>

        <div class="body-text">
          بدین‌وسیله گواهی می‌شود سرکار خانم / جناب آقای <span class="highlight">${learnerName}</span> با شماره ملی <span style="font-family: monospace;">${nationalIdMasked}</span>، دوره آموزشی و مهارتی <span class="highlight">«${courseName}»</span> به مدت <b>${esc(String(data.durationHours))} ساعت</b> را با تدریس استاد محترم <b>${instructorName}</b> با موفقیت و نمره نهایی <b style="color: #059669;">${esc(String(data.grade))} از ۲۰</b> به پایان رسانده است.
        </div>

        <div class="footer">
          <div style="text-align: center;">
            <p style="font-weight: bold;">مدرس دوره</p>
            <p style="font-size: 14px; color: #1e1b4b; margin-top: 10px;">${instructorName}</p>
          </div>

          <div class="qr-box">
            ${qrSvg}
            <p style="margin-top: 5px;">کد رهگیری: <b>${certCode}</b></p>
            <p style="font-size: 8px; color: #94a3b8;">SHA-256: ${hash.slice(0, 20)}...</p>
          </div>

          <div style="text-align: center;">
            <p style="font-weight: bold;">رئیس مرکز آموزش‌های آزاد</p>
            <div style="margin-top: 10px; font-size: 12px; border: 1px solid #cbd5e1; padding: 4px 12px; border-radius: 8px;">
              مهر الکترونیک دانشگاه
            </div>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}
