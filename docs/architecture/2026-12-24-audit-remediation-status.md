# وضعیت اصلاح بندهای P0/P1/P2 ممیزی معماری (۲۰۲۶-۱۲-۲۴)

- **منبع یافته‌ها:** [`../afagh-backend-architecture-research-report.md`](../afagh-backend-architecture-research-report.md) (۹ بند B-P0-1..B-P2-3) و [`../afagh-frontend-architecture-research-report.md`](../afagh-frontend-architecture-research-report.md) (۱۲ بند F-P0-1..F-P2-5).
- **تصمیم‌های باز:** [`adr-2026-12-24-audit-decisions.md`](adr-2026-12-24-audit-decisions.md) (D1–D5، S9–S14).
- **منابع بیرونی:** [`../.arch-deep-research/external-sources-verified.md`](../.arch-deep-research/external-sources-verified.md) — بازیابی دوبارهٔ منابع در ۲۰۲۶-۱۲-۲۴: **۲۹ منبع رسمی تأییدشده** (۴ منبع دور نخست + ۲۵ منبع تازه: Next.js، OWASP، W3C/WCAG، MDN، PostgreSQL، Drizzle، Zod، MinIO، Caddy، Docker Compose، web.dev)؛ ۳ نشانی منسوخ (MinIO ×۲، Zod ×۱) تصحیح و ۱ منبع (Dockerfile `HEALTHCHECK`) جزئی تأیید شد؛ قاعدهٔ صداقت حفظ گردید.
- **قاعدهٔ صداقت:** برچسب‌ها دقیقاً یکی از `حل‌شده-در-کد` · `تکمیل‌شده-با-محدودیت` · `تعویق‌یافته-با-کاهش‌ریسک` · `در-انتظار-تأیید-نهایی`اند. هیچ بندی بدون شاهد اجرایی «حل‌شده» نامیده نمی‌شود.

---

## ۱) بک‌اند (B)

