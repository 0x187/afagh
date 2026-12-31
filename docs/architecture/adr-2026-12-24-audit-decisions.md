# ADR-2026-12-24 — تعیین تکلیف تصمیم‌های باز ممیزی و آیتم‌های S9–S14

- **تاریخ:** ۲۰۲۶-۱۲-۲۴
- **نسخه:** 1.0 (گردهٔ اصلاحی `fix-afagh-architecture-v2`, بند B-P2-3)
- **وضعیت:** `accepted` (این ADR تصمیم‌ها را ثبت می‌کند؛ وضعیت پیاده‌سازی هر آیتم جداگانه و صادقانه در جدول‌های زیر آمده است)
- **منبع:** `afagh-next/AUDIT-CONSOLIDATED-2026-11-17.md` بند ۱۱ (۵ تصمیم باز، :187–193) و بند ۱ (S9–S14، :39–44)
- **روش تأیید:** خواندن مستقیم کد روی درخت کاری همان روز (`path:line`)، بدون اتصال به پروداکشن و بدون اجرای مهاجرت.

> **قاعدهٔ صداقت:** هیچ آیتمی که اصلاح نشده «resolved» نامیده نمی‌شود. برچسب‌ها دقیقاً یکی از
> `resolved-in-code` (در کد اجرا می‌شود) · `deferred-with-mitigation` (به تعویق افتاده با کاهشریسک مشخص) ·
> `accepted` (تصمیم اتخاذشده، نیازمند اقدام اپراتور یا فاز بعد)اند.

---

## ۱) پنج تصمیم باز بند ۱۱ ممیزی

