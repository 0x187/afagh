# بررسی امنیت فرانت‌اند — Afagh ERP (afagh-next)

تاریخ: ۱۴۰۵/۰۷/۲۷ (۲۰۲۶-۱۰-۱۹) · **بازنویسی ۲۰۲۶-۱۲-۲۴ (پس از ممیزی معماری)**
دامنهٔ بررسی: `next.config.mjs`, `caddy/Caddyfile`, `src/components`, `src/app`, کوکی‌ها و باندل کلاینت.

> **توضیح وضعیت:** بدنهٔ سند روایتِ تاریخی بررسی ۱۴۰۵/۰۷ است. بندهای «کلیک‌جکینگ»، «CSP»، «کوکی‌ها» و «توصیه‌های آینده» با اصلاحات ۲۰۲۶-۱۲-۲۴ (بند B-P0-1/B-P0-2) به‌روزرسانی شده‌اند؛ شواهد و کد جاری مرجع نهایی‌اند.

---

## ۱) خلاصه

- **XSS مستقیم در React وجود ندارد**: همهٔ رشته‌های کاربری با JSX رندر می‌شوند (escape خودکار). تنها `dangerouslySetInnerHTML`ها برای **SVG تولیدشدهٔ سمت سرور** (QR) استفاده می‌شوند و ورودی آن‌ها کنترل‌شده است.
- **CSP هم‌منشأ و یکپارچه در دو لبه** است و به `script-src 'unsafe-inline'` نیاز دارد (به‌دلیل inline bootstrap/hydration Next.js). `object-src 'none'`، `base-uri 'self'`، `frame-ancestors 'self'` در هر دو `caddy/Caddyfile` و `next.config.mjs` فعال‌اند.
- **کلیک‌جکینگ (B-P0-2، حل‌شده):** `X-Frame-Options: SAMEORIGIN` و CSP `frame-ancestors 'self'` در Caddy و Next به‌صورت یکسان تنظیم شده‌اند؛ روایت گمراه‌کنندهٔ «دامنهٔ واسط» حذف شد. embedding بین‌مبدئی تنها با فهرست مجاز صریح (هرگز `*`) و هماهنگ‌سازی هر دو لبه امکان‌پذیر است.
- **کوکی نشست (B-P0-1، حل‌شده):** `httpOnly`، `Secure` (بر اساس env)، `SameSite`؛ خواندن دوگانهٔ `__Host-afagh_session` و `token` در `proxy.ts` و `src/lib/auth.ts` (اعتبارسنجی `/^[0-9a-f]{64}$/`)، با بازنشستگی مشروطِ نام قدیمی وقتی `AFAGH_SESSION_COOKIE_PREFIX=host` و Secure فعال است. چند کوکی محدوده (term) بدون `httpOnly`/`Secure` بودند — اصلاح شد.
- **دادهٔ حساس در باندل/LocalStorage** یافت نشد (تنها `theme` در localStorage). هیچ `NEXT_PUBLIC_` حاوی راز وجود ندارد.

---

## ۲) CSP

| محل | وضعیت |
|---|---|
| `caddy/Caddyfile` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'` |
| `next.config.mjs` | `X-Frame-Options: SAMEORIGIN` + CSP شامل `frame-ancestors 'self'; object-src 'none'; base-uri 'self'` (همان سیاست لبه، برای دسترسی مستقیم به Next) |

**یافته‌ها:**
- `unsafe-inline` در `script-src`/`style-src` به‌دلیل Next.js 16 App Router اجتناب‌ناپذیر است تا زمان پیاده‌سازی CSP مبتنی بر nonce. تا آن زمان ریسک XSS به‌واسطهٔ قفل‌بودن `connect-src`/`default-src` روی `'self'` و `object-src 'none'` محدود می‌ماند.
- `img-src data: blob:` برای QR (SVG/PNG) و تصاویر بارگذاری‌شده لازم است. `data:` می‌تواند برای تزریق HTML در سناریوی XSS سوءاستفاده شود، اما به‌تنهایی اجرا نمی‌شود و با `default-src 'self'` محدود است.

**توصیه (فاز بعد):** پیاده‌سازی CSP مبتنی بر nonce با middleware/proxy و `strict-dynamic`؛ حذف `unsafe-inline` از `script-src`.

---

## ۳) XSS

