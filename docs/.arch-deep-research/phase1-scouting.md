# چکیدهٔ پژوهش اولیه — حسابرسی معماری عمیق سامانهٔ جامع آفاق (بک‌اند + فرانت‌اند)

> **نویسنده:**谭溯源 (Tan) · پژوهشگر فاز ۱ · تیم `research-afagh-architecture`
> **مبنای قطعی:** مخزن `C:/git/afagh`، HEAD `e847a074` («رفع جستجوی کد دانشجویی و سال ورود در فهرست دانشجویان»)، خوانده‌شده در ۲۳ دسامبر ۲۰۲۶.
> **قواعد استناد:** هر **(واقعیت)** با `مسیر/فایل:خط` خوانده‌شده در همین نشست پشتیبانی می‌شود؛ **(استنتاج)** داوری تحلیلی پژوهشگر است. مبنای استناد، درخت HEAD است؛ هرجا از فایلِ تغییریافتهٔ درخت کار سخن رود، صریحاً «درخت کار» قید شده است.
> **محدودیت:** پژوهش خالصِ خواندن کد و اسناد؛ هیچ کد تولیدی، تست یا مهاجرتی ویرایش یا اجرا نشده و به سرور تولید دسترسی زده نشده است.

---

## الف) نقشهٔ بک‌اند

### الف-۱) شالوده و استقرار — از لبه تا دیتابیس

**(واقعیت)** استک اعلام‌شده در `afagh-next/package.json:47-65` عبارت است از Next.js `16.5.1`، React/React-DOM `19.2.8`، Drizzle ORM `0.45.2`، `pg` `8.13.1`، `ioredis` `6.0.0`، `minio` `8.0.7`، `zod` `4.6.7`، `chart.js` `4.5.1`، `docx` `9.8.1` و `server-only` `^0.0.1`؛ در توسعه `@electric-sql/pglite` `^0.5.15` و `drizzle-kit` `^0.31.10` و `tsx` `^4.23.13` حضور دارند. تعداد اسکریپت‌های `package.json` برابر ۴۰ است و اسکریپت `test`本身 ۱۷۳ فرمان `tsx` را به‌هم زنجیر می‌کند (`afagh-next/package.json:22`)، در حالی که ۱۸۹ فایل `*.test.ts(x)` روی دیسک وجود دارد.

**جریان درخواست (استنتاج، بر مبنای خطوط زیر):** مرورگر ← Caddy/TLS ← کانتینر `app` (پورت ۸۰۸۰) ← `server-cluster.cjs` (توزیع round-robin بین ورکرها) ← `server.js` (Next standalone) ← `proxy.ts` (بررسی شکل کوکی) ← layout نقش‌محور (`requireRole`/`getSessionUser`) ← Server Component یا Server Action یا Route Handler ← استخر `pool` (مالک اسکیما، BYPASSRLS) یا `appPool` (نقش `afagh_app` با RLS) ← PostgreSQL 16؛ و در کنار آن Redis (قفل، نرخ، نشست) و MinIO (بایگانی).

**(واقعیت)** `afagh-next/next.config.mjs` چند تصمیم معماری مهم را ثبت کرده است:
- شناسهٔ بیلد `NEXT_PUBLIC_BUILD_ID` برای تشخیص «باندل کهنه» در برابر `/api/version` (`next.config.mjs:13-23`, `:69`)؛
- `serverExternalPackages` شامل `minio` و سه ماژول `docxtemplater`/`pizzip` به‌دلیل شکست باندل Turbopack و `require` پویا (`next.config.mjs:30-33`)، به‌همراه `outputFileTracingIncludes` برای کپی صریح آن‌ها به خروجی standalone (`next.config.mjs:34-47`) — سابقهٔ بروز ۵۰۰ در تولیدِ ساخت docx؛
- `experimental.staleTimes` با `{ dynamic: 0, static: 180 }` (`next.config.mjs:62-67`)؛ توضیح :۵۰-۶۰ پیشنهاد ۱۰ ثانیه‌ای را مطرح می‌کند ولی خط :۶۵ علت بازگشت به صفر را «نمایش اعداد ترم قبلی تا ۱۰ ثانیه پس از سوییچ ترم» بیان می‌کند؛
- هدرهای امنیتی_base شامل `nosniff`، `Referrer-Policy`، `Permissions-Policy`، CSP حداقلی `object-src 'none'; base-uri 'self'` و HSTS (`next.config.mjs:81-113`)، «no-store + noindex» برای مسیرهای استعلام عمومی حاوی PII (`next.config.mjs:84-92`, `:107-113`)، و کش طولانی برای `manifest.webmanifest` / `icons` / `fonts` (`next.config.mjs:114-139`)؛ سابقهٔ ۱۷ بار درخواستِ فایل ۶۷۶ بایتیِ manifest در یک HAR ذکر شده است.
- `poweredByHeader: false` (`next.config.mjs:71`) و حذف کلید `eslint` در Next 16 (`next.config.mjs:25-28`)؛ پروژه اسکریپت `lint` مستقل ندارد و دروازه‌های CI تایپ‌چک و تست‌اند.

**(واقعیت)** `afagh-next/server-cluster.cjs` راه‌انداز چندپروسه‌ای است. انگیزه در `:6-10` کمی شده: یک درخواست runtime حدود ۱۳–۲۲ms CPU می‌خورد، سقف تک‌پروسه ~۵۰–۷۰ rps در برابر تقاضای ~۲۰۰ rps از ۲۰۰۰ دانشجوی هم‌زمان. تعداد ورکرها `AUTO_WORKERS = max(1, min(cpus, 8))` است (`server-cluster.cjs:32-46`) و سقف مجاز `2×` هسته‌ها. بودجهٔ اتصال Postgres در `:51-59` بر مبنای «۶۴ اصلی + ۲۴ RLS = ۸۸ < ۱۰۰» تقسیم می‌شود: `AFAGH_DB_POOL_MAX = max(4, floor(64 / workers))` و `AFAGH_RLS_POOL_MAX = max(3, floor(24 / workers))`. سازگاری با تک‌پروسه‌ای بودن در `:15-18` توضیح داده شده: قفل‌ها و محدودیت‌ها روی Redis و زنجیرهٔ audit با advisory-lock پایدارند، کش‌های درون‌حافظه‌ای per-worker می‌شوند. حفاظت در برابر crash-loop (`rapid > 12` در `:88-103`)، پروفایل V8 با پرچم `/tmp/afagh-cpuprof.enable` (`:75-84`, `:129-133`) و خاموشی نرم ۱۵ ثانیه‌ای (`:105-125`) نیز حضور دارد. هر ورکر `require('./server.js')` را بارگذاری می‌کند (`:134`).

**(واقعیت)** `afagh-next/Dockerfile` چهار مرحله دارد: `base` (`node:22-bookworm-slim`، `:13`)؛ `deps` (`npm ci --omit=optional`، `:18-20`)؛ `migrator` (`:25-92`) با نصب امنِ `postgresql-client-16` از مخزن PGDG و تأیید اثر انگشت کلید `B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8` (`:31-73`) و فرمان شش‌گام `:85-92`: پشتیبان + مهاجرت نسخه‌دار (`migrate-db.mjs`) → پچ‌ها (`apply-patches.mjs`) → دادهٔ پایه (`seed-base.mjs`) → سید سهام (`seed-saham-codes.mjs`) → سخت‌سازی و RLS (`hardening.mjs`) → راستی‌آزمایی پشتیبان (غیربحرانی)؛ `builder` (`:98-120`) با `AFAGH_DEMO_LOCK=1` (`:106`) و `NEXT_PUBLIC_RUM_ENABLED=0` (`:110`) و `NEXT_SKIP_TYPE_CHECK=1` (`:115`)؛ و `runner` (`:123-142`) با کاربر غیر-root `nextjs` (uid 1001)، `HEALTHCHECK` روی `/login` و `ENTRYPOINT ["/app/docker-entrypoint.sh"]`. `docker-entrypoint.sh:5-13` دسترسی `/app/public/uploads` را اصلاح و `server-cluster.cjs` را اجرا می‌کند.