| # | تصمیم ممیزی | وضعیت کد امروز (`path:line`) | تصمیم / resolution در این دور | اقدام باقی‌ماندهٔ اپراتور | وضعیت |
|---|---|---|---|---|---|
| D1 | **تفکیک ایزنتنسی سخت‌گیرانه:** حذف `OR universityId IS NULL` از همهٔ کوئری‌ها | شاخهٔ حساسِ(student-owned) `studentWhere` بسته است (`S6` بسته، `AUDIT:38`)؛ ولی جدول‌های مرجع/کاتالوگ هنوز `isNull(universityId)` دارند: `afagh-next/src/app/admin/codes/actions.ts:70,88,107,131,157,175`، `afagh-next/src/app/admin/departments/actions.ts:61,131,154`، `afagh-next/src/app/admin/curriculum/actions/shared.ts:227` | **حذف کامل پذیرفته نمی‌شود.** ردیف‌های `universityId IS NULL` در جدول‌های مرجع (دانشکده/رشته/درس/ترم) به‌عنوان «دادهٔ سراسری» طراحی شده‌اند و حذف شاخهٔ NULL، استقرارهای تک‌دانشگاهی را ناقص می‌کند. مرز دانشگاه روی جدول‌های حاوی دادهٔ دانشجویی/مالی الزامی و با `universityEq` اعمال می‌شود (`afagh-next/src/lib/university-scope.ts`). | پیش از سخت‌گیر کردن، شمارش واقعی `NULL` در جدول‌های مرجع روی پروداکشن و مهاجرت تخصیص آنها به دانشگاه؛ تا آن زمان RLS (`afagh-next/src/db/pg-hardening.sql`) و `withUserRls` مرز نهایی‌اند. | `deferred-with-mitigation` |
| D2 | **سقف خلاصهٔ کارتابل ۲۰۰۰ نفر:** حذف سقف یا نمایش برچسب «ناقص» | سقف ۲۰۰۰ هنوز در `afagh-next/src/lib/finance-engine/list-students.ts:541` (`Math.min(..., 2000)`) است؛ ولی نقصِ «`onlyDebtors` پس از LIMIT» برطرف شده: فیلتر بدهکاران درون CTE پیش از محدودیت اعمال می‌شود (`afagh-next/src/lib/finance-engine/list-students.ts:330`). | **حفظ سقف ۲۰۰۰ + صفحه‌بندی (`limit`/`offset`) پذیرفته شد.** تجمیع ۲۰۰۰ دانشجو ~۳۶۹ms است (`AUDIT:20`)؛ حذف سقف روی ۴۰٬۰۰۰ دانشجو، بودجهٔ CPU/حافظهٔ هر درخواست را می‌شکند. جمع خلاصه (`summary`) از کل مجموعهٔ فیلترشده محاسبه می‌شود، بنابراین ارقامِ کل درست‌اند و فقط فهرست ردیف‌ها محدود است. | نمایش صریح تعداد کل/صفحه در UI کارتابل مالی و استفاده از `offset` برای مرور کامل؛ در صورت نیاز به خروجی کامل، مسیر `reports/page-based` را به‌کار ببرید. | `deferred-with-mitigation` |
| D3 | **نمرات جزئی:** افزودن جدول `grade_components` (migration) | به‌جای جدول جدا، migration `0143_grade_components` ستون‌های جزئی را مستقیماً به `enrollments` افزود (`afagh-next/drizzle/0143_grade_components.sql:1-30`, ثبت در `_journal.json:1045`) و خواندن/نوشتن در `afagh-next/src/app/professor/grades/actions.ts:99-121,322-323,548-549,577,851-869` فعال است. | **جایگزینِ اختصاصی پذیرفته شد: ستون‌های جزئی روی `enrollments`** (نه جدول `grade_components`). دلیل: ۱:۱ با `enrollments` است، JOIN و مهاجرتِ اضافه ندارد و `gradeValue` تنها مرجع «نمرهٔ نهایی» باقی می‌ماند. | اجرای مهاجرت ۰۱۴۳ در استقرارهایی که هنوز اعمال نشده (migrator در استقرار بعدی به‌خودکار اجرا می‌کند) و تأیید پر شدن ستون‌ها توسط استادان. | `resolved-in-code` |
| D4 | **چاپ:** حذف «چاپ ناقص» یا حفظ با برچسب | برچسب صریحِ «ناقص» پیاده شده: `afagh-next/src/app/admin/reports/actions.ts:305` (`⚠ ناقص: سقف ... ردیف`) و `afagh-next/src/app/admin/reports/report-helpers.ts:108`. | **حفظ محدودیت + برچسب «ناقص» پذیرفته شد.** علت: واکشی کامل یک گزارش چندترمی می‌تواند ده‌ها هزار ردیف را در حافظه بکشد و bootstrap/چاپ را با OOM مواجه کند؛ برچسب، کاربر را از تفسیر غلط «کامل» بازمی‌دارد. | آموزش کاربران برای تکمیل خروجی با تقسیم بازه/فیلتر ترم؛ مانیتورینگ فراوانی برچسب «ناقص» برای تنظیم مجدد سقف. | `resolved-in-code` |
| D5 | **MinIO:** مهاجرت به service account + bucket جدا برای بکاپ | پشتیبانی کد آماده است: ترجیح `MINIO_ACCESS_KEY/MINIO_SECRET_KEY` بر کلید روت، هشدار فارسی هنگام استفاده از روت (`afagh-next/src/lib/objectStore.ts:14-17,65,79-80,129`) و باکت جدا `BACKUP_BUCKET` (`afagh-next/src/lib/objectStore.ts:139,200-208`) که `backup-actions.ts:327` به آن می‌نویسد. **پچ compose (۲۰۲۶-۱۲-۲۴):** `docker-compose.yml` اکنون `MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY`/`MINIO_BACKUP_BUCKET` را به لنگر `x-common-env` اضافه کرده و `S3_ACCESS_KEY`/`S3_SECRET_KEY` را با `${MINIO_ACCESS_KEY:-${MINIO_ROOT_USER:-afagh}}` و `${MINIO_SECRET_KEY:-${MINIO_ROOT_PASSWORD:?must be set}}` مقداردهی می‌کند؛ یعنی با تنظیم حساب سرویس، رمز روت دیگر به کانتینر اپ تزریق نمی‌شود و در غیر این صورت fallback روت حفظ می‌شود. | **مهاجرت به service account + باکت جدا پذیرفته شد؛ کد و compose هر دو پشتیبانی می‌کنند.** تنها اقدام باقی‌ماندهٔ اپراتور: ساخت حساب سرویس محدود و تنظیم env. **به‌روزرسانی ۲۰۲۶-۱۲-۲۴ (اپراتور):** کاربر IAM کم‌مجوز `afaghapp1135fbc4` با سیاست `afagh-app-rw` محدود به دو باکت ساخته و در `.env` تنظیم شد؛ باکت `afagh-backup` ساخته و versioning هر دو باکت فعال شد؛ `S3_ACCESS_KEY` نیز همان حساب شد و هشدار `object_store_root_credentials` در لاگ اپ صفر گردید. | ۱) ساخت service account محدود به دو باکت اسناد و پشتیبان در MinIO؛ ۲) تنظیم `MINIO_ACCESS_KEY` و `MINIO_SECRET_KEY` (و اختیاری `MINIO_BACKUP_BUCKET`) در `.env`؛ ر.ک `afagh-next/docs/minio-hardening.md`. | `resolved-in-code` |

