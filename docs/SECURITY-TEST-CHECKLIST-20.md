# چک‌لیست اجرایی ۲۰ تست امنیتی — سامانه آفاق (Online Exam / ERP)

**تاریخ:** ۱۴۰۵/۱۰/۰۴ (۲۰۲۶-۱۲-۲۵)
**دامنه:** مخزن `afagh`، اپلیکیشن `afagh-next` (Next.js 16)، لبه `caddy/Caddyfile`، کانتینرها و پایگاه‌داده PostgreSQL و RLS.
**مبنای استاندارد:** OWASP ASVS 5.0.0 (سطوح ۲ و ۳)، OWASP Top 10:2025، OWASP API Security Top 10، OWASP WSTG، NIST SSDF / SP 800-63B، CIS Docker Benchmark.

> **نکتهٔ صداقت:** این سند «از صفر» شروع نمی‌شود. مخزن پیش از این دارای `.github/workflows/security.yml` (Gitleaks + npm audit + typecheck)، `scripts/audit-actions.mjs`، `scripts/rls-test.mjs`، `scripts/concurrency-test.mjs`، `docs/PENTEST-REPORT.md`، `docs/SECURITY-POLICY.md` و `afagh-next/FRONTEND_SECURITY_REVIEW.md` است. چک‌لیست حاضر آن‌ها را در یک نقشهٔ ۲۰-test قابل اجرا سازماندهی می‌کند و **دستهٔ نخست (Batch 1) را واقعاً به CI اضافه می‌کند**.

---

## فهرست دسته‌ها

| دسته |_testها| محل اجرا | وضعیت |
|---|---|---|---|
| **Batch 1 — گاردهای استاتیک CI** | S01–S08 | `.github/workflows/security.yml` (هر push/PR) | ✅ پیاده‌سازی‌شده در همین تغییر |
| **Batch 2 — تست دینامیک API و ورودی** | S09–S17 | محیط تست / CIjob دیتابیس‌دار | 📋 آماده اجرا (دستورها درج شده) |
| **Batch 3 — زیرساخت، بار و اثبات خارجی** | S18–S20 | شبانه / دستی / تیم مستقل | 📋 آماده اجرا |

---

## Batch 1 — گاردهای استاتیک و CI (فعال همین‌جا)

### S01 · عدم نشت راز در کد و باندل کلاینت
- **استاندارد:** ASVS v5.0.0-14.2 / Top 10:2025 A02, A04
- **اجرا:** `gitleaks detect --source . --verbose` (در `security.yml` → `secret-scan`) + `npm run security:guard` (گارد S01)
- **معیار قبول:** صفر کلید خصوصی PEM، صفر توکن سرویس (`AIza`, `ghp_`, `xoxb-`, `AKIA…`) و صفر `NEXT_PUBLIC_*` با نام/مقدار حساس در `src/`.
- **وضعیت:** ✅ فعال (Gitleaks قدیمی + گارد جدید)

### S02 · وابستگی‌های production بدون آسیب‌پذیری high/critical
- **استاندارد:** Top 10:2025 A03 (Software Supply Chain Failures)
- **اجرا:** `cd afagh-next && npm audit --omit=dev --audit-level=high`
- **معیار قبول:** خروجی ۰؛ در صورت قطعی رجیستری، `node scripts/ci-audit.mjs` هشدار می‌دهد نه منفی کاذب.
- **وضعیت:** ✅ فعال (`dependency-audit` و `scripts/ci-audit.mjs`)

### S03 · هیچ Server Action بدون گارد دسترسی
- **استاندارد:** ASVS v5.0.0-8.2 / Top 10:2025 A01
- **اجرا:** `cd afagh-next && node scripts/audit-actions.mjs` (همچنین داخل `security:guard`)
- **معیار قبول:** همهٔ اکشن‌های `'use server'` به یکی از گاردها (`requireRole`, `getSessionUser`, `requireStudentScope`, …) متصل باشند؛ فقط فایل‌های لیست سفید PUBLIC_FILES مستثنا هستند.
- **وضعیت:** ✅ فعال در `ci.yml` + گارد جدید