| الگو | تعداد | ارزیابی |
|---|---|---|
| `dangerouslySetInnerHTML` | ۷ (QR) | ✅ خروجی `qrcode` (server-only)، ورودی کنترل‌شده |
| `innerHTML` مستقیم | ۰ در next | — |
| `eval`/`new Function` | ۰ (فقط `redis.eval` سمت سرور) | — |
| `href`/`src` پویا | بسیار | ✅ لینک‌ها با `isSafeLinkUrl` فیلتر می‌شوند؛ تصاویر admin-controlled |

**نکات:**
- `src/app/login/ShowcaseSlider.tsx` از `isSafeLinkUrl` برای `linkUrl` استفاده می‌کند؛ `imageUrl` به‌صورت `<img src>` رندر می‌شود (اجرای JS ندارد).
- `src/lib/safe-url.ts` لینک‌های `javascript:`، `data:`، `//host` و کاراکترهای کنترلی را رد می‌کند.
- کوکی `gm_dept` از `id` عددی ساخته می‌شود (بدون تزریق).

---

## ۴) کلیک‌جکینگ (به‌روزرسانی ۲۰۲۶-۱۲-۲۴)

- Caddy: `X-Frame-Options: SAMEORIGIN` + CSP `frame-ancestors 'self'`.
- Next: **همان policy اکنون در `next.config.mjs` mirror شده است**؛ دیگر تضادی میان روایت «دامنهٔ واسط» و اجرای لبه وجود ندارد. تا زمانی که فهرست مجاز صریح بین‌مبدئی تعریف نشود، هر دو لبه فقط embedding هم‌منشأ را مجاز می‌دانند (هرگز `*`).

---

## ۵) کوکی‌ها (کلاینت)

| کوکی | httpOnly | Secure | SameSite | وضعیت |
|---|---|---|---|---|
| `__Host-afagh_session` / `token` (نشست) | ✅ | ✅ (env) | ✅ | امن؛ dual-read در لبه و سرور، بازنشستگی مشروطِ `token` با `AFAGH_SESSION_COOKIE_PREFIX=host` |
| `afagh_uni` | ✅ | ✅/⚠ | lax | route handler امن؛ `university-actions` پیش‌فرض `secure=true` (حتی dev) — ناهماهنگی کوچک |
| `afagh_term` | ⚠→✅ | ⚠→✅ | lax | **اصلاح شد** |
| `gm_dept` (client) | ❌ (JS) | ⚠→✅ (HTTPS) | lax | **اصلاح شد** |

**اصلاحات انجام‌شده:**
- `src/app/group-manager/DeptSwitcher.tsx`: افزودن `Secure` شرطی بر اساس `window.location.protocol === 'https:'`.
- `src/app/api/scope/term/route.ts`: افزودن `httpOnly` + `Secure` (بر اساس env/production).
- `src/lib/term-scope-actions.ts`: افزودن `httpOnly` + `Secure`.

---

## ۶) دادهٔ حساس در باندل/LocalStorage

- `localStorage`: فقط `theme` (`'dark'`/`'light'`).
- `NEXT_PUBLIC_*`: فقط `NEXT_PUBLIC_AFAGH_DEMO_LOCK` (پرچم build-time، بدون راز).
- هیچ توکن/کلید در کلاینت ذخیره نمی‌شود (توکن نشست `httpOnly`).

---

## ۷) توصیه‌های آینده (اولویت)

1. CSP مبتنی بر nonce + حذف `unsafe-inline` (باز).
2. ✅ **انجام شد (B-P0-2):** Mirror کردن `X-Frame-Options`/`frame-ancestors` در `next.config.mjs`.
3. یکسان‌سازی پیش‌فرض `Secure` در `university-actions.ts` با route handler (production default) (باز).
4. اعتبارسنجی `imageUrl` در `login-showcase` (مانند `isSafeLinkUrl`) برای جلوگیری از `javascript:` در `src` (خطر پایین، img src اجرا نمی‌شود) (باز).
5. ✅ **انجام شد (B-P0-1):**dual-readِ `__Host-afagh_session` در `proxy.ts` + مسیر مهاجرت و بازنشستگی مشروطِ `token` (مستند در `src/lib/session-cookie-policy.ts` و `auth.ts`).

---

## ۸) فایل‌های تغییریافته (این بررسی)

- `src/app/group-manager/DeptSwitcher.tsx`
- `src/app/api/scope/term/route.ts`
- `src/lib/term-scope-actions.ts`

بدون build/test/commit. `git diff --check` باید پاک باشد.