---

## ۲) آیتم‌های امنیتی باقی‌مانده S9–S14 (بند ۱، :39–44)

| # | مورد | وضعیت کد امروز (`path:line`) | تصمیم / resolution | اقدام باقی‌مانده | وضعیت |
|---|---|---|---|---|---|
| S9 | grants `?student`/`?major` بدون scope | `afagh-next/src/app/group-manager/grants/page.tsx:36,59-61` (`?major` فقط از `majorsInScope`) و `:92,103-107` (`?student` فقط از همان گروه + `students.universityId`) | محدودهٔ گروه و دانشگاه در همان صفحه اعمال شد؛ پارامترهای دلخواه رد/نادیده گرفته می‌شوند. | تست نفوذ دوره‌ای با `?student=` و `?major=` متعلق به دانشگاه/گروه دیگر. | `resolved-in-code` |
| S10 | inbox معادلسازی کل دانشگاه | `afagh-next/src/app/group-manager/equivalence/page.tsx:35-48` — فیلتر `students.universityId` + `majors.departmentId ∈ deptIds` | inbox به گروه/دانشگاهِ کاربر محدود است. | بدون اقدام فوری. | `resolved-in-code` |
| S11 | action معادلسازی با `requestId`/`step` دلخواه | `afagh-next/src/app/group-manager/equivalence/actions.ts:57-108` — بررسی `COURSE_TRANSFER`، `currentStepId`، `roleCode=DEPARTMENT_HEAD`، `students.universityId` و `ownDepts` | اعتبارسنجی فرایند/گام/دانشگاه/گروه قبل از هر نوشتن انجام می‌شود. | بدون اقدام فوری. | `resolved-in-code` |
| S12 | `DEP_HEAD` بدون `headStaffId` = اختیار کامل | `afagh-next/src/lib/group-manager.ts:46-70` — `isRealUniversityId` + `eq(departments.headStaffId, staffId)` + `eq(departments.universityId, uniId)`، fail-closed | مرز دانشگاه به `headedDepartments` اضافه شد؛ بدون پروندهٔ کارمندیِ معتبر، صفر گروه باز می‌شود. | بدون اقدام فوری. | `resolved-in-code` |
| S13 | `getSchedulingHealth/RoomGrants` بدون `deptScope` | `getRoomGrantsAction` اصلاح شده و `uid` را منتقل می‌کند (`afagh-next/src/app/admin/scheduling/actions.ts:1526-1535`, `listRoomGrants:727+`). **اصلاح ۲۰۲۶-۱۲-۲۴:** `runSchedulingHealthCheck(termId, universityId?)` تمام ۶ کوئری SQL را با `uniOffering`/`uniClassroom` به دانشگاه جاری محدود می‌کند (شناسهٔ نامعتبر ⇒ `1 = 0` fail-closed)، `forecastCourseDemand` نیز پارامتر اختیاری `universityId` گرفته و دانشجویان/ارائه‌های همان دانشگاه را می‌شمارد، و `getSchedulingHealthAction` مقدار `uid = await serverUniId()` را از سرور منتقل می‌کند. گارد: `afagh-next/tests/arch-scheduling-health-scope.test.ts` (17✓). | **بسته شد:** عارضه‌یابی سلامت برنامه اکنون دانشگاه‌محور است و پارامتر دانشگاه از کلاینت پذیرفته نمی‌شود. | بدون اقدام فوری؛ تست نفوذ دوره‌ای با دو دانشگاه توصیه می‌شود. | `resolved-in-code` |
| S14 | MinIO با کاربر root + بکاپ در همان bucket | همان D5: کد از `MINIO_ACCESS_KEY/MINIO_SECRET_KEY` و `BACKUP_BUCKET` پشتیبانی می‌کند (`objectStore.ts:65,129,139`)؛ **پچ compose (۲۰۲۶-۱۲-۲۴):** `docker-compose.yml` هر سه متغیر `MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY`/`MINIO_BACKUP_BUCKET` را منتقل می‌کند و `S3_*` را از حساب سرویس (با fallback روت) مقداردهی می‌کند؛ باکت پشتیبان از باکت اسناد جدا است (`backup-actions.ts:327`). | جداسازی باکت و مسیر انتقال env در کد و compose انجام شد؛ خروج نهایی از کلید روت منوط به ساخت service account توسط اپراتور است. | همان اقدامات D5 (ساخت service account + تنظیم env)؛ **انجام شد در ۲۰۲۶-۱۲-۲۴:** حساب سرویس کم‌مجوز تنظیم و رمز روت از محیط اپ خارج شد. | `resolved-in-code` |