### S04 · عدم اجرای پویای ناامن در کد اپلیکیشن
- **استاندارد:** ASVS v5.0.0-5.3 / Top 10:2025 A05
- **اجرا:** `cd afagh-next && npm run security:guard` (گارد S04)
- **معیار قبول:** صفر `eval(`، `new Function(`، `execSync(` و `child_process.exec(` در `src/app` و `src/lib`؛ تنها `redis.eval(SEAT_LUA, …)` مجاز است (Lua ثابت سمت سرور).
- **وضعیت:** ✅ فعال تازه

### S05 · پارامتری‌سازی کوئری در حوزه آزمون آنلاین
- **استاندارد:** ASVS v5.0.0-5.2 / Top 10:2025 A05
- **اجرا:** `cd afagh-next && npm run security:guard` (گارد S05)
- **معیار قبول:** در `src/app/api/exam/**`، `src/app/admin/online-exams/**`، `src/app/student/online-exams/**` و `src/lib/online-exam-*.ts` هیچ `sql.raw` و هیچ الحاق رشتهٔ SQL (`"SELECT …" + var`) وجود نداشته باشد؛ همهٔ کوئری‌ها از Drizzle پارامتری استفاده کنند.
- **وضعیت:** ✅ فعال تازه

### S06 · محرمانگی بانک سؤالات اساتید از ادمین
- **استاندارد:** ASVS v5.0.0-8.3 / Top 10:2025 A01 (Requirement ویژهٔ آفاق)
- **اجرا:** `cd afagh-next && npm run security:guard` (گارد S06) + `npx tsx tests/online-exam-p0-regression.test.ts`
- **معیار قبول:**
  1. `/admin/question-bank/page.tsx` برای کاربران ممتاز `isPrivileged` → `redirect` و فیلتر `ownerStaffId` دارد؛
  2. `question-bank/actions.ts` از `requireProfessorStaff()` و مالکیت رکورد استفاده می‌کند؛
  3. `api/admin/question-bank/import/route.ts` فقط استاد را می‌پذیرد و `ownerStaffId = staff.id` می‌گذارد؛
  4. `admin/online-exams/[id]/page.tsx` تنها وقتی `!contentLocked && staff`، `bank` را ارسال می‌کند.
- **وضعیت:** ✅ فعال تازه (زیرساخت قبلاً در کد پیاده شده بود)

### S07 · یکپارچگی چرخهٔ تلاش آزمون
- **استاندارد:** ASVS v5.0.0-8.2, 11.2 / Top 10:2025 A01, A08
- **اجرا:** `cd afagh-next && npm run security:guard` (گارد S07) + `npx tsx tests/online-exam-p0-regression.test.ts`
- **معیار قبول:** `saveAnswer` دارای `for update` و شرط `IN_PROGRESS`؛ وجود `finalizeExpiredAttempts`، `finalizeExamOpenAttempts`؛ Cron فقط با `ONLINE_EXAM_FINALIZE_CRON_SECRET`؛ `deploy/scheduler.sh` فراخوان `/api/cron/online-exam-finalize`.
- **وضعیت:** ✅ فعال تازه

### S08 · هدرهای امنیتی لبه و جلوگیری از کش پاسخ آزمون
- **استاندارد:** ASVS v5.0.0-14.4 / Top 10:2025 A02
- **اجرا:** `cd afagh-next && npx tsx tests/arch-edge-headers.test.ts && npm run security:guard` (گارد S08)
- **معیار قبول:** `X-Frame-Options: SAMEORIGIN`، CSP شامل `frame-ancestors 'self'; object-src 'none'; base-uri 'self'` در هر دو `next.config.mjs` و `caddy/Caddyfile`؛ `Cache-Control: no-store` و `X-Robots-Tag: noindex` برای `/api/exam/attempt/:path*`, `/api/exam/file`, `/api/exam/start`, `/student/online-exams/:path*`.
- **وضعیت:** ✅ فعال تازه (no-store مسیرهای آزمون در همین تغییر اضافه شد)