**(واقعیت)** استقرار پروداکشن توسط `docker-compose.yml` ریشه و `Makefile` هدایت می‌شود. `Makefile:30-31` گیت `check-env` را با `secret-policy.mjs --check .env` اجرا می‌کند و `up` به آن وابسته است (`:34-36`). `Makefile:82-105` پشتیبان فشرده، راستی‌آزمایی، DR drill (`--restore-db afagh_drill`) و بازگردانی را پوشش می‌دهد؛ `make admin` حساب مدیر را با رمز تصادفی و تغییر اجباری می‌سازد (`:107-108`). در `docker-compose.yml`، سرویس‌های داده (`postgres:16-alpine`، `redis:7-alpine`، `minio`) روی شبکهٔ داخلی `dbnet: internal: true` (`:151-153`) و پورت‌های loopback منتشر شده‌اند؛ `app` روی هر دو شبکهٔ `dbnet` و `default` است (`:265-312`) و `mem_limit: 3g` و `cap_drop: [ALL]` دارد؛ `postgres` `mem_limit: 1g` و `LANG: C.UTF-8` برای مرتب‌سازی فارسی (`:155-183`)؛ `redis` با `--appendonly yes --requirepass` و `mem_limit: 256m` (`:184-209`). متغیرهای امنیتی اجباری (`AFAGH_PII_KEY`، `AFAGH_APPLICANT_PORTAL_SECRET`، `AFAGH_VIRTUAL_CLASS_SECRET`، `REDIS_PASSWORD`، سه رمز دیتابیس/شیء) در `:38-59` و `:120-138` با `:?` fail-fast شده‌اند. سرویس `scheduler` (`:312-344`) با `alpine:3.20` و `deploy/scheduler.sh` هر ۶۰ ثانیه پویش‌های `/api/cron/*` را با فواصل ENV-محور صدا می‌زند و کلیدها را از ولوم `afagh_cron_secrets:/secrets:ro` می‌خواند. `afagh-next/docker-compose.yml:4-20` صریحاً «فقط توسعهٔ محلی» است، پورت‌ها به `127.0.0.1` قید شده و سخت‌سازی `no-new-privileges` + `pids_limit` + `cap_drop` را دارد. `caddy/Caddyfile:2-4` با `reverse_proxy app:8080` و `encode zstd gzip`، CSP کامل‌تر با `'unsafe-inline'` و `frame-ancestors 'self'` و `X-Frame-Options "SAMEORIGIN"` را در لبه اعمال می‌کند (`caddy/Caddyfile:5-28`).

**(استنتاج)** تناقضی میان دو لایهٔ امنیتی دیده می‌شود: `next.config.mjs:75-79` صریحاً می‌گوید `frame-ancestors`/`X-Frame-Options` عمداً در Next گذاشته نشده چون سامانه «در دامنهٔ واسط داخل iframe» استفاده می‌شود، حال آنکه `caddy/Caddyfile:8,22` دقیقاً `SAMEORIGIN` و `frame-ancestors 'self'` را تحمیل می‌کند و CSP لبه با `'unsafe-inline'` از CSP حداقلی Next فراتر می‌رود. این دو روایت دربارهٔ یکپارچگی iframe و سیاست CSP باید در فصل حسابرسی مستقل روشن شوند. تناقض کوچک‌تر: نظرات `server-cluster.cjs:21-23` و `docker-entrypoint.sh:9` هنوز «پیش‌فرض ۶ ورکر» می‌گویند، در حالی که مقدار实际 `:37` برابر ۸ است؛ و `:53` از بودجهٔ «۸ + ۳ برای هر ورکر» سخن می‌گوید که با تقسیم ۶۴/۸=۸ و ۲۴/۸=۳ سازگار است.

### الف-۲) لایهٔ داده، مهاجرت و RLS

**(واقعیت)** شمارش مستقیم دیسک: `src/db/schema.ts` دارای ۵٬۵۱۰ خط و ۲۵۹ تعریف `pgTable` است؛ هشت فایل fragment مجموعاً ۲۵ جدول دیگر را تعریف می‌کنند (`schema-council.ts`:۲، `schema-discipline.ts`:۲، `schema-dorm.ts`:۱، `schema-enrollment-approvals.ts`:۱، `schema-payroll-plus.ts`:۱۴، `schema-timecontrol.ts`:۱، `schema-warnings.ts`:۱، `schema-welfare.ts`:۳) → مجموع **۲۸۴ جدول**، همان‌طور که کارت پارامتر ثبت کرده است. پوشهٔ `drizzle/` شامل ۱۹۳ فایل `*.sql` و `meta/_journal.json` با ۱٬۳۵۷ خط است؛ `drizzle.config.ts:3-8` dialect را `postgresql`، ورودی را صرفاً `./src/db/schema.ts` و خروجی را `./drizzle` تعیین می‌کند. **(استنتاج)** این بدان معناست که ۲۵ جدول fragment خارج از مسیر تولید خودکار `drizzle-kit generate` قرار دارند و باید با پچ/مهاجرت دستی نگهداری شوند — ریسک انحراف اسکیما که در فصل ۳ باید سنجیده شود.

**(واقعیت)** سربرگ `src/db/schema.ts:1-6` می‌گوید نگاشت ۱:۱ از `schema.sql` فاز صفر (۷۳ جدول) بوده و لایهٔ سخت‌سازی در `pg-hardening.sql` است؛ این سربرگ در برابر ۲۵۹ جدول امروزی کهنه شده است. ابتدای فایل، هستهٔ هویت مستقل و چنددانشگاهی را نشان می‌دهد: `roles`، `permissions`، `role_permissions` (`:10-30`)، سپس `persons` با ستون‌های `canonicalNationalCode` و نسخهٔ رمزشدهٔ `canonicalNationalCodeEnc` و شاخص کور `canonicalNationalCodeBlindIndex` (`:34-45`)، و `person_source_identities` با کلید `(universityId, sourceStudentCode)` و فیلدهای `identityStatus`/`matchConfidence` (`:47-70`)؛ توضیح :۴۱ می‌گوید منبع حقیقت همچنان ستون plaintext است تا زمان cutover کامل.

**(واقعیت)** `src/db/index.ts` قلب دسترسی به داده است:
- `requireEnvInProd` (`:15-24`) در production بدون `DATABASE_URL` / `DATABASE_URL_APP` fail-fast می‌دهد (به‌جز در builders چون `NEXT_PHASE` تنظیم است)؛ `assertProdSecrets()` پیش از ساخت هر استخر فراخوانی می‌شود (`:29`)؛
- سقف استخرها `APP_POOL_MAX` (پیش‌فرض ۲۰) و `RLS_POOL_MAX` (پیش‌فرض ۱۰) با محدودیت ۱۰۰ (`index.ts:35-41`)؛ `pool` + `db` (مالک اسکیما) در `:45-52` و `appPool` + `appDb` (نقش `afagh_app`، `NOSUPERUSER NOBYPASSRLS`) در `:95-102`؛
- `ensureDbSchemaPatches()` (`:62-89`) در production عمداً پچ‌زنیِ خودکار را رد می‌کند (`schema_patches_skipped_in_prod`) و تنها در dev `patches.sql` را اجرا می‌کند؛
- `withUserRls(userId, fn)` (`:116-152`) یک تراکنش روی `appDb` باز می‌کند و `set_config('app.user_id', ..., true)` را به‌صورت تراکنش‌محور تنظیم می‌کند. سیاست **fail-closed** در `:109-114` و `:137-144` صریح است: در production در صورت از دست رفتن زیرساخت RLS هیچ fallback به اتصال مالک وجود ندارد و خطای امنیتی کنترل‌شده برگردانده می‌شود؛ فقط در dev fallback با هشدار مجاز است (`:145-150`).