---

## ۳) پیوند با سخت‌سازی‌های همین دورهٔ اصلاحی (B-P1-4 / B-P1-5 / B-P2-1)

- **B-P1-4** — migrator غیر-root (`afagh-next/Dockerfile:90-96`)، راستی‌آزمایی fail-stop پشتیبان (`Dockerfile:118`)، پین `MINIO_IMAGE` (`docker-compose.yml:218`)، جداسازی صادقانهٔ لنگر `DATABASE_URL` (`docker-compose.yml:45-55,251-253,290-296`)، `ON_ERROR_STOP=1` و `backup-offsite` در `Makefile:98,122`.
- **B-P1-5** — کش نشست با TTL کوتاه + ابطال Redis Pub/Sub (`afagh-next/src/lib/auth.ts:210-298`)، هشدار ساختاریافتهٔ crash-loop، وب‌هوک `ALERT_WEBHOOK_URL`، وضعیت اتمیک، بازیابی `SIGUSR2` و پروفیل‌گیری `AFAGH_CPU_PROF_INTERVAL_MIN` (`afagh-next/server-cluster.cjs:101-127,165-176,208-247`).
- **B-P2-1** — دروازهٔ CI `afagh-next/scripts/ci-perf-gate.mjs` (آستانه‌های p75، بودجهٔ ۸۸ < ۱۰۰، اسکریپت‌های بنچمارک/بار/RUM).

## ۴) متغیرهای محیطی مورد نیاز اپراتور (پروداکشن)

| متغیر | نقش | وضعیت پیش‌فرض |
|---|---|---|
| `AFAGH_SESSION_COOKIE_PREFIX=host` | روشن‌کردن نام کوکی `__Host-afagh_session` (پس از تأیید لبه/proxy) | خاموش ( dual-read ) |
| `AFAGH_SESSION_CACHE_TTL_MS` | TTL کش نشست per-worker (۱۰۰۰..۱۵۰۰۰ms) | ۳۰۰۰ms |
| `AFAGH_DISABLE_SESSION_PUBSUB` | خاموش‌کردن ابطال میان‌ورکری در محیط‌های بدون Redis | unset (روشن) |
| `OFFSITE_SSH=user@host:/path` | مقصد همگام‌سازی پشتیبان خارج از سرور (`make backup`) | unset (فقط کپی محلی) |
| `OFFSITE_REQUIRED=1` | تبدیل شکست rsync/scp به خطای مرگبار | unset (هشدار) |
| `ALERT_WEBHOOK_URL` | وب‌هوک هشدار crash-loop خوشه | unset (فقط لاگ JSON) |
| `AFAGH_CPU_PROF_INTERVAL_MIN` | پروفیل‌گیری دوره‌ای V8 در ورکر | ۰ (خاموش) |
| `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` / `MINIO_BACKUP_BUCKET` | حساب سرویس MinIO و باکت پشتیبان جدا (D5/S14) | unset (روت با هشدار) |
| `MINIO_IMAGE` | پین ایمیج MinIO | `RELEASE.2025-04-22T22-12-26Z` |