---

## Batch 2 — تست دینامیک API و ورودی

> پیش‌نیاز: نمونهٔ اجرایی با دو حساب دانشجو، دو استاد از دو دانشگاه و یک ادمین. متغیرها: `BASE`, `COOKIE_PROF_A`, `COOKIE_PROF_B`, `COOKIE_STU_A`, `COOKIE_STU_B`, `COOKIE_ADMIN`, `QID_B`, `ATTEMPT_B`.

### S09 · IDOR افقی بانک سؤالات (استاد A → سؤال استاد B)
- **استاندارد:** ASVS v5.0.0-8.3 / A01 / API1:BOLA
- **اجرا:**
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' -b "$COOKIE_PROF_A" \
    -X POST "$BASE/admin/question-bank" \
    --data-urlencode "id=$QID_B" --data-urlencode "stem=تغییر نفوذی"
  ```
- **معیار قبول:** وضعیت `403`/`404` و رکورد استاد B تغییر نکند؛ همان درخواست با `COOKIE_PROF_B` موفق (۲۰۰/۳۰۲) باشد.

### S10 · IDOR افقی تلاش و برگهٔ بازبینی دانشجو
- **استاندارد:** ASVS v5.0.0-8.3 / API1:BOLA
- **اجرا:**
  ```bash
  curl -s -w '\n%{http_code}\n' -b "$COOKIE_STU_A" "$BASE/api/exam/attempt/$ATTEMPT_B"
  curl -s -w '\n%{http_code}\n' -b "$COOKIE_STU_A" "$BASE/api/exam/attempt/$ATTEMPT_B/review"
  curl -s -w '\n%{http_code}\n' -b "$COOKIE_STU_A" \
    -H 'Content-Type: application/json' -H "Origin: $BASE" \
    -X PATCH "$BASE/api/exam/attempt/$ATTEMPT_B/answer" -d '{}'
  ```
- **معیار قبول:** هر سه، `403`/`404` و بدون متن سؤال؛ `COOKIE_STU_B` به تلاش خودش دسترسی داشته باشد.

### S11 · جداسازی بین‌مؤسسه‌ای (Cross-Tenant) و RLS
- **استاندارد:** ASVS v5.0.0-8.3 / A01 / API1
- **اجرا:** `cd afagh-next && node scripts/rls-test.mjs` و `node scripts/concurrency-test.mjs` (در `ci.yml` → `rls-integration`)
- **معیار قبول:** کاربر مؤسسه A حتی با تغییر `universityId` در کوکی/پارامتر، رکورد مؤسسه B را نبیند و نتواند بنویسد؛لایهٔ RLS fail-closed بماند.

### S12 · عدم امکان تغییر پاسخ پس از تحویل (Race / Post-submit)
- **استاندارد:** ASVS v5.0.0-8.2, 11.2 / A08
- **اجرا:** ارسال همزمان `PATCH /answer` و `POST /submit` با `xargs -P 8`، سپس خواندن مجدد پاسخ از DB.
- **معیار قبول:** پس از `submit` وضعیت `IN_PROGRESS` وجود نداشته باشد و هیچ `answerJson` تغییر نکند (`att_lock … FOR UPDATE`).

### S13 · تحویل دیرهنگام و تکمیل خودکار منقضی‌شدهها
- **استاندارد:** A08, A10
- **اجرا:**
  ```bash
  curl -s -b "$COOKIE_STU_A" -H "Origin: $BASE" -X POST "$BASE/api/exam/attempt/$ATTEMPT_A/submit"
  curl -s -X POST "$BASE/api/cron/online-exam-finalize" \
    -H "Authorization: Bearer $ONLINE_EXAM_FINALIZE_CRON_SECRET"
  ```
- **معیار قبول:** تلاش پس از `expiresAt + graceSeconds` با وضعیت `TIMEOUT` بسته شود؛ فراخوان cron بدون راز → `401`.

### S14 · CSRF و احراز هویت در تمام Route Handlerهای آزمون
- **استاندارد:** ASVS v5.0.0-4.2, 8.2 / A01
- **اجرا:** `cd afagh-next && npm run security:guard` (گارد S14) + تست دینامیک:
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' -b "$COOKIE_STU_A" \
    -H 'Origin: https://evil.example' -X POST "$BASE/api/exam/attempt/$ATTEMPT_A/submit"
  ```
