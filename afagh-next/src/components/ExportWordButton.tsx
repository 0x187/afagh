"use client";
import { saveAs } from "file-saver";
import { notify } from "@/lib/ui-feedback";

/**
 * خروجی Word از یک ناحیهٔ چاپیِ صفحه (بدون هیچ کتابخانهٔ اضافه).
 *
 * چرا HTML با MIME ورد؟ سندِ چاپی از قبل رندر شده است و همان DOM دقیقاً
 * همان چیزی است که کاربر می‌بیند (WYSIWYG). ساختنِ دوبارهٔ سند در سرور،
 * ریسکِ واگرایی با چاپ را دارد. Word فایلِ HTML با پسوند .doc را کامل
 * باز می‌کند و جدول‌ها/استایل‌ها حفظ می‌شوند.
 *
 * نکته‌های پایداری (رفع «دکمه کار نکرد»):
 *  • از `file-saver` استفاده می‌شود که برای مرورگر‌های گوناگون مسیر جایگزین
 *    دارد (قبلاً فقط anchor+blob بود و در برخی محیط‌ها بی‌صدا شکست می‌خورد).
 *  • CSS واقعیِ صفحه (Tailwind کامپایل‌شده) داخل فایل درج می‌شود؛ قبلاً
 *    فایل بدون استایل ذخیره می‌شد و جدول‌ها به‌هم می‌ریختند.
 *  • بعد از دانلود، پیام موفقیت نشان داده می‌شود تا کاربر بداند فایل ذخیره شد.
 *  • هر خطا با پیام فارسی گزارش می‌شود (نه شکستِ بی‌صدا).
 *
 * ⚠ BOM اضافه می‌شود تا فارسی در Word درست رمزگشایی شود.
 */
export default function ExportWordButton({
  targetSelector,
  fileName,
  label = '📄 خروجی Word',
  className = '',
}: {
  /** انتخابگرِ ناحیهٔ چاپی، مثلاً '.print-area' */
  targetSelector: string;
  fileName: string;
  label?: string;
  className?: string;
}) {
  const onExport = () => {
    const el = document.querySelector(targetSelector);
    if (!el) {
      notify('ناحیهٔ قابل‌چاپ پیدا نشد.', 'error');
      return;
    }

    try {
      const clone = el.cloneNode(true) as HTMLElement;
      // نوار‌های ابزار/دکمه‌هایی که فقط برای صفحه‌اند در فایل ورد نباشند.
      clone.querySelectorAll('[class~="print:hidden"]').forEach(n => n.remove());
      clone.querySelectorAll('script, noscript').forEach(n => n.remove());

      // CSS کامپایل‌شدهٔ صفحه را جمع می‌کنیم تا سند در Word هم شکل داشته باشد.
      let pageCss = '';
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules)) pageCss += rule.cssText + '\n';
        } catch {
          // استایل‌شیت‌های cross-origin (مثل فونت) قابل خواندن نیستند؛ بی‌خیال.
        }
      }

      const title = fileName.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] ?? c));
      const head = `
      <meta charset="utf-8" />
      <title>${title}</title>
      <style>
        ${pageCss}
        @page { size: A4; margin: 12mm; }
        body { font-family: Tahoma, 'B Nazanin', sans-serif; direction: rtl; font-size: 9pt; color: #0f172a; }
        table { border-collapse: collapse; width: 100%; }
        td, th { border: 1px solid #94a3b8; padding: 2px 4px; vertical-align: middle; }
        th { background: #f1f5f9; font-weight: bold; }
        img { max-width: 100%; }
        h1, h2, h3, h4 { margin: 4px 0; }
        .print\\:hidden { display: none !important; }
      </style>`;

      const html =
        '<html xmlns:o="urn:schemas-microsoft-com:office:office" ' +
        'xmlns:w="urn:schemas-microsoft-com:office:word" ' +
        'xmlns="http://www.w3.org/TR/REC-html40"><head>' +
        head +
        '</head><body dir="rtl">' +
        clone.innerHTML +
        '</body></html>';

      const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
      saveAs(blob, `${fileName}.doc`);
      notify(`📄 فایل Word دانلود شد: ${fileName}.doc`, 'success');
    } catch (err) {
      console.error('word export failed:', err);
      notify('ساخت فایل Word ناموفق بود؛ لطفاً دوباره تلاش کنید.', 'error');
    }
  };

  return (
    <button type="button" onClick={onExport} className={className || 'rounded-lg border border-white/30 bg-white/10 px-2.5 py-1.5 text-2xs font-bold text-white hover:bg-white/20'}>
      {label}
    </button>
  );
}