**(واقعیت)** `src/db/patches.sql` (۵۸۱ خط) جدول‌های تکمیلی چون `api_audit_logs` و `notification_templates` (`:1-16`)، ستون‌های `process_definitions`/`process_steps` و `educational_regulations`/`students` (`:18-35`)، و کش `analytics_snapshots` و ایندکس‌های BI (`:37-50`) را اضافه می‌کند. `src/db/pg-hardening.sql` (۱٬۷۹۳ خط) پنج لایه را پوشش می‌دهد (`:1-6`): ایندکس‌های داغ (`:7-14`)، الگوی پارتیشن‌بندی ترمی (`:16-20`، در حالت comment/الگو)، RLS (`:22-...`)، آرشیو سرد (`:532-535`) و نگهداشت (`:536-538`). آمار مستقیم: **۱۳۸** `ENABLE ROW LEVEL SECURITY` و **۱۶۵** `CREATE POLICY`. نقش `afagh_app` در `:35-52` idempotent ساخته/رمز آن چرخش داده می‌شود و `GRANT SELECT ON ALL TABLES` + `ALTER DEFAULT PRIVILEGES` می‌گیرد؛ `:86-131` «deny-all» برای جداول راز/بایگانی (RLS بدون سیاست + REVOKE صریح)؛ `:132-304` سیاست‌های SELECT با تعریف مشترک `uid`؛ `:305-531` سیاست‌های نوشتن و **گرنت ستونی** ضد Mass Assignment (مثلاً دانشجو می‌تواند `status`/`waitlistPosition` را بنویسد ولی نه `gradeValue` را، طبق توضیح :۳۰-۳۱). بخش‌های بعدی RLS را برای جداول مالی (`:582-812`)، امتحانات (`:813-1027`)، انضباطی/شورا/خوابگاه/پایان‌نامه/حقوق (`:1028-1258`) و آزمون آنلاین و اعتراض نمره (`:1402-1533`, `:1751-1793`) گسترش می‌دهند. مالک `afagh` دارای `BYPASSRLS` است، پس داشبوردهای مدیریتی/BI بدون تغییر کار می‌کنند (`:32`).

**(واقعیت)** چنددانشگاهی و ترم در لایهٔ اپ با دو کوکی پیاده شده است: `UNIVERSITY_COOKIE = 'afagh_uni'` در `src/lib/university-scope.ts:11-14` (با `expert_scopes` و `UNI_THEMES`) و `TERM_COOKIE = 'afagh_term'` در `src/lib/term-scope.ts:7-11` (با `TEACHING_TERM_TYPES = ['NORMAL','SUMMER']`، `HIDDEN_TERM_TYPES` و محدودیت ۳۰ ترم در سوییچر). ستون `universityId` در سراسر اسکیما و در `SessionUser` (`src/lib/auth.ts:54`) و RLS حضور دارد.

### الف-۳) احراز هویت، نشست و نقش‌ها

**(واقعیت)** `src/lib/auth.ts` (۹۵۷ خط) مرکز احراز است:
- رمزها با `scrypt` (N≥۱۶۳۸۴، r=8، p=1، `maxmem=256MB`) و salt ۱۶ بایتی هش می‌شوند (`:30-39`, `:316-320`)؛ توکن نشست ۶۴ کاراکتر hex تصادفی است که فقط `sha256(token)` در جدول `sessions` ذخیره می‌شود (`:40`, `src/proxy.ts:8-15`)؛
- سقف مطلق نشست ۴ ساعت بدون تمدید لغزان (`:68-78`)؛ کوکی `httpOnly`، `path: '/'`，host-only، با `secure`/`sameSite` از `sessionTransport` (`:80-129`)؛
- مهاجرت به پیشوند `__Host-afagh_session` پشت گیت `AFAGH_SESSION_COOKIE_PREFIX=host` و **dual-read/dual-write** پیاده شده است: `readSessionToken` (`:150-156`) ابتدا نام جدید را می‌خواند، `writeSessionCookie` (`:167-174`) هر دو نام را می‌نویسد و `clearSessionCookies` (`:177-180`) هر دو را پاک می‌کند؛
- `getSessionUserCached` (`:230-309`) از `React.cache()` و یک کش درون‌پروسه‌ای با TTL ۱۵ ثانیه و سقف ۵٬۰۰۰ مدخل (`:203-204`, `:299-307`) بهره می‌برد تا JOIN چهارجدولی `sessions × users × user_roles × roles` را که در `/admin` چهار بار در یک درخواست اجرا می‌شد، حذف کند؛ roles با `filterActiveRoles` بر مبنای `user_roles.validFrom/validUntil` فیلتر می‌شوند (`:274-286`)؛ کاربر غیرفعال حتی با نشستِ باز باطل می‌شود (`:264-269`)؛
- `login()` (`:638-758`) دو لایه نرخ‌محدودسازی دارد: per-IP (۱۰۰/۱۰ دقیقه با `LoginRateLimitError`) و per-account (۵/۱۰ دقیقه + تأخیر تصاعدی)، رزرو پیش از `scrypt`؛ شناسه فقط کد پرسنلی/کاربری یا شماره دانشجویی است (ورود با کد ملی حذف شده، :۶۶۷-۶۶۹) و «گسترش هم‌شخصی» حساب‌های linked را کاندیدا می‌کند (`:700-705`)؛ `MAX_SESSIONS_PER_USER = 8` (`:523`)؛
- حالت دمو opt-in است و در production همیشه خاموش؛ قفل build-time `NEXT_PUBLIC_AFAGH_DEMO_LOCK=1` در `:328-332` و `src/app/professor/documents/actions.ts:20-23`، و حساب‌های دمو در `:371-402`؛
- نقش‌توانایی در جدول‌های `roles`/`permissions`/`role_permissions`/`user_roles`، با `requireRole()` (`:898-911`) و `homeFor()` در `src/lib/home-route.ts:17-42` به‌عنوان قاعدهٔ خالصِ اولویت کارتابل؛
- مسیرهای تکمیلی احراز: `src/lib/gov-sso-core.ts:1-20` (پنجرهٔ واحد دولت با `state` امضاشده و تبادل code)، `src/lib/login-otp-core.ts:1-15` (OTP شش‌رقمی، ۵ دقیقه، ۵ تلاش، صرفاً HMAC)، `src/lib/account-switch.ts:1-10` (Server Action با HMAC توکن و `assertServerActionOrigin`)، `src/lib/session-lock.ts:1-13` (قفل بیکاریِ سرور-محور با Redis)، `src/lib/secret-guard.ts:1-18` و `src/lib/proxy-trust.ts:1-20` (اعتماد به هدر پروکسی با HMAC).

**(استنتاج)** ناهماهنگی مشخص: `src/proxy.ts:57` تنها کوکی `token` را می‌خواند و `src/lib/auth.ts:102-110` خود اذعان دارد که پیش از حذف نام قدیمی، `proxy.ts` باید به dual-read ارتقا یابد؛ یعنی مهاجرت `__Host-` ناتمام مانده است. همچنین `/api/notifications` و `NotificationsBell.tsx` در **درخت کار** حذف شده‌اند (بخش هـ)، در حالی که `src/app/api/notifications/route.ts` در HEAD `e847a074`仍然存在 است.

### الف-۴) موتورهای دامنه و لایهٔ سرویس

**(واقعیت)** `src/lib` شامل ۳۸۷ فایل `.ts/.tsx` (۳۰۳ فایل سطح بالا) است. الگوی غالب جداسازی «هستهٔ خالص `*-core` / `*-rules` (بدون DB، تست‌پذیر با `tsx`) + موتورِ `server-only` متصل به Drizzle» است؛ نمونه‌ها: `grade-objection-core.ts:1-8`، `gov-sso-core.ts:1-8`، `login-otp-core.ts:1-8`، `scheduling-core.ts`، `finance-rules/index.ts`. دسته‌بندی ۲–۴ فایل کلیدی در هر دامنه:

| دامنه | فایل‌های کلیدی (`مسیر:خط`) | وظیفه و نکتهٔ معماری |
|---|---|---|
| مالی و شهریه | `src/lib/finance-rules/index.ts:1-10`؛ `src/lib/tuition-engine.ts:1-12`؛ `src/lib/accounting/posting.ts:14,350`؛ `src/lib/payment-gateway.ts:90-95` | ترتیب قانونی اقلام مالی صریح مستند (ناخالص → تخفیف → پوشش بنیادها → سهم دانشجو → مانده)؛ شهریه بدون نرخ سخت‌کد؛ حسابداری دوطرفه GL با قفل advisory و شمارهٔ پیوسته؛ آداپتور درگاه (زرین‌پال، مهلت ۱۵ ثانیه) |
| ثبت‌نام و ظرفیت | `src/lib/enroll-engine/submit.ts:636`؛ `src/lib/enrollment-count.ts:522`؛ `src/lib/enrollment-financial-gate.ts` | قفل اتمیک `pg_advisory_xact_lock(hashtext('enroll:' || studentId))` و Cross-check مالی/دریافت، گیت پرداخت و ظرفیت |
| برنامه‌درسی و زمان‌بندی | `src/lib/scheduling-core.ts`؛ `src/lib/scheduling-engine.ts:423,448,925`؛ `src/lib/curriculum-validator.ts`؛ `src/lib/class-session-generator.ts:148,306` | قفل ردیف `FOR UPDATE` برای تخصیص اتاق/جلسه، اعتبارسنجی برنامه، ولیدیتهی ترمی با advisory-lock |
| امتحانات و آزمون آنلاین | `src/lib/exam-engine.ts:1-20,171,465,599,892`؛ `src/lib/online-exam-attempt-engine.ts:614`؛ `src/lib/online-exam-proctor.ts`؛ `src/lib/online-exam-seb.ts` | زنجیرهٔ تحویل و دادرسی اوراق (Chain of Custody) با هش زنجیره‌ای و ده‌ها advisory-lock / `FOR UPDATE`؛ تلاش/پاسخ/مراقبت/قفل SEB آزمون آنلاین |
| نمرات و اعتراض | `src/lib/grade-objection-core.ts:1-12`؛ `src/lib/grades/finalize-lock.ts`؛ `src/lib/verification.ts` (۱٬۵۶۲ خط) | قواعد خالص اعتراض و بازبینی، قفل نهایی‌سازی نمرات و تأیید مدارک/کارنامه |
| حضور و غیاب | `src/lib/attendance-control.ts:1-15`؛ `src/lib/class-session-generator.ts` | حالت‌های `PROFESSOR`/`CONTROLLER`/`BOTH` با تنظیم `ATTENDANCE_RECORDER_MODE`؛ ثبت به نام استاد درس |
| حقوق و قرارداد | `src/lib/payroll-engine.ts:1-15,1374`؛ `src/lib/contract-engine.ts`؛ `src/lib/payroll-approvals.ts:83,129` | محاسبهٔ حق‌التدریس، قراردادها، زنجیرهٔ هش `audit_logs` و قفل ردیف در تأییدیه‌ها |
| فارغ‌التحصیلی و مهاجرت | `src/lib/graduation-engine.ts:1-15,851`؛ `src/lib/migration/engine.ts:1-15`؛ `src/lib/migration/tuition.ts` | ممیزی فارغ‌التحصیلی با `FOR UPDATE`؛ موتور مهاجرت Legacy→PG شامل نرمال‌سازی، شهریه و تطابق عکس |
| پشتیبان‌گیری و حسابرسی | `src/lib/backup-dump.ts:1-15`؛ `src/lib/backup-signing.ts:20-28`؛ `src/lib/audit-writer.ts:24`؛ `src/lib/audit-chain.ts:1-10` | دامپ با لیترال‌های Postgres (`quote_nullable`) برای بایت‌دقتی jsonb/آرایه؛ امضای HMAC اختصاصی؛ نویسندهٔ سریالیزهٔ حسابرسی با advisory-lock |
| اعلان و پیام‌رسان | `src/lib/messaging.ts:19-24`؛ `src/lib/message-center.ts:1-15`؛ `src/lib/messenger-bot.ts:20-24` | هشت کانال (`INAPP`، `SMS`، `TELEGRAM`، `BALE`، `EITAA`، `SOROUSH`، `IGAP`)؛ سانسور متن OTP (`OTP_REDACTED_BODY`) |
| یکپارچه‌سازی‌ها | `src/lib/api-integrations.ts:17-30,120,252`؛ `src/lib/sama-sync/*`؛ `src/lib/sanjesh/*`؛ `src/lib/samin/*` | سرویس‌های درونی وظیفهٔ گردش‌کار (ایران‌داک)، همگام‌سازی سما، خواندن سنجش و اتصال ثمین |

**(استنتاج)** نقطهٔ قوت تثبیت‌شده، «اتمیکیت صریح» است: جست‌وجوی `pg_advisory_xact_lock` و `.for('update')` در ده‌ها موتور حیاتی (مالی، ثبت‌نام، امتحان، حقوق، فارغ‌التحصیلی) نشان می‌دهد همزمانی به‌شانس واگذار نشده است. در مقابل، پراکندگی ۳۸۷ ماژول با برخی هم‌پوشانی‌ها (مثلاً چهار فایل `audit*.ts` و چندین `*-engine`/`*-core`) بدهیِ نگهداشت بالایی ایجاد می‌کند و نیازمند نقشهٔ وابستگی در فاز ۳ است.

### الف-۵) API routes (۱۱۷)

**(واقعیت)** ۱۱۷ فایل `src/app/api/**/route.ts` با مجموع ۳٬۰۴۶ خط وجود دارد. توزیع بر اساس پوشهٔ نخست: `admin` ۶۷، `exam` ۱۱، `cron` ۹، `session` ۳، `payment` ۳، `student` ۲، `scope` ۲، `lms` ۲، `auth` ۲، و بقیه تک‌مسیرها (`health`، `version`، `perf`، `verify`، `waiting-room`، `enroll`، `notifications`، `photo`، `archive`، `client-error`، `card-design`، `igap`، `telegram`، `bale`، `eitaa`، `soroush`). پوشهٔ `admin` خود به ۲۵ زیربخش تقسیم می‌شود که پرتراکم‌ترین آن‌ها `payroll` (۱۰)، `migration` (۹)، `curriculum` (۹)، `finance` (۸) و `online-exams` (۷) است.

**(واقعیت)** الگوی اعتبارسنجی/پاسخ/خطا با سه نمونهٔ خوانده‌شده:
- `src/app/api/cron/bi-refresh/route.ts`: `dynamic = 'force-dynamic'` (`:11`)؛ احراز ماشین‌به‌ماشین با `timingSafeEqual` و `x-cron-secret` خوانده‌شده از `getSetting` به‌صورت fail-closed (`:30-50`)؛ `guardedRateLimit` ۳۰/۶۰ ثانیه (`:39`)؛ `assertSameOrigin` (`:64`)؛ ثبت ممیزی best-effort (`:52-61`)؛ پاسخ `{ ok, ... }` و کد ۴۰۱/۴۲۹/۴۰۰/۵۰۰ (`:63-98`)؛
- `src/app/api/exam/attempt/[id]/answer/route.ts`: `runtime = 'nodejs'` و `force-dynamic` (`:8-9`)؛ ترتیب «نشست → `assertCsrf` → اعتبارسنجی شناسه → `checkRunAccess` → `saveAnswer`» (`:11-49`)؛ خطاها با `examError(...)` و پیام فارسی + `nextStep` به همراه کد ۴۰۱/۴۰۰، و حل تعارض سؤال‌به‌سؤال با `seq`/`actionAt` (`:40-45`)؛
- `src/app/api/health/route.ts:34-105`: بررسی سه زیرساخت `db` (همیشه)، `redis` و `minio` (فقط در صورت تنظیم) با مهلت ۳ ثانیه و بدون افشای رشتهٔ اتصال، وضعیت `ok|down|skipped` و کد ۲۰۰/۵۰۳؛ و `src/app/api/version/route.ts:14-18` پاسخ `{ id: NEXT_PUBLIC_BUILD_ID }` با `no-store`.

**(استنتاج)** نبودِ لایهٔ اعتبارسنجی یکپارچه (مثلاً Zod) در این سه نمونه محسوس است؛ اعتبارسنجی عمدتاً دستی (`Number.isFinite`) و امنیت به ترتیب صدا زدن گاردها در هر route سپرده شده است. ده مسیر `cron`، پنج webhook پیام‌رسان و سه مسیر `payment/callback` سطح حملهٔ بیرونی را تشکیل می‌دهند و در فصل امنیت بک‌اند باید تک‌تک بررسی شوند.