- **معیار قبول:** تمام متدهای تغییردهنده در `src/app/api/exam/**` دارای `getSessionUser` و `assertCsrf` باشند و درخواست با Origin بیگانه → `403`.

### S15 · محدودیت نرخ (Rate Limiting) بر ورود و استعلام عمومی
- **استاندارد:** ASVS v5.0.0-2.2 / A07, A10
- **اجرا:**
  ```bash
  for i in $(seq 1 26); do
    curl -s -o /dev/null -w '%{http_code} ' -X POST "$BASE/api/verify/national-id" \
      -H 'Content-Type: application/json' -d '{"token":"probe","value":"0000000000"}'
  done
  ```
- **معیار قبول:** پس از ۲۰ تلاش در ۱۰ دقیقه به‌ازای IP (و ۸ تلاش به‌ازای سند)، پاسخ `429`؛ ورود دارای سقف IP (۱۰۰) و حساب (۵) در `src/lib/auth.ts`، OTP و بازیابی رمز در `src/lib/login-otp.ts` و `password-reset.ts`.
- **اجرای خودکار:** `npm run security:probe` به‌صورت پیش‌فرض S15 را اجرا می‌کند.

### S16 · تزریق در واردات اکسل و Moodle XML و XSS ذخیره‌شده
- **استاندارد:** ASVS v5.0.0-5.2, 5.3, 12.2 / A05, A06
- **اجرا:** آپلود فایل آزمون با متن سؤال `<img src=x onerror=alert(1)>`، سلول اکسل `=HYPERLINK("http://evil","click")` و Moodle XML دارای `<!ENTITY xxe SYSTEM "file:///etc/passwd">` و >۸ گزینه.
- **معیار قبول:** ورودی رد شود یا به‌صورت متن ساده نمایش data (escape) شود؛ XXE مسدود، >۸ گزینه با خطای صریح فارسی رد، و فرمول اکسل در خروجی اجرا نشود.