| بند | خلاصه | وضعیت | شاهد درخت کاری |
|---|---|---|---|
| B-P0-1 | dual-read کوکی `__Host-afagh_session` در لبه | حل‌شده-در-کد | `src/lib/session-cookie-policy.ts`؛ `src/proxy.ts` (هر دو نام با `/^[0-9a-f]{64}$/`)؛ `src/lib/auth.ts` (بازنشستگی مشروطِ `token`)؛ `tests/arch-edge-proxy-cookie.test.ts` (27✓)، `tests/arch-edge-headers.test.ts` (9✓) |
| B-P0-2 | رفع تعارض CSP/iframe | حل‌شده-در-کد | `X-Frame-Options: SAMEORIGIN` + `frame-ancestors 'self'` در `next.config.mjs` و `caddy/Caddyfile`؛ حذف روایت گمراه‌کنندهٔ «دامنهٔ واسط»؛ `tests/arch-edge-headers.test.ts` |
| B-P0-3 | سنجش و کاهش خواندن‌های بدون ایزولاسیون RLS | تکمیل‌شده-با-محدودیت | `scripts/rls-coverage-audit.mjs` (پس از رفع باگ `parseImports` که importها را صفر برمی‌گرداند و regex را کند می‌کرد؛ اجرا ~۳٫۹s) + `afagh-next/docs/rls-read-coverage-audit.md/.json`؛ ۱۲۳ فایل ورودی، ۴۶ مسیر خواندن DB: ۲ `covered-by-rls`، ۴۴ `app-isolated-audited`، **۰ `needs-review`**، **۰ خواندنِ بی‌توجیه**، ۰ نقص ایمنی `withUserRls`؛ استثناهای مستند: `system_settings`/`integrations_config` (جهانی و deny-all برای `afagh_app`)، کاتالوگ حوزهٔ پژوهشی، رأی‌های تجمیعی نظرسنجی، seed فقط-دمو، و helperهای `regulations-engine`/`curriculum-apply` که `studentId` نشستی/ادمین‌مجاز می‌گیرند؛ `tests/arch-data-rls-coverage.test.ts` (6✓)؛ **محدودیت:** انتقال تدریجی مسیرهای `app-isolated` به استخر RLS ادامه دارد |
| B-P1-1 | یکپارچه‌سازی اسکیما و cutover PII | تکمیل‌شده-با-محدودیت | `drizzle.config.ts` (`schema: ['./src/db/schema.ts', './src/db/schema-*.ts']`)؛ شمارش ۲۵۹ + ۲۵ = ۲۸۴ جدول؛ `tests/arch-data-drizzle-schema.test.ts` (5✓)؛ `afagh-next/docs/pii-cutover-status.md` (ستون‌های خام هنوز حذف نشده‌اند — cutover تدریجی) |
| B-P1-2 | زنجیره‌سازی همهٔ تست‌ها با اجراکنندهٔ کشف | حل‌شده-در-کد | `package.json` (`"test": "node scripts/run-tests.mjs"`)؛ `scripts/run-tests.mjs`؛ ۵ تست کهنه تعمیر و ۲ قرارداد سازگار شدند؛ `tests/arch-testchain-coverage.test.ts` (4✓) |
| B-P1-3 | اعتبارسنجی یکپارچهٔ ورودی Route Handler | حل‌شده-در-کد | `src/lib/api-validation.ts` (zod 4، سقف حجم ۱MB، پاسخ ۴۰۰ ساختاریافته فارسی)؛ **۴۱ مسیر** به `api-validation` متصل شدند (از ۲۷ به ۴۱؛ +۱۴ مسیر شورا/تصمیمات، بانک چارت، انضباطی، هشدارها، آستانه نمره، کنترل زمان مالی، حقوق/ضرایب/ترمی، `api/perf` و `api/telegram/webhook` با حفظ قرارداد پاسخ ۲۰۴/۲۰۰ آن‌ها)؛ بررسی جامع روی هر **۱۱۷** مسیر: ۷۰ مسیر نوشتنی = ۴۱ با `api-validation` + ۱۳ مسیر صرفاً `multipart/form-data` + ۱۶ مسیر بدون بدنه (cron/logout/webhook حذف‌شده و غیره)، و **۰ مسیرِ خوانندهٔ مستقیم `req.json()`**؛ گارد `tests/arch-api-zod-validation.test.ts` (**98✓**) |
| B-P1-4 | تقویت migrator و پاک‌سازی رمز مالک | تکمیل‌شده-با-محدودیت | `Dockerfile` (کاربر غیر-root `afaghmig`، `verify-backup` fail-stop)؛ `docker-compose.yml` (پین MinIO، لنگر جدا `x-owner-db-env`)؛ `Makefile` (`backup-offsite`، `ON_ERROR_STOP=1`)؛ `tests/arch-ops-migrator-cluster.test.ts` (17✓)؛ **محدودیت:** حذف نهایی `DATABASE_URL` از سرویس `app` منوط به بازنشستگی ماژول‌های نوشتنی legacy (ر.ک ADR D5) |
| B-P1-5 | هم‌سانی کش نشست، هشدار crash-loop، پروفایل | حل‌شده-در-کد | `src/lib/auth.ts` (TTL 3000ms، `%` 1000..15000، ابطال Redis Pub/Sub)؛ `server-cluster.cjs` (`cluster_crash_loop`، `ALERT_WEBHOOK_URL`، `/tmp/afagh-cluster-status.json`، `SIGUSR2`، `AFAGH_CPU_PROF_INTERVAL_MIN`) |
| B-P2-1 | پیمانهٔ ظرفیت و اتصال دروازهٔ RUM | حل‌شده-در-کد | `scripts/ci-perf-gate.mjs` (`--check-config`: 12 PASS / 0 FAIL)، `npm run gate:perf` |
| B-P2-2 | به‌روزرسانی اسناد و گارد تطابق | حل‌شده-در-کد | `docs/ARCHITECTURE.md`، یادداشت به‌روزرسانی `docs/architecture/01-foundation.md`، `afagh-next/FRONTEND_SECURITY_REVIEW.md`، `tests/arch-docs-consistency.test.ts` |
| B-P2-3 | تعیین تکلیف تصمیم‌های باز و خودکارسازی DR | حل‌شده-در-کد | `docs/architecture/adr-2026-12-24-audit-decisions.md` (D1–D5، S9–S14)؛ `Makefile`؛ **S13 بسته شد** (`runSchedulingHealthCheck`/`forecastCourseDemand` دانشگاه‌محور + `getSchedulingHealthAction` از `serverUniId()`؛ گارد `tests/arch-scheduling-health-scope.test.ts` 17✓)؛ **D5/S14 بسته شد:** حساب سرویس کم‌مجوز MinIO (`afaghapp1135fbc4`، سیاست محدود به دو باکت `afagh-archive`/`afagh-backup`) و باکت جدا با versioning روی سرور ساخته شد، `MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY`/`MINIO_BACKUP_BUCKET` در `.env` تنظیم و هشدار `object_store_root_credentials` در لاگ اپ به صفر رسید؛ `AFAGH_BACKUP_DB_PASSWORD` تنظیم و نقش `afagh_backup` (LOGIN/NOINHERIT/NOBYPASSRLS، بدون DDL) ساخته شد؛ `docker-compose.yml` این رمز و `DATABASE_URL_BACKUP` را از لنگر `x-owner-db-env` به اپ و migrator منتقل می‌کند (گارد `tests/arch-ops-migrator-cluster.test.ts` 17✓) |