### الف-۶) زیرساخت و یکپارچه‌سازی

**(واقعیت)** `src/lib/objectStore.ts:10-20,136-141` دو باکت MinIO را جدا می‌کند: `ARCHIVE_BUCKET` (`afagh-archive`) برای اسناد دانشجویی و `BACKUP_BUCKET` (`afagh-backup`) برای پشتیبان، با پیشوند `BACKUP_KEY_PREFIX = 'afagh-backup/'` و تفکیک امن اعتبارنامه (`:52-117`). `src/lib/rateLimit.ts:24-55` از `ioredis` با breaker ۳۰ ثانیه و fallback درون‌حافظه‌ای استفاده می‌کند؛ IP از مسیر HMAC-احرازشدهٔ `proxy-trust.ts` می‌آید. `src/lib/session-lock.ts:1-13` پرچم قفل بیکاری را در Redis نگه می‌دارد تا رفرش نتواند قفل را دور بزند. کارهای پس‌زمینه در دو شکل‌اند: سرویس `scheduler` در `docker-compose.yml:312-344` با ۹ مسیر `/api/cron/*`، و `messenger-poll-worker.ts` برای دریافت ورودی ربات‌ها. پیام‌رسان‌ها در `messaging.ts:24` و `messenger-bot.ts:20-24` هشت کانال را پوشش می‌دهند؛ درگاه پرداخت در `payment-gateway.ts:90-95` آداپتور زرین‌پال (سندباکس/تولید) است و `api-integrations.ts:120,252` اجرای سرویس‌های وظیفه و ردیابی `api_audit_logs` را بر عهده دارد. در `src/db/pg-hardening.sql` الگوی پارتیشن‌بندی ترمی (`:16-20`) تنها به‌صورت کامنت/الگو باقی مانده و هنوز اجرا نشده است.

### الف-۷) کیفیت و تست

**(واقعیت)** ۱۸۹ فایل `*.test.ts(x)` در `tests/`، ۱۵ فایل `*-guard*.test.ts`، ۴۱۹ فایل در `scripts/`، و بنچمارک در `tests/perf/engines.bench.ts`، `scripts/bench-*.mjs` و `benchmarks/` (`baseline.json`، `baseline.server.json`، `rum-thresholds.json`) وجود دارد. `benchmarks/rum-thresholds.json:1-10` آستانهٔ p75 Core Web Vitals (LCP ۲۵۰۰ms، INP ۲۰۰ms، CLS ۰٫۱) را از `web.dev/articles/vitals` ثبت کرده است.

**(استنتاج — یافتهٔ قابل اقدام)** با مقایسهٔ فهرست فرمان‌های `package.json:22` با فهرست فایل‌های تست، **۱۶ فایل تست در `npm test` زنجیر نشده‌اند** (از جمله `tests/proxy-trust.test.ts`، `tests/cartable-subheader-rule.test.ts`، `tests/university-scope-pure.test.ts`، `tests/term-scope-current.test.ts`، `tests/transcript-tuition-type.test.ts`)؛ یعنی با ۱۷۳ فرمان اجرا، ۱۶ گارد در CI اعمال نمی‌شوند. این شکاف مستقیم در فصل ۲ و ۳ بک‌اند و فرانت‌اند قابل گزارش است.

---

## ب) نقشهٔ فرانت‌اند

### ب-۱) پوسته و App Router

**(واقعیت)** ۲۳۰ فایل `page.tsx` و ۷ فایل `layout.tsx` در `src/app/` وجود دارد. `src/app/layout.tsx` پوستهٔ ریشه است: `metadata` و `viewport` (`:13-26`)، `<html lang="fa" dir="rtl" suppressHydrationWarning>` و پیش‌بارگذاری ۵ فونت Vazirmatn (`:28-42`)، اسکریپت درون‌خطیِ پیش از paint برای جلوگیری از «فلش سفید» دارک‌مود (`:44-58`)، لینک «پرش به محتوای اصلی» (`:59`)، و نصب مؤلفه‌های سراسری `PrintThemeGuard`، `MobileTableEnhancer`، `PwaRegister`، `PwaInstallPrompt`، `VersionGuard`، `RumCollector` و providersِ `Toast`/`Confirm` (`:60-73`). **(استنتاج)** توضیح :۱۵ در `description` هنوز «سه داشبورد ایزوله» می‌گوید، در حالی که شش layout نقش‌محور + پرتال داوطلب وجود دارد — نشانهٔ دیگری از کهنگیِ متن در برابر تکامل کد.

**(واقعیت)** `src/proxy.ts` (جانشین `middleware` در Next.js 16) لبهٔ درخواست است: تنها «شکل» کوکی `token` را با `/^[0-9a-f]{64}$/` بررسی می‌کند (`:45-70`) و اعتبار/نقش/پرچم تغییر رمز را عمداً به سرور وا می‌گذارد (`:12-29`)؛ دارایی‌های ایستا تنها استثنای fail-open (`:37`, `:49`)، `NEVER_BLOCK = ['/change-password','/login','/logout']` (`:43`, `:52-54`) و `matcher` هفت مسیر نقش‌محور را پوشش می‌دهد (`:72`). ارجاع صریح به `https://nextjs.org/docs/messages/middleware-to-proxy` در `:32` آورده شده است.

**(واقعیت)** شش layout کارتابلی عبارت‌اند از `admin/layout.tsx` (۳۱۳ خط، `:29`)، `professor/layout.tsx` (۲۲۱ خط، `:27`)، `student/layout.tsx` (۲۹۴ خط، `:28`)، `group-manager/layout.tsx` (۱۴۳ خط، `:23`)، `proctor/layout.tsx` (۱۳۰ خط، `:18`) و `alumni/layout.tsx` (۹۶ خط، `:16`). همگی `requireRole([...])` را فراخوانی می‌کنند؛ `/student` پس از صدور مدرک به `/alumni` هدایت می‌شود (`student/layout.tsx:30-31`) و `/alumni` در نبود رکورد alumni به `/student` برمی‌گردد (`alumni/layout.tsx:20-21`). سربرگ‌ها به‌طور فزاینده‌ای از واکشی موازی `Promise.all` استفاده می‌کنند (`group-manager/layout.tsx:29-38`) و قفل بیکاری سرور-محور، سوییچر ترم/دانشگاه، `PanelSwitcher`، `SessionLock` و `RoleTour` را دربرمی‌گیرند. ناوبری نقش‌محور در `src/lib/portal-nav.ts` (۳۲۰ خط) با مجموعه‌های `STUDENT_GROUPS`، `PROFESSOR_GROUPS`، `GM_GROUPS`، `PROCTOR_GROUPS`، `ALUMNI_GROUPS` و `PORTAL_THEME` متمرکز شده است؛ `homeFor()` در `src/lib/home-route.ts:17-42` اولویت کارتابل پس از ورود را تعیین می‌کند (کارشناس/مدیریت ← استاد/مدیرگروه/مراقب ← دانشجو).

### ب-۲) RSC/Client split و الگوی داده

**(واقعیت)** شمارش دیسک: ۱۲۱ فایل `*Client.tsx`، ۳۰۰ فایل حاوی `'use client'` در `src/app` و `src/components`، ۱۰۵ فایل `actions.ts`، و ۲۱۹ فایل `page.tsx` دارای `force-dynamic` (مجموعاً ۳۲۰ فایل در `src/app` با `force-dynamic`). بنابراین غالب صفحات Server Component پویا هستند و جزایر تعاملی به `*Client.tsx` تفکیک شده‌اند؛ فرم‌ها و عملیات نوشتنی عمدتاً از Server Actions (`actions.ts`) و خواندن‌های زنده از Drizzle درون RSC استفاده می‌کنند، در حالی که API routes (بخش الف-۵) بیشتر برای ماهیت‌های خارجی، Cron، آزمون آنلاین و پزشکیِ نشست به کار می‌روند. **(استنتاج)** نسبت ۲۱۹/۲۳۰ `force-dynamic` یعنی تقریباً هیچ صفحه‌ای از rich caching استاتیک Next بهره نمی‌برد؛ این انتخاب با ماهیت نمره/مالیِ لحظه‌ای سازگار است ولی بار سرور را بالا نگه می‌دارد و دلیل اصلی نیاز به cluster است (الف-۱). تنظیم `staleTimes.dynamic = 0` (`next.config.mjs:66`) این رفتار را تکمیل می‌کند.