### S17 · امنیت آپلود فایل آزمون و عکس وب‌کم
- **استاندارد:** ASVS v5.0.0-12.3, 12.4 / A04, A08
- **اجرا:**
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' -b "$COOKIE_STU_A" -H "Origin: $BASE" \
    -F "file=@payload.php;type=image/png" "$BASE/api/exam/attempt/$ATTEMPT_A/upload"
  curl -s -o /dev/null -w '%{http_code}\n' -b "$COOKIE_STU_A" \
    "$BASE/api/exam/file?key=../../etc/passwd"
  ```
- **معیار قبول:** MIME/spoofing و پسوند ناامن رد، کلید خارج از الگوی `KEY_RE` رد، حجم >8MB رد و دسترسی فقط به صاحب تلاش/مراقب مجاز.

---

### اجرای خودکار Batch 2 با پروب دینامیک

`scripts/security-api-probe.mjs` تمام تستهای S09–S17 را در برابر یک نمونهٔ تست/استیجینگ اجرا می‌کند:

```bash
cd afagh-next
BASE=http://127.0.0.1:8080 \
COOKIE_STU_A='...' COOKIE_STU_B='...' COOKIE_PROF_A='...' COOKIE_ADMIN='...' \
ATTEMPT_A=101 ATTEMPT_B=102 SECRET_STEM_B='متن محرمانه سؤال استاد B' \
PROBE_REPORT=security-probe.json \
npm run security:probe
```

- **پیش‌فرض فقط خواندنی است**؛ تستهای تحویل، نوشتن پاسخ، Cron و آپلود مخرب فقط با `PROBE_WRITE=1` و (برای Cron) `PROBE_ALLOW_CRON=1` اجرا می‌شوند.
- متغیرهای نبوده به‌جای خطای کاذب `SKIP` می‌شوند.
نگهبان کدی S09–S17 در `tests/security-batch2-guards.test.ts` در هر PR اجرا می‌شود تا این دفاعها بازگشت نکنند.

## Batch 3 — زیرساخت، بار و اثبات

### S18 · اسکن کانتینر و سختسازی اجرا
- **استاندارد:** CIS Docker Benchmark / A02
- **اجرا:**
  ```bash
  trivy image --severity HIGH,CRITICAL afagh-app:final
  docker inspect afagh_app --format '{{.Config.User}} | {{.HostConfig.CapDrop}}'
  ```
- **معیار قبول:** صفر HIGH/CRITICAL پکج قابل بهره‌برداری؛ فرآیند non-root، `cap_drop: ALL`، بدون پورت اداری باز، scheduler با uid ثابت `10001:10001` و رازهای `0600`.

### S19 · DAST با OWASP ZAP Baseline
- **استاندارد:** OWASP WSTG / A01–A10
- **اجرا:**
  ```bash
  docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py \
    -t "$BASE" -r /zap/wrk/zap-report.html
  ```
- **معیار قبول:** بررسیPassive بر `/login`، `/api/health`، `/api/version` و صفحات عمومی بدون هشدار High؛ هر هشدار High مستند و رفع شود. (روی محیط تست، نه تولید.)

### S20 · بار همزمان آزمون و مقاومت در برابر قطع وابستگی‌ها
- **استاندارد:** ASVS v5.0.0-11.1 / A10
- **اجرا:** `cd afagh-next && node scripts/concurrency-test.mjs` + `npm run load:http` + سناریوی k6/Locust با ۵۰۰–۲۰۰۰ نشست همزمان در `/api/exam/attempt/[id]/answer` و `/heartbeat`، با قطع عمدی Redis و Cron.
- **معیار قبول:** صفر پاسخ ۵xx، صفر دوبرابرنویسی نمره/پاسخ، بازیابی cron پس از قطعی، و پایداری اتصال DB در محدوده pool.

---

## نحوهٔ اجرای سریع Batch 1 به‌صورت محلی

```bash
cd afagh-next
npm run security:guard                 # S01, S03, S04, S05, S06, S07, S08, S14
npx tsx tests/arch-edge-headers.test.ts
npx tsx tests/online-exam-p0-regression.test.ts
npm run typecheck
npm test
```

## ارتباط با CI

`.github/workflows/security.yml` اکنون «گارد استاتیک آزمون و امنیت» را به‌صورت **مسدودکننده** اجرا می‌کند و دو جاب SAST/اسکن کانتینر (Semgrep، Trivy filesystem) را به‌صورت **گزارش‌دهنده (warn-only)** برای نخستین مشاهدهٔ یافتهها بدون قفل ناگهانی انتشار اضافه کرده است. جزئیات triage در `docs/CI-SECURITY.md` است.

## منابع

- [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0)
- [OWASP Top 10:2025](https://github.com/OWASP/Top10/tree/master/2025)
- `docs/PENTEST-REPORT.md` · `docs/CI-SECURITY.md` · `docs/SECURITY-POLICY.md` · `afagh-next/FRONTEND_SECURITY_REVIEW.md`
