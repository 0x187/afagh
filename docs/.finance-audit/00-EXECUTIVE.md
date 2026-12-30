# حسابرسی عمیق ماژول مالی آفاق —گزارش تلفیقی اجرایی

| مشخصه | مقدار |
|---|---|
| تیم | `software-afagh-finance-audit` — 齐活林(Qi) هماهنگ‌کننده؛ 许清楚(Xu) PM · 高见远(Gao) معمار · 寇豆码(Kou) مهندس · 严过关(Yan) QA |
| مرجع کد | `D:\farzi\git\afagh`، شاخه `FINAL`، `HEAD = 863fa763` |
| دامنه | بک‌اند + فرانت‌اند ماژول مالی، معماری، امنیت، تست، و مقایسه Feature Parity با ۸ نمونه جهانی |
| محدودیت | **فقط خواندن و نوشتنگزارش**؛ هیچ تغییری در `src/` یا `tests/` اعمال نشد |
| تاریخ | ۲۸ دسامبر ۲۰۲۶ |

---

## ۱. TL;DR — حکم کلی

آفاق در **«مکانیزم مالی»** به‌طور قابل‌توجهی بالغ است (تراز کانونی واحد، resolver بدون نرخ سخت‌کد، ۲۰ نوع تراکنش با CHECK، دفتر دوبل idempotent، برگشتی با جدایی وظایف، درگاه با اعتبارسنجی سرور، RLS و Blind Index)؛ اما **دو گسست ساختاری** آن را از سطح ERP/صورتحساب جهانی عقب نگه می‌دارد:

1. **مدل «ردیف دفتر + محاسبهٔ پویا» به‌جای «صورتحساب با چرخهٔ عمر»** — فقدان `Invoice / InvoiceLines / PaymentAllocation` و پستینگ اتمیک به دفتر کل (GL)؛
2. **«تک‌منبعی شارژ» ادعا‌شده در عمل سه مسیر موازی و ناسازگار است** — با نقاط شکست جدی در همزمانی (`23505` داخل تراکنش)، عایق سطری (RLS) و مرز خواندن دانشگاه.

> **توصیهٔ ریلز: مجاز به‌شرط.** پیش از انتشار بعدی، **اقدام‌های P0 در بخش ۵** (شامل کرش TDZ صفحهٔ مالی، upsert شارژ، و بستن شکاف RLS/OLA) الزامی است. ۵ تست قرمز فعلی همگی غیرمالیاند و نباید مانع ریلز ماژول مالی شوند.

---

## ۲. آمار یافته‌ها (تلفیق چهارگزارش)

|گزارش|حجم|توزیع|
|---|---:|---|
| `01-product.md` — محصول و مقایسه جهانی | ۴۰۰ خط،جدول Parity ۱۸×۸| ۵ شکاف P0/P1/P2 + ۵ پیشنهاد |
| `02-architecture.md` — معماری بک‌اند | ۳۶۴ خط، ۳ نمودار Mermaid| **۳ Critical · ۵ High · ۱۱ Medium · ۶ Low** (۲۵ یافته) |
| `03-code-review.md` — کد بک/فرانت| ۱۴۵ خط| **۱ Critical · ۷ High · ۱۴ Medium · ۸ Low** (۳۰ یافته) |
| `04-qa.md` — تست و کیفیت| ۲۴۵ خط| ۲۷ فایل مالی، ≈۱٬۰۹۰ ادعا، ≈۷۰٪ رفتاری خالص / ≈۳۰٪ guard ایستا؛ **مسیرهای نوشتن DB ≈۰٪ رفتاری** |

نتیجهٔ اجرای تست: **۲۱۲/۲۱۷ Pass**، ۵ Fail، **همهٔ ۲۹ فایل مالی سبز**؛ ۶ تست خالص مرتبط با اتصال اخیر مجدداً اجرا و سبز شدند. `tsc` تمیز.

---

## ۳. بحرانی‌ترین یافته‌ها (با شاهد واقعی)