### ب-۳) طراحی سیستم و توکن‌ها

**(واقعیت)** `src/app/globals.css` (۲٬۳۳۱ خط) منبع توکن‌هاست: `@font-face`های محلی Vazirmatn با وزن‌های ۴۰۰/۵۰۰/۷۰۰/۹۰۰ (`:1-50`)؛ `:root` شامل `--bg-primary` تا `--t-900..--t-100`، `--b-100..--b-400`، `--header-bg`، `--accent-*`، `--app-header-h: 6.5rem` / `--app-header-h-lg: 4.25rem` و `--portal-shell-max: 1600px` (`:90-127`)؛ `.dark` نگاشت کامل به پله‌های مقابل با اصلاح صریح کنتراست `--t-400` و `--b-200` (`:128-177`) و سپس ده‌ها بازنویسی `!important` برای کلاس‌های Tailwind در دارک‌مود (`:178-217`). بلوک `.cartable-header` (`:2269-2331`) سربرگ فرعی کارتِ روشن را با قواعد `:is(...)` گسترده و کف ارتفاع ۴۴px برای دکمه/ورودی تعریف می‌کند. `src/styles/mobile-tables.css` (۳۳۸ خط) با `@media screen and (max-width: 768px)` جدول `rt` را به «کارت به ازای هر سطر» بدل می‌کند و `:10-18` دلیل قید `screen` را «جلوگیری از کارت‌شدن جدول در چاپ A4 (~۷۴۱px)» بیان می‌کند. `tailwind.config.ts:4-50` `darkMode: 'class'`، `hoverOnlyWhenSupported`، سایه‌های معنایی `e1/e2/e3` و شعاع‌های `control/card/panel` را اضافه می‌کند.

**(استنتاج)** تکیهٔ گسترده بر `!important` در `.dark` و `.cartable-header` (بیش از ۴۰ قاعده در `globals.css:178-217,2285-2330`) نشانهٔ «نرم‌افزاری کردن عیوب کلاس‌های پراکنده» است و خود منبع یافته‌های قطعی مرورگر شده است (بخش ب-۶).

### ب-۴) مؤلفه‌های مشترک (۶۷ فایل `.tsx` / ۷۲ فایل در `src/components`)

**(واقعیت)** گروه‌بندی بر مبنای فهرست کامل دیسک:
- **سربرگ و پوسته:** `PanelHero.tsx:1-9` (سربرگ ویترینی یکسان صفحهٔ اول چهار کارتابل)، `SubHeader.tsx:1-9` («قاعدهٔ سربرگ فرعی» با مبنای کارتابل استاد)، `HeaderActions.tsx:1-6`، `HeaderHeightSync.tsx`، `SubHeader`/`PanelHero`، `portal/PortalNav.tsx:1-7` (تنها جزیرهٔ کلاینتِ سایدبار پنج کارتابل) و `portal/MobilePortalNav.tsx:1-9` (شیت موبایل با `useFocusTrap`)؛
- **جدول و کارت:** `DataTable.tsx:1-9` (دو حالت کلاینتی `useClientTable` و سروری `ServerTh` + `FilterBox`)، `MobileCardList.tsx:1-9`، `MobileTableEnhancer.tsx:1-9` (تزریق `data-label` از `thead`)، `SectionTabs.tsx`، `PageSkeleton.tsx`؛
- **بازخورد و دسترس‌پذیری:** `ui/Modal.tsx:1-7` (با `useFocusTrap`)، `ui/Toast.tsx:1-9` (جانشین ۴۳ `alert()`)، `ui/Confirm.tsx:1-9` (جانشین ۶۳ `confirm()`)، `ui/Icon.tsx:1-9` (جانشین ۷۳ آیکون اموجی)، `ui/useFocusTrap.ts`، `ui/ErrorNotice.tsx`، `ui/SubmitButton.tsx`؛
- **چاپ و اسناد:** `PrintThemeGuard.tsx:1-9` (پل چاپ↔دارک‌مود)، `PrintButton.tsx`، `PrintTranscriptButton.tsx`، `PrintIssuerFooter.tsx`، `ui/ReportPrint.tsx`، `ExportWordButton.tsx`؛
- **تقویم جلالی و فیلتر ترم:** `JalaliDateTimeField.tsx`، `JalaliDateTimeInput.tsx`، `TermSwitcher.tsx`، `TermFilterChip.tsx`، `TermAutoScroll.tsx`؛
- **PWA، RUM و گاردها:** `PwaRegister.tsx:1-9`، `PwaOfflineSync.tsx:1-9`، `PwaInstallPrompt.tsx:1-9`، `VersionGuard.tsx:1-9`، `RumCollector.tsx:1-9`؛
- **سایر:** `SessionLock.tsx`، `AccountSwitcher.tsx`، `PanelSwitcher.tsx`، `notifications/NotificationBell.tsx`، `polls/`، `tour/`، `help/`.

### ب-۵) موبایل و PWA

**(واقعیت)** `public/sw.js:1-45` سیاست محافظه‌کارانه را ثبت کرده: ناوبری HTML network-first بدون کش صفحات محافظت‌شده؛ `/_next/static`، `/fonts` و `/icons` cache-first؛ `/api/` و `/_next/data/` هرگز کش نمی‌شوند؛ `offline.html` نصب می‌شود و اسنپ‌شات فقط‌خواندنی را از `localStorage` می‌خواند. `PwaRegister.tsx:1-9` ثبت Service Worker را پس از load می‌گذارد، `PwaInstallPrompt.tsx:1-9` تنها با کلیک کاربر دیالوگ نصب را باز می‌کند، و `PwaOfflineSync.tsx` اسنپ‌شات آفلاین (`src/lib/offline-snapshot.ts`) را همگام‌سازی می‌کند. الگوی ناوبری موبایل در `src/app/student/StudentNav.tsx:78-82` و `:153` و `:208-215`: «نوار پایین ۵ مقصد ثابت + شیت «بیشتر» با گروه‌بندی سایدبار»، با `pb-[env(safe-area-inset-bottom,0px)]` و `role="dialog" aria-modal="true"`. **گارد mojibake** در `tests/ui-ux-guards.test.ts:645-668` (`\uFFFD` و `/؟{3,}/` بر روی `src/` و `drizzle/`) و `tests/scheduling-room-grants-scope.test.ts:284-289` قرار دارد و سابقهٔ «چند کامیت با تبدیل lossy فارسی به `؟`» را مستند می‌کند.

### ب-۶) شواهد مرورگر موجود (معرفی به فاز ۲/۳، بدون تکرار جزئیات)

**(واقعیت)** `docs/.ux-audit-round3/metrics-summary.md` حاصل ۱۴۰ رکورد مرورگر واقعی است (توزیع: `desktop-light=46`، `mobile-light=46`، `desktop-dark=24`، `mobile-dark=24`)؛ `hOverflow=True` در **هیچ** حالت دیده نشده و `darkClass=False` در حالت دارک صفر است، ولی `tinyText>0` در ۲۰ صفحهٔ دسکتاپِ روشن و ۳ صفحهٔ موبایلِ روشن ثبت شده است. `docs/.ux-audit-round3/EVIDENCE-NOTES.md` sections ۵ و ۶ یافته‌های قطعی تکمیلی سردبیر را فهرست می‌کند: شکست specificityِ `mobile-tables.css` بر سرستون چسبان `.dt-head` (`top: 0px` به‌جای `var(--app-header-h)`)، مسطّح شدن دکمه‌های فعال داخل `.cartable-header`، متن سفید نامرئی (کنتراست ۱٫۰۰:۱) برخی `div`ها،(names=`/admin/finance/desk` با ۱٫۰۵:۱ و `/admin/permissions` با ۱٫۶۵:۱)، کنتراست `--t-400` برابر ۲٫۵۶:۱، زنگ اعلان تکراری در `/student/online-exams`، لینک بازگشت حلقه‌بسته در `/group-manager/courses` و چک‌باکس ۱۳×۱۳ پیکسل در مانیتور آزمون. **(استنتاج)** این نشان می‌دهد مشکل اصلی فرانت‌اند نه «ساختار» بلکه «لایهٔ نرم‌سازی CSS و انحرافات موضعی» است؛ فاز ۲/۳ باید این یافته‌ها را با `مسیر:خط` دقیق در فصل ۲ و ۳ گزارش فرانت‌اند بسط دهد و از تکرار جزئیات در گزارش بک‌اند پرهیز کند.