---

## ۲) فرانت‌اند (F)

| بند | خلاصه | وضعیت | شاهد درخت کاری |
|---|---|---|---|
| F-P0-1 | متن ۱٫۰۵:۱ `/admin/finance/desk` | حل‌شده-در-کد | `text-emerald-50/90` → `text-slate-700`؛ حذف معاف‌سازی `:not([class*="text-emerald"])` از بلوک E؛ `tests/arch-css-p0-contrast-sticky.test.ts` (51✓) |
| F-P0-2 | متن ۱٫۶۵:۱ `/admin/permissions` | حل‌شده-در-کد | `hover:bg-indigo-700` + `text-white`؛ حذف معاف‌سازی رز/آمبر؛ همان گارد |
| F-P0-3 | سوییچر سفید `/admin/finance/student/[id]` | حل‌شده-در-کد | `bg-slate-100`/`border-slate-300`/`text-slate-700` + حالت فعال `bg-white text-slate-900`؛ همان گارد |
| F-P0-4 | تثبیت سرستون چسبان `.dt-head` | حل‌شده-در-کد | تقویت `body table.dt-head[class] > thead > tr > th` (`top: var(--app-header-h)`, `z-index: 30`)؛ رهاسازی تلهٔ `overflow-x-auto` در `mobile-tables.css`؛ همان گارد |
| F-P0-5 | لینک بازگشت حلقه‌بسته `/group-manager/courses` | حل‌شده-در-کد | `REDIRECTING_HOME_TARGETS['/group-manager'] = '/group-manager/courses'` در `src/lib/back-button.ts`؛ `tests/arch-fe-ui-p0-nav.test.ts` (124✓) |
| F-P0-6 | زنگ اعلان تکراری `/student/online-exams` | حل‌شده-در-کد | محدودسازی `<NotificationBell variant="panel" />` به `lg:hidden`؛ حذف فایل‌های تکراری در درخت کاری؛ همان گارد |
| F-P0-7 | چک‌باکس ۱۳×۱۳ مانیتور آزمون | حل‌شده-در-کد | `w-6 h-6 shrink-0 cursor-pointer` (24×24px) + `min-h-[44px]` و `cursor-pointer` روی label؛ همان گارد |
| F-P1-1 | یکدست‌سازی سربرگ و کاهش شکنندگی بلوک E | تکمیل‌شده-با-محدودیت | ۲۵ شرط زنجیره‌ای `:not([class*="bg-…"])` در بلوک E به یک `:not(:where(...))` + استثناهای یکپارچه تبدیل شد؛ قوانین `.dark .cartable-header` به `@media screen` منتقل و ۶ رنگ hex به توکن `--t-600/--t-700` تبدیل شدند؛ **محدودیت:** مهاجرت تک‌تک بنرهای قدیمی به `SubHeader.tsx` به فاز بعد موکول شد |
| F-P1-2 | کف تایپوگرافی ≥12px | حل‌شده-در-کد | `tailwind.config.ts` (`2xs`/`3xs` = `0.75rem`)؛ `@media screen { body .text-3xs { font-size: 0.75rem; } }`؛ ارتقای ۵ قانون sub-12px در `globals.css` و ۵ نقطهٔ باریک در TSX؛ `tests/arch-css-typography-floor.test.ts` (12✓) |
| F-P1-3 | تعمیم `scope="row"` و `aria-sort` | تکمیل‌شده-با-محدودیت | ۵۱ سلول شناسهٔ سطر در ۳۳ فایل ادمین به `<th scope="row">` تبدیل شد (۹۸ → ۱۴۹؛ فایل‌های دارای آن ۵۷ → ۸۴) با حفظ تراز و وزن قلم؛ `DataTable.tsx:114-115,255-256` از پیش `scope="col"` + `aria-sort` (`ascending`/`descending`/`none`) دارد؛ `tests/arch-fe-row-headers.test.ts` (138✓)؛ **محدودیت:** سلول‌های پویا/چک‌باکس/ردیف‌های شماره‌ای عمداً دست‌نخورده ماندند |
| F-P1-4 | کاهش `!important` + سقف CI | حل‌شده-در-کد | `!important` از ۸۸۳ به ۸۰۱ (کاهش ۸۲)، بدون `!important` در کامنت‌ها؛ `tests/arch-css-important-ceiling.test.ts` (3✓) سقف ۸۰۱ را در CI نگه می‌دارد؛ `@media screen { html { scroll-padding-top: calc(var(--app-header-h, 6.5rem) + 0.5rem); } }` برای SC 2.4.11 |
| F-P1-5 | زنجیره‌سازی ۱۶ گارد باقی‌مانده | حل‌شده-در-کد | همان اجراکنندهٔ B-P1-2 که همهٔ فایل‌های `tests/**/*.test.ts(x)` را کشف می‌کند |
| F-P1-6 | فعال‌سازی تدریجی RUM | حل‌شده-در-کد | پیش‌فرض بیلد `NEXT_PUBLIC_RUM_ENABLED=1` در `Dockerfile` و `docker-compose.yml` با حفظ گارد حریم خصوصی فقطِ opt-in در کد؛ `tests/arch-rum-activation.test.ts` (7✓)، `tests/rum-guard.test.ts` (44✓) |
| F-P2-1 | منبع واحد پرتال↔مسیر | حل‌شده-در-کد | `src/lib/portal-nav.ts` (`PORTAL_ROUTES`، `CROSS_PORTAL_UTILITY_ROUTES = ['/messenger']`، `PORTAL_RENDER_DYNAMIC_RULE`)؛ `src/lib/home-route.ts` |
| F-P2-2 | گاردهای تجربی و مهاجرت اموجی | تکمیل‌شده-با-محدودیت | `tests/arch-fe-experience-guards.test.ts` (1313✓) خط مبنای ۷۲ اموجی تزئینی در ۴۵ فایل را به‌عنوان سقف بازگشت ثبت می‌کند؛ **محدودیت:** حذف تدریجی خود اموجی‌ها به فاز آینده موکول شد |
| F-P2-3 | هماهنگی SW/آفلاین و TTL اسنپ‌شات | حل‌شده-در-کد | `OFFLINE_SNAPSHOT_TTL_MS = 4h` در `offline-snapshot.ts`، اعمال در `public/offline.html` و `PwaOfflineSync.tsx`؛ `SKIP_WAITING` در `sw.js` + `reloadWithFreshSw()` در `VersionGuard.tsx`؛ `tests/arch-pwa-ttl-sw.test.ts` (14✓)، `tests/pwa-offline-guards.test.ts` (51✓) |
| F-P2-4 | بازنویسی مستندسازی و تأیید منابع | حل‌شده-در-کد | `description` در `layout.tsx`، `FRONTEND_SECURITY_REVIEW.md`، `ARCHITECTURE.md`، `tests/arch-docs-consistency.test.ts`؛ **منابع بیرونی تأیید شدند:** `docs/.arch-deep-research/external-sources-verified.md` اکنون **۲۹ منبع رسمی تأییدشده** (۴ اولیه + ۲۵ جدید) ثبت می‌کند؛ ۳ نشانی منسوخ (MinIO ×۲، Zod ×۱) تصحیح شد و فقط Dockerfile `HEALTHCHECK` جزئی تأیید شد (هش شفاف ثبت گردید). **یادداشت:** حداقل پارامترهای scrypt در OWASP Password Storage برای `N=2^17` (یا `N=2^14, p=5`) است، در حالی که `src/lib/auth.ts` فعلاً `N=2^14, r=8, p=1` دارد — هاردنینگ آینده |
| F-P2-5 | buildId در شواهد و پوشش `/proctor` + `/alumni` | حل‌شده-در-کد | `getBuildContext()` در `docs/.ux-audit-round3/{capture,capture-ch}.mjs`؛ `tests/arch-proctor-alumni-coverage.test.ts` (18✓) |

