/**
 * استاب ماژول `server-only` برای اجرای تستها با tsx خالص.
 *
 * چرا: در پروژه، ماژول `server-only` یک «نشانه» است — Next آن را هنگام
 * ساخت به ماژول خالی تبدیل میکند و اگر کامپوننت کلاینتی آن را ایستا
 * وارد کند، خطا میدهد. اما `tsx` (که تستها با آن اجرا میشوند) ترنسپلر
 * Next را ندارد؛ پس `server-only` به نسخهٔ «throw» خود میرسد و تست
 * میشکند — حتی اگر کد production در خودِ اپ کاملاً درست باشد.
 *
 * این استاب فقط در محیط تست استفاده میشود: نگاشت `server-only` به یک
 * ماژول خالی تا گراف import تست قابل اجرا بماند. هیچ فایلی از `src/`
 * تغییر نمیکند و رفتار اپ دستنخورده است.
 *
 * استفاده: npx tsx --import ./tests/helpers/register-server-only-stub.mjs <test>
 */
import Module from 'node:module';
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const EMPTY = join(HERE, 'empty-server-only.cjs');

// tsx ماژول‌ها را به CommonJS تبدیل میکند؛ پس hook سطح ESM (module.register)
// روی این مسیر اثری ندارد. مسیر require را نگاشت میکنیم.
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveFilename(request, ...rest) {
  if (request === 'server-only') return EMPTY;
  return originalResolveFilename.call(this, request, ...rest);
};