---

## ج) اسناد موجود و شکاف آن‌ها

| سند | پوشش | شکاف / کهنگی (استنتاج) |
|---|---|---|
| `docs/ARCHITECTURE.md` (۵۱ خط، تاریخ ۱۴۰۵/۰۷/۲۱ = ۱۳ اکتبر ۲۰۲۶) | نقشهٔ ۴جلدی، جدول استک، نمودار چرخهٔ درخواست، ۴۳ اسکرین‌شات راهنما | «سه داشبورد» و «۱۲ صفحه دانشجو / ۹ صفحه استاد / ۲۸ ناحیه ادمین» در برابر ۲۳۰ `page.tsx` امروزی؛ قبل از `proxy.ts`، ۱۹۳ مهاجرت و cluster نوشته شده |
| `docs/architecture/01-foundation.md` (۳۰۱ خط) | استک، گروه‌بندی جدول‌ها، احراز، چنددانشگاهی، تنظیمات | عنوان :۲ می‌گوید `schema.ts` «۳۲۵۲ خط، حدود ۲۰۰ جدول»؛ امروز ۵٬۵۱۰ خط / ۲۵۹ جدول + ۲۵ fragment؛ پوشش RLS و مهاجرت نسخه‌دار سطحی |
| `docs/architecture/02-student.md` (۲۵۵ خط) | پوسته، صفحات، کتابخانه‌ها، نمودار جریان، رفتار دمو | فهرست صفحات و شمارش‌ها قدیمی؛ کاستی‌ها در :۲۵۱ «یادداشت بازبینی» خود اعتراف شده |
| `docs/architecture/03-professor.md` (۲۵۰ خط) | پوسته، صفحات، حضور/نمرات، جلسات، حقوق | تحلیل عملکرد/cluster/PWA/دارک‌مود ندارد |
| `docs/architecture/04-admin-engines.md` (۳۱۴ خط) | ۲۸ ناحیه ادمین، ثمین، موتورها، راهنما | پیوست :۳۰۵-۳۱۳ هشت مورد «تأییدنشده» دارد؛ فاقد حسابرسی امنیتی/RLS و مقایسهٔ الگوهای جهانی |
| `afagh-next/ARCHITECTURE.md` (۱۷۷ خط) | معماری مالی: جداول، موتور شهریه، گیت‌ها، پرداخت، RBAC، منو | فقط لایهٔ مالی؛ فاقد بک‌اندِ غیرمالی و کلیهٔ فرانت‌اند |
| `afagh-next/AUDIT-CONSOLIDATED-2026-11-17.md` (۲۳۹ خط) | ممیزی چند‌ایجنه‌ای ۱۴۰۵/۰۸/۲۷: P0ها، کارایی مالی، UI/UX، ثبت‌نام، نمرات،MinIO | نقطه‌زمانی ۱۷ نوامبر ۲۰۲۶؛ تصمیم‌های باز در :۱۸۷-۱۹۶؛ پیش از بسیاری از گاردها و ۱۹۳ مهاجرت اخیر |
| `afagh-next/FRONTEND_SECURITY_REVIEW.md` (۹۶ خط) | CSP، XSS، کلیک‌جکینگ، کوکی، دادهٔ حساس در باندل | پیش از `.cartable-header`، `proxy.ts` و PWA؛ تحلیل معماری رندر و طراحی سیستم ندارد |
| `afagh-next/PLAN-2026-11-17.md` (۱۱۲ خط) | برنامهٔ اصلاح post-audit (امنیت، چاپ، کارایی، …, MinIO) | سندِ برنامه‌ریزی نه تحلیل؛ وضعیت اجرای بندها بازبینی نشده |
| `docs/afagh-desktop-ux-research-report.md` (۳۴۶ خط) و `docs/afagh-mobile-ux-research-report.md` (۴۷۶ خط) | حسابرسی UX دسکتاپ/موبایل (۲۲–۲۳ دسامبر) با ۴ فصل و منابع | **فقط تجربهٔ کاربری**؛ معماری بک‌اند، لایهٔ داده، RLS، تراکنش، استقرار و یکپارچه‌سازی‌ها را پوشش نمی‌دهند |

**(استنتاج)** شکاف ارزش‌افزودهٔ دو گزارش جدید: (۱) هیچ سندِ یکپارچه‌ای معماری بک‌اند و فرانت‌اند را در HEAD `e847a074` با `مسیر:خط` پوشش نمی‌دهد؛ (۲) شکاف میان مستندات ۱۴۰۵/۰۷–۰۸ و کد ۰۹/۲۰۲۶ (۲۸۴ جدول، ۱۹۳ مهاجرت، cluster، `proxy.ts`، PWA، ۱۴۰ رکورد مرورگر)بسیار است؛ (۳) تحلیل علّی، ماتریس ریسک، مقایسه با الگوهای جهانی و نقشهٔ اصلاح P0/P1/P2 در اسناد موجود یا غایب یا پراکنده است.

---

## د) استخر منابع تأییدشده (داخلی — کد و اسناد)

### د-۱) منابع کد/سند کلیدی (۴۷ مسیر `مسیر:خط`)