---

## ۳) راستی‌آزمایی نهایی (اجراشده در ۲۰۲۶-۱۲-۲۴)

| فرمان | نتیجه |
|---|---|
| `node scripts/run-tests.mjs` | **۲۰۷/۲۰۷ PASS** (۲۰۷ فایل کشف‌شده، ۰ شکست، ~۱۶۴ ثانیه) |
| `./node_modules/.bin/tsc --noEmit` | **exit 0** |
| `node scripts/ci-perf-gate.mjs --check-config` | **12 PASS / 0 FAIL** |
| `git diff --check` | بدون خطای فاصلهٔ اضافی (فقط هشدارهای CRLF) |

### وضعیت کامیت، فشار و استقرار
- تمام تغییرات در شاخهٔ `FINAL` در ۱۱ کامیت تفکیک‌شده (`efa9ee66` … `816f1c4f`) به‌همراه کار همکاران (`f4ef0982`، `5fc2e8c5`، `21c585c3`) ثبت و به `origin/FINAL` فشار داده شد.
- کامیت `816f1c4f` (`perf(docker)`) حذف `chmod -R a+rX /app` را از استیج migrator تکمیل و گارد `tests/arch-ops-migrator-cluster.test.ts` (16✓) را برای جلوگیری از بازگشت آن اضافه کرد (~۷ دقیقه کاهش بیلد migrator).
- استقرار روی سرور `b.afagh.ac.ir:2222` (`/root/afagh`) با `HEAD = 816f1c4f` مطابق `origin/FINAL` تأیید شد: `/login` → 200، کانتینرهای `app`/`postgres`/`redis`/`minio` healthy، `migrator` با خروج ۰ و RLS 126/126، پشتیبان ۶۳MB با sha256 و آرشیو سالم، هدرهای `X-Frame-Options: SAMEORIGIN` و `frame-ancestors 'self'` و HSTS.
- ایمیج بهینه‌شدهٔ migrator (`afagh-migrator:latest`، بدون `chmod -R a+rX /app`) چندبارسازی شد و با کاربر `afaghmig` (10001) دسترسی خواندن `/app` و نوشتن `/backups` و `/secrets` تأیید گردید؛ اجرای کامل ۶ گام migration با خروج ۰ (~۷۰ ثانیه)، RLS 126/126 و پشتیبان ۶۳٫۰۱MB با sha256 و آرشیو سالم به‌دست آمد.

### باقی‌مانده‌ها (فازهای آینده / وابسته به میرور)
- انتقال تدریجی مسیرهای `app-isolated` به استخر RLS و حذف ستون‌های خام PII (B-P0-3، B-P1-1) — مستلزم backfill و راستی‌آزمایی روی دادهٔ پروداکشن است؛
- بازنشستگی صدها ماژول نوشتنی legacy جهت حذف `DATABASE_URL` از سرویس `app` (B-P1-4 / D5)؛
- مهاجرت بنرهای قدیمی به `SubHeader.tsx` و حذف تدریجی اموجی‌های تزئینی (F-P1-1، F-P2-2)؛
- بازگشت به پین `MINIO_IMAGE=RELEASE.2025-04-22T22-12-26Z` پس از رفع خطای 502 میرور `docker.arvancloud.ir` (فعلاً `minio/minio:latest` به‌عنوان جایگرین موقت در `.env` سرور است)؛
- هم‌راستاسازی کامل پارامترهای scrypt در `src/lib/auth.ts` با حداقل توصیهٔ فعلی OWASP Password Storage (یادداشت تأییدشدهٔ منابع بیرونی).