| # | شدت | یافته| شاهد (`فایل:خط`) | اثر|
|---|---|---|---|---|
| **F1**| **Critical**| **TDZ: کرش کامل رندر صفحهٔ پرونده و میزکار مالی** — `discountTypeId` پیش از `useState` خوانده می‌شود|`src/app/admin/finance/student/[id]/FinanceStudentClient.tsx:119` ↔ `:122`|`ReferenceError` در `/admin/finance/student/[id]` و `/admin/finance/desk?student=` (با Node تأیید شد؛ در HEAD فعلی موجود است)|
| **F2**| **Critical**| **بک‌استاپ 23505 داخل `db.transaction` بدون SAVEPOINT**|`tuition-engine.ts:488-509`؛`leave-tuition-charge.ts:218-238`|پس از خطای تکرار، PostgreSQL تراکنش را aborted می‌کند؛ بازیابی «به‌روزرسانی ردیف برنده» با `25P02` شکست می‌خورد ⇒ **شارژ همزمان ناموفق**|
| **F3**| **Critical**| **مسیر سوم شارژ خارج از تک‌منبعی و فاقد idempotency**|`actions/ledger.ts:282-334`؛ `schema.ts:1931`|`chargeByFormulaAction` مستقیماً `TUITION_CHARGE` درج می‌کند (بدون `FOR UPDATE`/upsert، با `computeFormulaTuition` فاقد ضریب/موضوعی/override/termType) ⇒ **شارژ مضاعف و مبلغ ناسازگار**|
| **F4**| **Critical**| **GRANT SELECT عمومی + نبود RLS روی دو جدول student-owned**|`pg-hardening.sql:51-52`؛`schema.ts:4189-4204`؛`schema-welfare.ts:54-67`|`student_subject_fees` و `student_course_tuition_overrides` تحت `withUserRls` دادهٔ **همهٔ دانشجویان** را نشان می‌دهند|
| **F5**| **High**| **شکاف OLA در خواندن مالی ادمین**|`student/[id]/page.tsx:38-57`؛`desk/page.tsx:90-102,310-311`|فقط `requireRole(FINANCE)`، بدون `requireStudentScope` ⇒ دسترسی بین‌بخشی به کد ملی/شماره کارت/گردش مالی، در حالی که اکشن‌های نوشتن گارد دارند|
| **F6**| **High**| **انصراف بدون قاعده به شارژ کامل سقوط می‌کند** + تشخیص وضعیت فقط از `statusTitle`|`tuition-engine.ts:410`؛`leave-tuition-charge.ts:54-65,120`؛`student-detail.ts:188`|خلاف قرارداد «بدون برداشت خودکار»؛ ترم مهاجرتی مرخصی/انصراف شناسایی نشده و شهریهٔ عادی کامل شارژ می‌شود|
| **F7**| **High**| **مغایرت پیش‌نمایش/صدور و لاگ ممیزی در کد دورهٔ معاف**|`leave-tuition-charge.ts:191-199,241-250`؛`tuition-leave.ts:74-87`|پیش‌نمایش مبلغ غیرصفر، دفتر «0»، ممیزی مبلغ غیرصفر، پیام موفقیت بدون ذکر معافیت|
| **F8**| **High**| **سقف اثر مالی ناقص**|`discounts.ts:26`؛`sponsorships.ts:108`|فقط `TUITION_CHARGE/CHARGE` جمع می‌شود؛ `TUITION_FIXED/TUITION_VARIABLE` نادیده گرفته می‌شود ⇒ رد ناعادلانهٔ تخفیف/پوشش ثابت legacy|
| **F9**| **High**| **نادیده‌گرفتن `maxPercent`/`appliesTo` در تخفیف و `startTermId..endTermId` در پوشش بنیاد**|`student-detail.ts:221-236`؛`term-charges.ts:69-75`؛`sponsorships.ts:47-57`|مبلغ نمایشی/فاکتور از تعریف جدا می‌شود.',
| **F10**| **High**| **fail-open تنظیمات فرمول مرخصی + عدم ممیزی شارژ خودکار**|`leave-tuition.ts:194-199`؛`settings.ts:470-481`؛`tuition-engine.ts:402-513`|اختلال DB تنظیمات ⇒ فاکتور با فرمول پیش‌فرض نادرست؛ شارژ معادل‌سازی بدون `appendAudit`|
| **F11**| **High**| **نشت مرجع بین‌دانشگاهی / تأیید پرداخت بدون مرز**|`payments/actions.ts:36-42,84-98`؛`student-detail.ts:125-130,165-175`|تأیید/ابطال دستی پرداخت و خواندن ترم/تخفیف/وام بین‌دانشگاهی|
| **F12**| **Medium**| **برش خاموش ۵۰۰۰ ردیف + خطای SQL بلعیده‌شده**|`api/admin/finance/reports/student-statement/route.ts:45-52`؛`reconciliation/page.tsx:12`|ماندهٔ نادرست در صورت‌حساب و «۰ مغایرت» کاذب هنگام خطای کوئری|