| # | مسیر:خط | شرح یک‌خطی |
|---|---|---|
| ۱ | `afagh-next/package.json:47-65` | استک دقیق و نسخه‌های پین‌شده |
| ۲ | `afagh-next/package.json:22` | زنجیرهٔ ۱۷۳ فرمان `npm test` |
| ۳ | `afagh-next/next.config.mjs:23,33,41-47` | buildId، external packages، outputFileTracingIncludes |
| ۴ | `afagh-next/next.config.mjs:62-67,81-141` | staleTimes، هدرهای امنیتی و کش استاتیک |
| ۵ | `afagh-next/server-cluster.cjs:6-10,37,51-59` | انگیزه cluster، تعداد ورکرها، بودجهٔ استخرها |
| ۶ | `afagh-next/server-cluster.cjs:79-125` | cpu-prof، گارد crash-loop، خاموشی نرم |
| ۷ | `afagh-next/Dockerfile:25-92` | مرحلهٔ migrator و فرمان شش‌گام استقرار |
| ۸ | `afagh-next/Dockerfile:98-142` | builder، قفل دمو، runner و healthcheck |
| ۹ | `afagh-next/docker-entrypoint.sh:5-13` | اصلاح uploads و اجرای cluster |
| ۱۰ | `Makefile:30-36,82-108` | fail-fast سکرت، پشتیبان/DR، ساخت ادمین |
| ۱۱ | `docker-compose.yml:38-59,120-138` | لنگر مشترک ENV و اسرار اجباری |
| ۱۲ | `docker-compose.yml:151-235` | شبکهٔ `dbnet` و سرویس‌های postgres/redis/minio |
| ۱۳ | `docker-compose.yml:236-344` | migrator، app و scheduler |
| ۱۴ | `afagh-next/docker-compose.yml:4-20` | محدودیت‌های پشتهٔ توسعهٔ محلی |
| ۱۵ | `caddy/Caddyfile:2-28` | reverse_proxy، CSP لبه، X-Frame-Options |
| ۱۶ | `afagh-next/src/db/schema.ts:1-6,10-70` | سربرگ، هستهٔ نقش‌ها و هویت/PII |
| ۱۷ | `afagh-next/src/db/index.ts:15-52,62-89` | fail-fast، دو استخر، رد پچ در production |
| ۱۸ | `afagh-next/src/db/index.ts:95-152` | `appPool` و `withUserRls` fail-closed |
| ۱۹ | `afagh-next/src/db/pg-hardening.sql:35-52,86-131` | نقش `afagh_app`، deny-all، ۱۳۸ ENABLE/۱۶۵ POLICY |
| ۲۰ | `afagh-next/src/db/pg-hardening.sql:305-531` | سیاست نوشتن و گرنت ستونی ضد Mass Assignment |
| ۲۱ | `afagh-next/src/db/patches.sql:1-50` | جداول/ستون‌ها/ایندکس‌های تکمیلی و کش BI |
| ۲۲ | `afagh-next/drizzle.config.ts:3-8` | مسیر ورودی منحصر به `schema.ts` و خروجی `drizzle` |
| ۲۳ | `afagh-next/src/lib/auth.ts:30-40,54-78` | scrypt، sha256، کوکی و سقف ۴ ساعته |
| ۲۴ | `afagh-next/src/lib/auth.ts:116-180` | dual-read/dual-write مهاجرت `__Host-` |
| ۲۵ | `afagh-next/src/lib/auth.ts:203-309` | کش نشست ۱۵ ثانیه‌ای و فیلتر نقش‌های معتبر |
| ۲۶ | `afagh-next/src/lib/auth.ts:328-332,638-758` | قفل build-time دمو و نرخ‌محدودسازی دو لایه |
| ۲۷ | `afagh-next/src/lib/university-scope.ts:11-14` / `term-scope.ts:7-11` | کوکی‌های `afagh_uni` و `afagh_term` |
| ۲۸ | `afagh-next/src/lib/finance-rules/index.ts:1-10` | ترتیب قانونی اقلام مالی |
| ۲۹ | `afagh-next/src/lib/enroll-engine/submit.ts:636` | قفل اتمیک ثبت‌نام |
| ۳۰ | `afagh-next/src/lib/exam-engine.ts:1-20,465,769` | زنجیرهٔ تحویل اوراق و `FOR UPDATE` |
| ۳۱ | `afagh-next/src/lib/accounting/posting.ts:350` / `audit-writer.ts:24` | advisory-lock شمارهٔ سند و زنجیرهٔ حسابرسی |
| ۳۲ | `afagh-next/src/lib/objectStore.ts:136-141` | جداسازی باکت اسناد و پشتیبان |
| ۳۳ | `afagh-next/src/lib/api-integrations.ts:17-30,120,252` | سرویس‌های وظیفه و IranDoc |
| ۳۴ | `afagh-next/src/app/api/cron/bi-refresh/route.ts:30-82` | الگوی Cron fail-closed با `timingSafeEqual` |
| ۳۵ | `afagh-next/src/app/api/exam/attempt/[id]/answer/route.ts:11-52` | الگوی گاردزنجیره‌ای آزمون آنلاین |
| ۳۶ | `afagh-next/src/app/api/health/route.ts:34-105` | سنجش سلامت سه زیرساخت |
| ۳۷ | `afagh-next/src/app/layout.tsx:28-73` | پوستهٔ RTL، پیش‌بارگذاری فونت و providers |
| ۳۸ | `afagh-next/src/proxy.ts:4-33,45-72` | پروکسیِ شکلِ کوکی در Next 16 |
| ۳۹ | `afagh-next/src/app/globals.css:90-127,128-177,2269-2331` | توکن‌های روشن/تاریک و `.cartable-header` |
| ۴۰ | `afagh-next/src/styles/mobile-tables.css:1-18,20-60` | تبدیل جدول به کارت و قید `screen` برای چاپ |
| ۴۱ | `afagh-next/src/components/DataTable.tsx:1-9` / `MobileCardList.tsx:1-9` / `MobileTableEnhancer.tsx:1-9` | سه لایهٔ جدول/کارت |
| ۴۲ | `afagh-next/src/components/ui/Toast.tsx:1-9` / `Confirm.tsx:1-9` / `Icon.tsx:1-9` | لایهٔ بازخورد و جانشین اموجی |
| ۴۳ | `afagh-next/src/components/PwaRegister.tsx:1-9` / `PwaOfflineSync.tsx:1-9` / `VersionGuard.tsx:1-9` | PWA، آفلاین و گارد باندل کهنه |
| ۴۴ | `afagh-next/src/app/student/StudentNav.tsx:78-82,153,208-215` | نوار پایین و شیت بالای موبایل |
| ۴۵ | `afagh-next/public/sw.js:1-45` | سیاست کش Service Worker |
| ۴۶ | `afagh-next/tests/ui-ux-guards.test.ts:645-668` | گارد متن مخدوش (mojibake) و قواعد UI |
| ۴۷ | `docs/.ux-audit-round3/metrics-summary.md` / `EVIDENCE-NOTES.md` sections ۵–۶ | ۱۴۰ رکورد مرورگر و یافته‌های قطعی سردبیر |

### د-۲) منابع بیرونی

دسترسی به وب در این نشست به دلیل قطع اتصال میسر نشد؛ فهرست منابع صرفاً داخلی (کد و اسناد) است و منابع بیرونی در فاز مقایسهٔ فصل ۴ با بررسی جداگانه تأیید می‌شوند.

---

## هـ) وضعیت درخت کار و نکات داوری

**(واقعیت)** HEAD برابر `e847a074` است. `git status --short` تفاوت‌های زیر را نشان می‌دهد:
- **حذف دو فایل اعلان دانشجو:** `D afagh-next/src/app/api/student/notifications/route.ts` و `D afagh-next/src/app/student/online-exams/NotificationsBell.tsx` در **درخت کار**؛ این دو در HEAD موجوداند و حذفشان با یافتهٔ مرورگر «زنگ اعلان تکراری» (`EVIDENCE-NOTES.md` section ۶، بند ۱) همخوانی دارد و احتمالاً اصلاح همان یافته است (**استنتاج**).
- **۳۵ فایل `M` در `src/app`** عمدتاً `*Client.tsx` و `page.tsx` در ناحیه‌های `admin`، `applicant` و `exam-ticket/[token]` (کارِ در جریان ایجنت دیگری)، به‌علاوه `afagh-edu-finance-research-report.md` (`M`)، و فایل‌های نشدهٔ (`??`) `afagh-next/scripts/pglite-dev-server.mjs`، `.workbuddy-ai/`، `docs/.ux-audit-round3/` و `docs/.arch-deep-research/`.

**(استنتاج)** فهرست تبصره‌های داوری برای فاز ۲/۳:
1. **مبنای قطعی HEAD** است؛ استناد به هر فایل `M`/`D` حتماً با قید «درخت کار» همراه شود.
2. **تناقض iframe/CSP** میان `next.config.mjs:75-79` و `caddy/Caddyfile:8,22`.
3. **مهاجرت ناتمام `__Host-`** میان `auth.ts:102-110` (dual-read) و `proxy.ts:57` (فقط `token`).
4. **پیش‌فرض ورکرها** ۶ در نظرات `server-cluster.cjs:21` و `docker-entrypoint.sh:9` در برابر ۸ در `server-cluster.cjs:37`.
5. **اسکیما در برابر drizzle-kit** : ۲۵جدول در fragmentها خارج از `drizzle.config.ts:5` (فقط `schema.ts`).
6. **پورت/دسترسی درونی RLS** : `withUserRls` در ۱۴ فایل به‌کار رفته است، در حالی که ۱۳۸ جدول RLS-active دارند — نسبت پوشش «مسیر خواندن تحت RLS» یکی از پرسش‌های کلیدی فصل امنیت بک‌اند است.
7. **۱۶ تست زنجیرنشده** در `npm test` (الف-۷).
8. **اسناد ۴جلدی معماری و نقشهٔ ریشه** (ج) در برابر وضعیت فعلی ۲۳۰ صفحه و ۲۸۴ جدول، نیازمند بازنویسی تحلیلی است.

---

*پایان چکیدهٔ فاز ۱ — آمادهٔ اتکا برای طراحی چارچوب (فاز ۲) و نگارش عمیق فصول (فاز ۳).*

