import 'server-only';

import { readFileSync } from 'node:fs';

/**
 * نگاشت legacy کد استاد → کد ملی از فایل‌های مبدأ دانشگاه (`ostadan.txt`).
 *
 * این نگاشت **در سورس/ریپو نگهداری نمی‌شود** (کد ملی خام دادهٔ شخصی است)؛
 * روی سرور با `scripts/generate-staff-nc-map.mjs` به‌صورت JSON تولید و با env
 * ‏`AFAGH_STAFF_NC_MAP_PATH` به اپ معرفی می‌شود. نبود فایل یعنی فقط گسترش
 * دیتابیسی (Blind Index) فعال است — ورود مستقیم با کد پرسنلی همیشه کار می‌کند.
 *
 * این نگاشت فقط مجموعهٔ کاندیداهای ورود را گسترش می‌دهد؛ ورود به هر حساب
 * همچنان رمزِ همان حساب را می‌خواهد.
 */

let cache: Map<string, string> | null = null;
let warned = false;

function load(): Map<string, string> {
  if (cache) return cache;
  cache = new Map<string, string>();
  const path = (process.env.AFAGH_STAFF_NC_MAP_PATH ?? '').trim();
  if (!path) return cache;
  try {
    const raw = readFileSync(path, 'utf8');
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (obj && typeof obj === 'object') {
      for (const [code, nc] of Object.entries(obj)) {
        if (/^\d+$/.test(code) && typeof nc === 'string' && /^\d{10}$/.test(nc.trim())) {
          cache.set(code, nc.trim());
        }
      }
    }
  } catch (e) {
    if (!warned) {
      warned = true;
      console.warn('[staff-nc-legacy] خواندن فایل نگاشت ممکن نشد — گسترش legacy غیرفعال است:', (e as Error)?.name ?? 'unknown');
    }
  }
  return cache;
}

/** کد ملی legacy برای یک کد پرسنلی (یا null) */
export function legacyNcForCode(code: string): string | null {
  return load().get(String(code ?? '').trim()) ?? null;
}

let reverseCache: Map<string, string[]> | null = null;

/** معکوس نگاشت: کد ملی → همهٔ کدهای پرسنلی همان شخص در فایل legacy */
export function legacyCodesForNc(nc: string): string[] {
  if (!reverseCache) {
    reverseCache = new Map<string, string[]>();
    for (const [code, v] of load()) {
      const arr = reverseCache.get(v);
      if (arr) arr.push(code);
      else reverseCache.set(v, [code]);
    }
  }
  return reverseCache.get(String(nc ?? '').trim()) ?? [];
}

/** کدهای پرسنلیِ متصل به شناسه در نگاشت legacy (شناسه کد پرسنلی یا کد ملی) */
export function legacyLinkedStaffCodes(identifier: string): string[] {
  const clean = String(identifier ?? '').trim();
  const out = new Set<string>();
  const ownNc = load().get(clean);
  if (ownNc) for (const c of legacyCodesForNc(ownNc)) out.add(c);
  for (const c of legacyCodesForNc(clean)) out.add(c);
  return [...out];
}