نقاط سالم مستند: `recordLedgerAction`/`recordReversalAction` (SoD + قفل)، ایدمپاتنسی سه‌لایهٔ پرداخت/callback، منبع واحد `ledger-balance.ts`، ۲۰ نوع تراکنش با CHECK، ایندکس جزئی یکتا، رمزنگاری سکرت‌ها و Blind Index، CTE تجمیعی ۴۲هزاری و `idx_ledger_balance_cover`.

---

## ۴. مقایسه با نمونه‌های جهانی (خلاصهٔ جدول ۱۸×۸)

مراجع: **SAP S/4HANA (FI-CA/AR/SLcM)**، **Oracle Student Financial Planning/Fusion**، **Ellucian Student / Workday Student**، **NetSuite Education**، **Xero / QuickBooks Online**، **Stripe Billing / Zuora**، **TouchNet** (بر مبنای مستندات رسمی، نه آزمون زنده).

| محور | آفاق | نمونه‌های جهانی |
|---|---|---|
| قواعد تعرفه پیکربندیپذیر، ضریب دوره‌ای، مبالغ موضوعی، گیت مالی، مرخصی/انصراف، idempotency پرداخت، جدایی وظایف، ~۴۰ گزارش| **پیاده‌شده** (برخی با استثناء F8/F9)| پیاده‌شده|
| Invoice با چرخهٔ عمر + تخصیص پرداخت، تقسیط/یادآوری، تطبیق بانکی، پستینگ اتمیک شارژ→GL، Credit Note/بازپرداخت، اسنپ‌شات تعرفه و Partitioning| **فقدان**| پیاده‌شده (Xero/QBO: auto-match؛ Stripe: Smart Retries/40+ gateway)|
| Self-service «چقدر/تا کی/چرا»، درگاه چندگانه با Failover| **جزئی** (MOCK/ZARINPAL، تک‌انتخاب)| پیاده‌شده|
| چندارزی/مالیات| **عمداً فقدان** (تک‌ریال + جلالی، صحیح برای بوم)| پیاده‌شده (P2 مشروط، در آفاق توصیه نمی‌شود)|

**جایگاه رقابتی:** آفاق از نظر «مکانیزم تعرفه و کنترل مالی بومی» حتی در برابر NetSuite/Xero جلو است؛ شکاف اصلی در **لایهٔ صورتحساب، تخصیص پرداخت (Cash Application) و اتوماسیون تسویه** است — همان جایی که SAP FI-CA، Oracle SFP و Stripe Billing برتری دارند.

---

## ۵. نقشهٔ اقدام اولویت‌بندی‌شده

### P0 — مانع ریلز (پیش از هر انتشار)
1. **F1**：انتقال `useState` مربوط به `discountTypeId` به بالای خط ۱۱۹ در `FinanceStudentClient.tsx` + تست رندر.
2. **F3 + F2**：حذف `INSERT` مستقیم `chargeByFormulaAction` و هدایت آن به «سرویس شارژ یکتا»؛ جایگزینی بک‌استاپ `23505` داخل تراکنش با `INSERT ... ON CONFLICT DO UPDATE` (هم در `tuition-engine.ts` و هم `leave-tuition-charge.ts`).
3. **F6 + F7**：تشخیص وضعیت از `normalizedStatusCode`/`sourceStatusCode` + **انصراف بدون قاعده ⇒ رد صریح، بدون سقوط به شارژ عادی** + اعمال گیت معافیت در پیش‌نمایش و لاگ ممیزی مطابق مبلغ واقعی.
4. **F4 + F5**：`ENABLE RLS` + policy self-read برای `student_subject_fees` و `student_course_tuition_overrides`، جایگزینی `GRANT SELECT ON ALL TABLES` با حداقل دسترسی؛ اعمال `requireStudentScope/Uni` در صفحات خواندن مالی ادمین.
5. **★ تست‌های P0 (QA)**: `charge-by-formula-idempotency` · `leave-withdrawal-invoice-behavior` · `record-reversal-behavior` · `payment-callback-idempotency` · `finance-rls-behavior` (با الگوی PGlite موجود در `tests/finance-upsert-contract.test.ts:79`).

### P1 — یکپارچگی محصولی و اتوماسیون
6. سرویس «تراز کانونی واحد» جایگزین ۴ محاسبهٔ پراکنده + تست هم‌ارزی.
7. معرفی `finance_invoices / invoice_lines / payment_allocations` با حفظ `student_ledger` به‌عنوان دفتر مرجع + اتصال `postLedgerRow` به تمام نوشته‌های مالی.
8. اصلاح سقف تخفیف/پوشش (`TUITION_FIXED/VARIABLE`) و اعمال `maxPercent`/`appliesTo`/بازهٔ ترم؛ fail-closed کردن تنظیمات فرمول مرخصی.
9. Job مغایرتگیری پرداخت↔دفتر↔بانک و انقضای `expiresAt` + FK，`reconciliation` به واژگان کانونی.
10. «روایت مالی دانشجو» (بندها، مهلت جلالی، علت قفل)، تقسیط/یادآوری، Gateway Orchestrator با Failover، Credit Note/بازپرداخت.

### P2 — مقیاس و نگهداشت
11. رفع N+1 کارنامه (>۱۰۰ کوئری)، فیلتر قواعد بر universityId، انتقال تجمیع به `numeric`/SQL، `?? 1` به‌جای `|| 1`، پارتیشن `student_ledger` بر `financialTermId`، شبیه‌ساز تعرفه قبل از انتشار، جدا کردن CI مالی از ۵ قرمزی UI.

---

## ۶. وضعیت ۵ تست قرمز (غیرمالی، تشخیص ایستا)

| تست|علت|
|---|---|
| `arch-css-important-ceiling`|۸۳۰ `!important` > سقف ۸۰۱ (`d2400aa3`)|
| `arch-css-p0-contrast-sticky`|`/admin/audit dt-head` با `top=0px` به‌جای `var(--app-header-h)`|
| `arch-proctor-alumni-coverage`|فایل `docs/.ux-audit-round3/capture.mjs` وجود ندارد|
| `curriculum-core`|۲ ادعای `faDate` روی تاریخ نامعتبر (تغییر تقویم)|
| `student-dashboard-helpers`|`toShamsi` ارقام فارسی برمی‌گرداند، انتظار تست کهنه است|

---

## ۷. فهرستگزارشها

- `docs/.finance-audit/00-EXECUTIVE.md` — همینگزارش تلفیقی
- `docs/.finance-audit/01-product.md` — موجودی قابلیت‌ها، Personas، Feature Parity ۱۸×۸، شکاف‌ها و پیشنهادها
- `docs/.finance-audit/02-architecture.md` — مدل داده، ۳ نمودار Mermaid، ۲۵ یافتهٔ معماری و نقشهٔ اصلاح
- `docs/.finance-audit/03-code-review.md` — ۳۰ یافتهٔ سطح کد بک‌اند/فرانت‌اند با فایل:خط
- `docs/.finance-audit/04-qa.md` — ماتریس پوشش، نقاط کور P0، تحلیل ۵ تست قرمز، فهرست ۱۲ تست پیشنهادی
