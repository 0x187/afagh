# حسابرسی محصولی ماژول مالی سامانهٔ جامع آفاق و مقایسهٔ Feature Parity با نمونه‌های جهانی

| مشخصه | مقدار |
|---|---|
| نقش تهیه‌کننده | 许清楚 (Xu) · Product Manager — تیم `software-afagh-finance-audit` |
| مخزن و نسخهٔ مرجع | `D:\farzi\git\afagh`، شاخهٔ `FINAL`، `HEAD = 863fa763` (`feat(finance): connect leave/withdrawal formula to real invoice issuance`) |
| اپلیکیشن مورد بررسی | `afagh-next` (Next.js / Drizzle / PostgreSQL) |
| دامنه | بررسی محصولی (Feature Inventory، Personas/User Stories، Feature Parity جهانی، شکاف‌ها و نقشهٔ P0/P1/P2) |
| محدودیت اجرا | فقط خواندن/تحقیق + نوشتن همین گزارش؛ **هیچ تغییری در `src/` اعمال نشد** |
| تاریخ | ۲۸ دسامبر ۲۰۲۶ |

> **قرارداد نشانه‌گذاری:** `(واقعیت)` = شاهد مستقیم در کد یا مستند رسمی واکشیشده با ارجاع فایل/خط یا URL؛ `(استنتاج)` = داوری محصولی بر مبنای شواهد. اعداد مقیاس (مانند تعداد ردیف‌های دفتر) از **کامنت‌های کد** نقل می‌شوند و اندازه‌گیری زندهٔ پایگاه داده در این حسابرسی انجام نشده است.

---

## 0. خلاصهٔ اجرایی

**وضعیت کلی.** آفاق در لایهٔ «مکانیزم مالی» به‌طور قابل‌توجهی بالغ است: تابع تراز کانونی واحد (`src/lib/ledger-balance.ts`)، resolver بدون نرخ سخت‌کد برای قواعد شهریه (`src/lib/tuition-resolver.ts`)، شارژ اتمیک/idempotent شهریه (`src/lib/tuition-engine.ts:402-513`)، درگاه با اعتبارسنجی سمت سرور و پنهان‌سازی اسرار (`src/lib/payment-gateway.ts`)، برگشتی با جدایی وظایف (`src/app/admin/finance/actions/ledger.ts:189-279`)، حسابداری دوبل idempotent (`src/lib/accounting/posting.ts`) و صدور کارنامهٔ تأییدشده با QR (`src/app/student/finance/page.tsx:185-208`). از سوی دیگر، **مدل محصولی آفاق «دفتر مالی مبتنی بر ردیف تراکنش + محاسبهٔ پویا در زمان نمایش» است، نه «صورتحساب (Invoice) تغییرناپذیر با چرخهٔ عمر»**؛ همین تفاوت، منشأ مهم‌ترین شکاف‌های آن در برابر ERP/صورتحساب‌های جهانی است.

**پنج شکاف برتر (P0/محصولی):**

1. **فقدان موجودیت «صورتحساب» با چرخهٔ عمر و تخصیص پرداخت (Invoice → Payment Allocation).** شهریه به‌صورت یک ردیف `TUITION_CHARGE` در `student_ledger` شارژ می‌شود؛ پرداخت‌ها فقط ردیف اعتباریِ بدون پیوند به بندِ بدهی‌اند (`src/db/schema.ts:1883-1932`) و مانده، جمع تفاضلی کل تراکنش‌هاست. در نتیجه «چند ترم بدهی، کدام پرداخت کدام ترم را تسویه کرد» در دادهٔ مرجع ثبت نمی‌شود.
2. **گسست Define → Charge → سند دوبل (GL) و چندمحاسبه‌گی مانده.** نوشتنِ واقعیِ `student_ledger` (`actions/ledger.ts:47-75`، `api/payment/callback/route.ts:201-229`) `postLedgerRow` را فراخوانی نمی‌کند؛ دفتر کل فقط از طریق بازسازی تاریخی (`src/lib/accounting/backfill.ts:618`) و اسناد دستی تغذیه می‌شود. هم‌زمان چهار مسیر محاسبهٔ مانده/تعدیل وجود دارد: `ledger-balance.ts` (گیت)، `finance-rules/statement.ts:706-739` (کارنامه، با سقفِ زمانِ نمایش)، `finance-engine/list-students.ts:392-489` (کارتابل)، `enrollment-payment-policy.ts:189-239` (قفل انتخاب واحد).
3. **تطبیق بانکی و تسویهٔ خودکار وجود ندارد.** `src/app/admin/finance/reconciliation/page.tsx` صرفاً یک گزارش فقط‌خواندنیِ ۴ ناسازگاری داخلی است و حتی چک «شهریه نشده» هنوز فقط انواع میراثی `TUITION_FIXED/TUITION_VARIABLE` را می‌بیند (خطوط ۹۳، ۱۰۳)، نه `TUITION_CHARGE`. هیچ feed بانکی، شناسایی کسری/_dispute_، یا job مغایرتگیری در `src/app/api/cron/` وجود ندارد.
4. **تک‌درگاهی و نبود تابآوری/تقسیط.** آداپتورهای پیاده‌شده فقط `MOCK` و `ZARINPAL`اند (`src/lib/payment-gateway.ts:441-446`) و انتخاب با `sortOrder` تک‌ردیفی است (خطوط ۵۰۷-۵۲۰)؛ `expiresAt` در `payment_transactions` تعریف شده ولی توسط هیچ jobی مصرف نمی‌شود؛ «تعداد اقساط وام» فقط متادیتاست و موتور تقسیط شهریه/یادآوری وجود ندارد.
5. **قفل دورهٔ مالی نمایشی است و کنترل زمانی به اکشن‌ها وصل نشده است.** `assertEntryAllowed()` در `src/lib/finance-time-control.ts:104` تعریف و در UI اعلام می‌شود (`time-control/page.tsx:13`)، اما هیچ اکشن مالی آن را فراخوانی نمی‌کند؛ این در حالی است که `gl_periods` (بستن دوره در حسابداری) مسیر متفاوتی است.

**پنج پیشنهاد برتر (P0/P1/P2):**

| اولویت | پیشنهاد | اثر کسب‌وکار |
|---|---|---|
| **P0** | معرفی موجودیت `finance_invoices` + `invoice_lines` و `payment_allocations` (با حفظ `student_ledger` به‌عنوان دفتر مرجع) و اتصال `postLedgerRow` به تمام نوشته‌های دفتر | بستن حلقهٔ Define→Charge→سند و امکان پاسخگویی «چرا این مانده؟» |
| **P0** | سرویس «تراز کانونی واحد» (single balance service) جایگزین چهار محاسبهٔ پراکنده + تست هم‌ارزی آن با کارنامه و کارتابل | حذف واگرایی میان گیت، کارتابل، کارنامه و حسابداری |
| **P0** | Job مغایرتگیری پرداخت↔دفتر↔بانک + انقضای تراکنش‌های معلق + FK از `payment_transactions.ledgerTxnId` | کاهش ریسک پرداخت یتیم/دوباره‌ثبت‌شده و انطباق با کنترل داخلی |
| **P1** | «روایت مالی دانشجو» (Invoice Detail + دلیل قفل + مهلت پرداخت + تقسیط و یادآوری) و Add-on چنددرگاهی با Failover | کاهش مراجعات حضوری/ایمیل و تابآوری درآمد شهریه |
| **P1/P2** | Credit Note / بازپرداخت خودخدمت و لایهٔ پیکربندی بدون کد (effective-dating، شبیه‌سازی قبل از انتشار) + Partitioning/آرشیو بر اساس `financialTermId` | تطابق با الگوی Stripe/Zuora/SAP و پشتیبانی از رشد ۴۲ هزار پرونده |

---

## 1. دامنه، روش‌شناسی و زمینهٔ بومی

### ۱٫۱ مسیرهای مورد بررسی

| حوزه | مسیر کد |
|---|---|
| صفحات مالی ادمین | `src/app/admin/finance/` (`rules`, `desk`, `student/[id]`, `student-formula`, `payments`, `pos`, `reconciliation`, `reports`, `base-data`, `coefficients`, `course-tuition`, `subject-fees`, `time-control`, `welfare`) |
| اکشن‌ها و Route Handlers | `src/app/admin/finance/actions/*`, `desk/actions.ts`, `payments/actions.ts`, `course-tuition/actions.ts`, `coefficients/route.ts`, `subject-fees/**`, `src/app/api/payment/{start,callback,status}` |
| هستهٔ محاسباتی | `src/lib/{ledger-balance,tuition-engine,tuition-resolver,tuition-rules,payment-gateway,leave-tuition,leave-tuition-charge,enrollment-financial-gate,enrollment-payment-policy,pos-actions,finance-time-control}.ts` |
| موتور صورت‌حساب/گزارش | `src/lib/finance-rules/*` (به‌ویژه `statement.ts`)، `src/lib/finance-engine/*`، `src/lib/finance-reports/*` |
| حسابداری دوبل | `src/lib/accounting/{posting,accounts,rules,backfill}.ts`، `src/app/admin/accounting/*` |
| پرتال دانشجو | `src/app/student/finance/` (`page.tsx`, `PaymentPanel.tsx`, `PaymentHistory.tsx`, `transcript/page.tsx`) |
| اسکیمایdata | `src/db/schema.ts`، `src/db/schema-welfare.ts` |

### ۱٫۲ زمینهٔ بومی (محدودیت‌های طراحی محصول)

- **واحد پول:** ریالِ صحیح در تمام مسیرها؛ `normalizeGatewayAmount` عدد صحیح مثبت و `MAX_RIALS` را الزامی می‌کند و هشدار صریح «اگر جایی تومان بود ×۱۰» در (`src/lib/payment-gateway.ts:18-21`, `:114-131`) درج است.
- **تقویم:** نمایش جلالی با `toJalaliDisplay`/`formatJalaliDateTime` (`desk/page.tsx:1,28-31`) و گارد «برچسب ذخیره‌شدهٔ شمسی را سال میلادی تفسیر نکن»؛ حسابداری دوبل تاریخ را به `YYYY-MM-DD` میلادی نرمال می‌کند (`src/lib/accounting/posting.ts:118-148`).
- **چنددانشگاهی:** تقریباً تمام قواعد و جداول با `universityId`(scope) و RLS همراستا هستند (`src/app/admin/finance/actions/shared.ts:38-85`، `withUserRls` در `api/payment/_lib/amount.ts:188`).
- **میراث سما/وزارت علوم:** ۲۰ نوع تراکنش در CHECK جدول `student_ledger` (`schema.ts:1928`) شامل انواع قدیمی `TUITION_BATES*`, `TUITION_ADJUST_*`، فیلدهای `StdPays` (`receiptNo`, `voucherNo`, `payTypeCode`, `recorderCode`, `legacyRem`) و کدهای دوره (`course_modes`) و کدهای مالی سما (`tuition-tariff`, `tuition-price-codes`)؛ Reports Client شامل فرم‌هایی با کدهای سما نظیر `fqTrDaTe2`/`fqSumTa` است (`src/app/admin/reports/report-helpers.ts:333-340`).
- **مقررات و پرداخت:** آیین‌نامه‌های آموزشی ایران (مرخصی، انصراف، معادل‌سازی، سقف واحد)، ارسال وضعیت به سامانهٔ سما/سنجش، و درگاه‌های داخلی (زرین‌پال/شاپرک/بانک ملت/پارسیان) و الزامات PCI DSS و حفظ کد ملی (PII) با رمزنگاری و ماسک‌سازی (`desk/page.tsx:10,145`، `src/lib/pii.ts`).

---

## 2. موجودی قابلیت‌های فعلی (Feature Inventory)

### ۲٫۱ نقشهٔ جریان ارزش مالی در آفاق

```mermaid
flowchart TD
    A["تعریف قواعد<br/>tuition_rules / coefficients / subject_fee_types<br/>course_modes / leave-tuition"] --> B["محاسبه<br/>tuition-resolver → computeTermTuition<br/>computeFormulaTuition / override"]
    B --> C["شارژ اتمیک<br/>chargeTermTuition / chargeSpecialTermTuition<br/>→ student_ledger (TUITION_CHARGE)"]
    C --> D["تعدیلات و اعتبارات<br/>student_discounts / student_sponsorships<br/>student_loans / payment_cheques / واریزها"]
    C --> E["گیت مالی<br/>assertFinancialClearance<br/>evaluateEnrollmentPaymentPolicy"]
    D --> F["ساخت کارنامه (زمان نمایش)<br/>finance-rules/statement.ts<br/>سقف تخفیف/پوشش + جمع ردیف‌ها"]
    D --> G["پرداخت<br/>api/payment/start → callback<br/>POS / فیش دستی"]
    G --> H["اعتبار در student_ledger<br/>PAYMENT / POS_PAYMENT<br/>ledgerTxnId بدون FK"]
    H --> I["انطباق/گزارش<br/>reconciliation (فقط‌خواندنی)<br/>ops-health"]
    C -. "فقط بازسازی تاریخی / سند دستی" .-> J["دفتر کل دوبل<br/>gl_vouchers / gl_voucher_lines<br/>accounting/posting.ts"]
    F --> K["کارنامهٔ رسمی<br/>FINANCE_STATEMENT approval<br/>توکن امضاشده + QR"]
```

> نکتهٔ محصولی: خطِ نقطه‌چین میان «شارژ» و «دفتر کل»، گسست اصلیِ یکپارچگی «تعریف ← شارژ ← سند» را نشان می‌دهد (بند ۵٫۲).

### ۲٫۲ تعریف شهریه و قواعد (Rule Definition)

| قابلیت | شاهد کد واقعی | توضیح محصولی |
|---|---|---|
| فرمول تخصیص (تعرفه یکپارچه) | `src/db/schema.ts:4041` (`tuition_rules`)؛ `src/lib/tuition-resolver.ts:7-21,93-153`؛ `src/app/admin/finance/rules/RulesClient.tsx:96-104` | نرخ‌های ثابت و هر واحد (نظری/عملی/عمومی) بدون سخت‌کد؛ سلسله‌مراتب اختصاصیت ۹بُعدی: مقطع > رشته > دانشکده > نوع ترم > نوع درس > فاز بالینی > بازهٔ ورودی > نیمسال ورود > نیمسال جاری، با گره‌شکن `priority` سپس تازگی ورودی سپس `id`. |
| ضریب افزایشی نیمسال | `src/db/schema.ts:4159` (`tuition_coefficients`)؛ `src/lib/tuition-engine.ts:110-121,347-350`؛ `src/app/admin/finance/coefficients/route.ts` | دو ضریب جدا (`fixedCoefficient`, `variableCoefficient`) به ازای `termId`؛ پیش‌فرض ۱٫۰۰؛ در توضیح ردیف دفتر هم منعکس می‌شود (`tuition-engine.ts:424-430`). |
| مبالغ موضوعی (گروهی/فردی) | `src/db/schema.ts:4174-4205`؛ `src/lib/tuition-engine.ts:127-185,352-353`؛ `subject-fees/route.ts` و `subject-fees/assign/route.ts` | نوع `ADDITIVE`/`DEDUCTIVE` با مبلغ ثابت یا درصد از_base_ (ثابت/متغیر/جمع) و امکان مبلغ دستی دانشجو؛ در `totalTuition` لحاظ می‌شود. |
| فرمول ویژهٔ دانشجو و ویژهٔ درس | `src/db/schema-welfare.ts:32-70`؛ `src/lib/tuition-engine.ts:197-217,236-256,294-323`؛ `src/app/admin/finance/student-formula/`، `course-tuition/actions.ts` | سه سطح اولویت: نرخ تک‌درس > فرمول کل‌دانشجو (ویژهٔ همان ترم یا عمومی) > قاعدهٔ عمومی؛ با فیلد `reason` برای ردیابی تصمیم. |
| معافیت بر اساس کد دوره | `src/db/schema.ts:1872-1881` (`course_modes.appliesTuition`)؛ `src/lib/finance-rules/course-modes.ts`؛ `tuition-engine.ts:453-468`؛ `leave-tuition-charge.ts:186-199` | گیت fail-closed مشمولیت؛ معافیتِ بعد از شارژ، ردیف `TUITION_CHARGE` را به صفر تعدیل می‌کند (توضیحش «بازگشت مالی» است، نه سند برگشتی جدا). |
| شهریهٔ مرخصی و انصراف | `src/lib/leave-tuition.ts` (خالص)؛ `src/lib/leave-tuition-charge.ts`؛ `src/app/admin/finance/actions/tuition-leave.ts`؛ `desk/page.tsx:23` (`student_term_states.statusTitle`) | `HEAD=863fa763` فرمول نمایشی را به صدور واقعی `TUITION_CHARGE` متصل کرد: مرخصی معمولاً ضریب شهریهٔ ثابت، انصراف به تفکیک واحد نظری/عملی/عمومی و مقطع؛ لاگ `FINANCE_LEAVE_WITHDRAWAL_CHARGED` و توضیح فرمول در سند. |
| انواع تخفیف / بنیاد حامی / محصول وام | `src/app/admin/finance/rules/RulesClient.tsx:96-104`؛ `actions/discounts.ts:216` (`saveDiscountTypeAction`)، `sponsorships.ts:173`، `loans.ts:263` | تعریف `PERCENT`/`FIXED` با `maxPercent`، `requiresApproval`، `requiresDocument`؛ بنیاد با `settlementMethod`؛ وام با `maxAmount`, `defaultInstallments`, `isInterestFree`. |
| کنترل زمانی و دورهٔ مالی | `src/app/admin/finance/time-control/page.tsx`؛ `src/lib/finance-time-control.ts`؛ `src/app/api/admin/finance/time-control/route.ts` | رابط قفل/پنجرهٔ جلالی و `assertEntryAllowed()` نمایشی؛ **اتصال به اکشن‌های نوشتن مشاهده نشد** (بند ۳٫۲). |
| دادهٔ پایهٔ مالی (اعلانی) | `src/lib/finance-base/entities.ts:1-30,108-272`؛ `src/app/admin/finance/base-data/BaseDataClient.tsx` | ۱۰ موجودیت شامل بودجه، پیمانکار، قرارداد، صورت‌حساب پیمانکاری، هزینه، VAT، کالا، گردش کالا، کد دوره، پروندهٔ حقوقی؛ فرم/اعتبارسنجی از توصیف اعلانی ساخته می‌شود. |

### ۲٫۳ شارژ شهریه، گیت مالی و تراز

| قابلیت | شاهد کد واقعی | توضیح محصولی |
|---|---|---|
| شارژ فرمولی ترم | `src/lib/tuition-engine.ts:219-373,402-513`؛ `src/app/admin/finance/actions/ledger.ts:282-334` | ثابت + متغیر (سطل‌بندی واحدها) × ضریب + موضوعی؛ حذف دروس انتقالی (`isNull(enrollments.sourceUniversityId)`، خط ۲۸۷)؛ اتمیک با `SELECT … FOR UPDATE` و ایندکس یکتای جزئی `uq_student_ledger_tuition_charge`. |
| شارژ دستی/معادل‌سازی | `actions/ledger.ts:82-173` (`recordLedgerAction`)؛ `tuition-rules.ts:213-242` (`EQUIV_FIXED_TUITION_MODE`: `ONCE`/`PER_TERM`/`NONE`)؛ `tuition-engine.ts:515-518` | ثبت `PAYMENT`/`CHARGE`/`POS_PAYMENT` با مستندات فیش؛ سیاست شهریهٔ ثابت معادل‌سازی به تنظیمات سپرده شده است. |
| دفتر مالی و تراز کانونی | `src/db/schema.ts:1883-1932`؛ `src/lib/ledger-balance.ts:31-109` | ۲۰ نوع مجاز DB، فهرست دقیق بدهی/اعتبار/تخفیف و قرارداد «مثبت = بدهی»؛ هشدار صریح دربارهٔ حذف `CREDIT` از فهرست پرداخت (`ledger-balance.ts:45-47`). |
| گیت تسویه و سیاست قفل | `src/lib/enrollment-financial-gate.ts:44-88,95-154`؛ `src/lib/enrollment-payment-policy.ts:72-160,189-239` | چهار سیاست `NONE / FIXED_TUITION / ADVANCE_BY_DEGREE / PREVIOUS_DEBT_AND_NEW` + آستانهٔ `ENROLLMENT_DEBT_THRESHOLD`؛ پیام فارسی ساختاریافته با مبلغ لازم (`enrollment-payment-policy.ts:109-129`). |
| برگشتی و تفکیک وظایف | `actions/ledger.ts:175-279` (`recordReversalAction`) | حذف پارامتر `isReversal` از مسیر کلاینت؛ `originalLedgerId` اجباری، قفل سطری، سقف «اصل − برگشتی‌های قبلی»، منع برگشت توسط ثبت‌کنندهٔ اصل ( از `audit_logs`)؛ ویدی POS اتمیک در همان تراکنش. |

### ۲٫۴ تخفیف، بنیاد، وام، چک، صندوق رفاه و خدمات

| قابلیت | شاهد کد واقعی | نکتهٔ محصولی |
|---|---|---|
| تخفیف دانشجو | `src/db/schema.ts:3729` (`student_discounts`)؛ `actions/discounts.ts:36-112,112-176,216-274` | وضعیت سمت سرور (`PENDING` برای نوع نیازمند تأیید)، سقف `maxPercent`، سقف اثر مالی «تخفیف + پوشش ≤ شهریهٔ شارژشده»، ردپای ممیزی. **تخفیف به‌عنوان ردیف دفتر نوشته نمی‌شود**، بلکه در کارنامه/کارتابل اعمال می‌شود. |
| بنیاد حامی / پوشش | `src/db/schema.ts:3763` (`student_sponsorships`)؛ `actions/sponsorships.ts:16-75,75-138,173` | ثبت پوشش، تأیید/تغییر وضعیت؛ تمایز «پوشش جدولی سقف‌خور» در برابر «واریز واقعی بنیاد بدون سقف» (`finance-rules/statement.ts:510-518,727-737`). |
| وام / مساعده | `src/db/schema.ts:3966-4040` (`loan_products`, `student_loans`)؛ `actions/loans.ts:25-114,114-186,186-226` | محصول وام با تعداد اقساط پیش‌فرض، بررسی دومرحله‌ای (`reviewLoanAction`)؛ اقساط به‌صورت **زمان‌بندی پرداخت اجرا نمی‌شود**، صرفاً فیلد متادیتاست. |
| چک | `src/app/admin/finance/actions/cheques.ts:17-162`؛ `src/lib/finance-rules/cheque-reminders.ts`؛ `src/app/api/cron/cheque-reminders/route.ts` | ثبت چک، وصول، وضعیت (`PENDING/CLEARED/BOUNCED/CANCELLED`)، پویش یادآوری سررسید با `FINANCE_CRON_SECRET` و رویداد `FINANCE_CHEQUE_DUE` در پرتال دانشجو (`student/finance/page.tsx:42`). |
| صندوق رفاه | `src/db/schema-welfare.ts:17` (`welfare_funds`)؛ `src/app/admin/finance/welfare/WelfareClient.tsx`؛ `src/lib/welfare-core.ts` | موجودیت مستقل صندوق + انتساب وام به صندوق (`assign-loan`)، درخواست‌های رفاهی با انواع `LOAN/GRANT/DORMITORY/FOOD_BASKET/OTHER`. |
| سایر هزینه‌ها | `actions/service-fees.ts:25-54` | تسویهٔ هزینهٔ تمبر (`settleStampFeeAction`) و تأیید هزینهٔ دانش‌آموختگان (`confirmAlumniFeeAction`). |

### ۲٫۵ پرداخت آنلاین، POS و فیش حضوری

| قابلیت | شاهد کد واقعی | نکتهٔ محصولی |
|---|---|---|
| پنل پرداخت دانشجو | `src/app/student/finance/PaymentPanel.tsx`؛ `PaymentHistory.tsx` | سه نوع `FIXED` (شهریهٔ ثابت ترم)، `ADVANCE` (علیالحساب مقطع)، `BALANCE` (بدهی معوقه)؛ امکان پرداخت جزئی با تأیید مجدد و سقفِ سمت سرور (`api/payment/start/route.ts:226-239`). |
| محاسبهٔ مبلغ سمت سرور | `src/app/api/payment/_lib/amount.ts:167-288` | مبلغ هرگز از کلاینت نمی‌آید؛ خواندن دفتر از مسیر `withUserRls`؛ محدودیت ۵٬۰۰۰ ردیف (خط ۱۹۷). |
| درگاه و callback | `src/lib/payment-gateway.ts`؛ `api/payment/start/route.ts`؛ `api/payment/callback/route.ts:106-248`؛ `payments/actions.ts:31-98` | آداپتور `MOCK`/`ZARINPAL`، پاک‌سازی اسرار از پیام خطا (`redact`)، ماسک PAN (`maskPan`)، idempotency سه‌لایه در callback و تأیید دستی ادمین، ثبت اتمیک `PAYMENT` + `ledgerTxnId`. |
| POS حضوری | `src/lib/pos-actions.ts:64-158,158-277,277`؛ `src/app/admin/finance/pos/PosTerminalClient.tsx` | ثبت فروش ترمینال، ویدی تراکنش متصل به `recordReversalAction` (جدایی وظایف)، گزارش تراکنش‌ها؛ نقش `CASHIER` مجاز است (`pos/page.tsx:9`). |
| فیش/رسید دستی | `src/app/admin/finance/desk/FishPaymentForm.tsx`؛ `actions/ledger.ts:33-44,90-106,130-141` | مستندسازت کامل: `depositType`, `depositDate`, `receiptNo`, `voucherNo`, `payerName`, `bankName`, `branchName`, `accountNo`, `cardNo`. |

### ۲٫۶ تطبیق، سلامت مالی و حسابداری دوبل

| قابلیت | شاهد کد واقعی | نکتهٔ محصولی |
|---|---|---|
| مغایرت حساب | `src/app/admin/finance/reconciliation/page.tsx:33-141` | ۴ پرس‌وجوی فقط‌خواندنی: ثبت تکراری درس، پرداخت بدون شماره فیش، مبلغ صفر/منفی، ثبت‌نام بدون شهریه؛ **بدون نوشتن، بدون تطبیق بانکی**، و چک شهریه مبتنی بر `TUITION_FIXED/TUITION_VARIABLE` است (خطوط ۹۳، ۱۰۳). |
| سلامت مالی و موارد مشکوک | `src/lib/finance-reports/ops-health.ts:1-30`؛ `src/app/admin/finance/reports/ops-health/page.tsx`؛ `ops-health-data.ts` | ماژول خالص با یافته‌های کد/شدت/معیار (`CHEQUE`, `PAYMENT`, `FORMULA`)، تبدیل تاریخ با `Asia/Tehran` و گارد `csv-injection`. |
| دفتر کل و قواعد نگاشت | `src/db/schema.ts:4740-4840` (`gl_accounts`, `gl_periods`, `gl_vouchers`, `gl_voucher_lines`)؛ `src/lib/accounting/{accounts,rules,posting}.ts` | کدینگ پیش‌فرض فارسی، قواعد بدهکار/بستانکار به ازای ۲۰ نوع تراکنش، شمارهٔ سند پیوسته با advisory lock، idempotency `(universityId, source, sourceRef)`، جلوگیری از ثبت در دورهٔ بسته. |
| اسناد و بازسازی | `src/app/admin/accounting/AccountingClient.tsx:1633-1640`؛ `actions.ts:167-724` | ۶ تب: حساب‌ها، قواعد نگاشت، دوره‌ها، اسناد، بازسازی، ماندهٔ افتتاحیه؛ `backfill.ts:1-31,618` با keyset pagination و `sourceRef = 'ledger:<id>'` (کامنت: ۶۹۲٬۹۲۷ ردیف تاریخی). |

### ۲٫۷ صورت‌حساب، کارنامهٔ مالی و گزارش‌ها

| قابلیت | شاهد کد واقعی | نکتهٔ محصولی |
|---|---|---|
| موتور کارنامه | `src/lib/finance-rules/statement.ts:1-20,306-423,455-810` | ترم‌به‌ترم، تفکیک شهریهٔ ثابت/متغیر، تخفیف دفتری و جدولی (`discountBreakdown`)، پوشش بنیاد/خیریه/وام/چک، رویدادهای نمایشی با جهت، سقف تخفیف+پوشش، ترتیب‌دهی بر اساس کد ترم جلالی (نه `id`). |
| ریز شهریهٔ دروس | `src/lib/tuition-engine.ts:381-396`؛ `src/lib/transcript-courses.ts`؛ `student/finance/page.tsx:154-166` | همان `computeTermTuition` به‌ازای هر ترم، با کدهای قیمتی سربرگ سما (`variablePriceCode`, `fixedPriceCode`, …). |
| کارنامهٔ رسمی و استعلام | `src/lib/finance-approval.ts:17-44`؛ `src/app/student/finance/page.tsx:185-208`؛ `src/app/verify-finance/` | تنها پس از تأیید گردش کار `FINANCE_STATEMENT`، توکن امضاشده + QR + کد کوتاه صادر می‌شود؛ پیش از آن «غیرقابل استناد» است. |
| مرکز گزارش‌های مالی | `src/app/admin/finance/reports/page.tsx:10-30`؛ `src/app/admin/reports/report-helpers.ts:315-351` | ~۴۰ نوع گزارش مالی/حسابداری شامل `tuition-overview`, `faculty-financial`, `semester-financial`, `semester-detail`, `total-payments`, `income-statement`, `balance-sheet`, `cash-flow`, `vat-report`, `general-ledger`, `daily-journal`, `gl-trial-balance`, `gl-balance-sheet`, `gl-income-statement`. |
| خروجی و ممیزی | `src/app/admin/reports/actions.ts:847,956-1060`؛ `ReportsClient.tsx:692-752` | CSV / XLS / نمای چاپی، سقف ۱۰٬۰۰۰ ردیف، انتخاب ستون با گارد fail-closed، ماسک/برند، ثبت ممیزیِ چاپ/خروجی. |

---

## 3. شخصیت‌ها و جریان‌های کاربری (Personas / User Stories)

### ۳٫۱ ماتریس نقش ← مسیر ← اصطکاک

| شخصیت | مسیرهای اصلی (شاهد) | هدف کسب‌وکاری | اصطکاک / فقدان محصولی (شاهد) |
|---|---|---|---|
| **کارشناس مالی (`FINANCE_EXPERT`)** | کارتابل `/admin/finance` ← فیلتر/نمایش (`page.tsx:123-179`)؛ میز کار `/admin/finance/desk`؛ پرونده `student/[id]`؛ قواعد `/rules`؛ `/reconciliation` | پاسخ به «چرا این مانده؟»، شارژ و تعدیل، رسیدگی به بدهکاران | سه منبع مانده (کارتابل/کارنامه/گیت) بدون نمایش هم‌ارزی؛ `reconciliation` فقط تشخیصی و قدیمی؛ فقدان «نمای صورتحساب circulated» و دلیل تغییرات؛ ۵۰ ردیف/صفحه و صفحه‌بندی ۹۰صفحهای (`page.tsx:168,45-55`). |
| **صندوق‌دار (`CASHIER`)** | `/admin/finance/pos` + `src/lib/pos-actions.ts:64`؛ `/admin/finance/reports` (دسترسی مجاز) | ثبت پرداخت حضوری، ویدی، گزارش روزانه | ویدی نیازمند کاربر متفاوت از ثبت‌کننده است (`actions/ledger.ts:238-246`) — کنترل خوب، ولی در شیفت تک‌نفره عملاً مسدودکننده؛ اتصال به سند دوبل(GL) و تسویهٔ بانکی روزانه خودکار نیست. |
| **مدیر مالی (`ADMIN`/`FINANCE`)** | `/admin/accounting` (۶ تب)، `/admin/finance/time-control`، `/admin/finance/payments/actions.ts`، `/admin/finance/rules` | بستن دوره، پیکربندی تعرفه، تأیید استثناها، حسابرس‌پذیری | قفل دورهٔ مالی به اکشن‌ها وصل نیست (`finance-time-control.ts` در مقابل `actions/*.ts`)؛ دو مفهوم دورهٔ جدا (`accounting_periods` و `gl_periods`)؛ تأیید دستی پرداخت بدون نمایش شواهد درگاه/banks (`payments/actions.ts:31-81`). |
| **دانشجو (`STUDENT`)** | `/student/finance` (پنل سه‌گانه، چک، پیام)، `/student/finance/transcript`، `/api/payment/{start,callback,status}` | درک «چقدر، تا کی، چرا» و پرداخت مطمئن | پنل فقط سه مبلغ aggregate می‌دهد (`PaymentPanel.tsx:88-104`)؛ بدون فهرست صورتحساب/بند/مهلت/رسید قابل دانلود؛ تقسیط وجود ندارد؛ درگاه تک‌ارائه‌دهنده؛ خطای درگاه عمومی است (`payment-gateway.ts:430`). |

### ۳٫۲ User Stories با شواهد

| ID | داستان کاربری | وضعیت فعلی | شکاف/اصطکاک |
|---|---|---|---|
| **US-F01** | *به‌عنوان کارشناس مالی، می‌خواهم بدانم ماندهٔ ۲۵٬۰۰۰٬۰۰۰ ریالی یک دانشجو از کدام ترم، کدام قاعده و کدام پرداخت تشکیل شده است.* | کارنامه ترم‌به‌ترم + ریز دروس و تفکیک تخفیف موجود است (`statement.ts:716-759`، `tuition-engine.ts:381-396`). | «تخصیص پرداخت به بدهی» وجود ندارد؛ تخفیف/پوششِ جدولی در زمان نمایش سقف می‌خورند و ردیف دفتر نیستند؛ بنابراین توضیحِ نهایی در `student_ledger` قابل بازسازی یکتا نیست. |
| **US-F02** | *به‌عنوان کارشناس مالی، می‌خواهم پیش از چاپ کارنامه، مغایرت‌های حساب را ببینم و رفع کنم.* | `/reconciliation` چهار ناسازگاری را فهرست می‌کند (خطوط ۱۰۸-۱۴۱). | فقط‌خواندنی است؛ چک «بدون شهریه» انواع `TUITION_CHARGE` را نمی‌بیند (خط ۹۳) یعنی برای شارژهای جدید عمداً منفی کاذب می‌دهد؛ ابزار رفع/تأیید ندارد. |
| **US-F03** | *به‌عنوان صندوق‌دار، می‌خواهم پرداخت POS را ثبت و در صورت اشتباه با تأیید همکار ویدی کنم.* | کاملاً پیاده‌شده با قفل سطری و جدایی وظایف (`pos-actions.ts:158`، `actions/ledger.ts:189-279`). | فقدان «تسویهٔ پایان شیفت» / daily settlement و اتصال خودکار به GL؛ در تک‌نفره بودن شیفت، جدایی وظایف عملاً نیازمند کاربر دوم است. |
| **US-F04** | *به‌عنوان مدیر مالی، می‌خواهم دورهٔ مالی را قفل کنم تا هیچ ثبتِ خارج از پنجره ممکن نباشد.* | UI و `assertEntryAllowed()` موجودند (`time-control/page.tsx`, `finance-time-control.ts:104`). | **هیچ اکشن مالی این گیت را فراخوانی نمی‌کند**؛ صرفاً نمایشی است؛ علاوه‌برآن `gl_periods` مسیر جداگانه‌ای برای بستن دورهٔ حسابداری است. |
| **US-F05** | *به‌عنوان دانشجو، می‌خواهم بدانم چرا انتخاب واحد من قفل است و دقیقاً چقدر و تا کی بپردازم.* | `evaluatePaymentPolicy` پیام دقیق با مبلغ لازم می‌سازد (`enrollment-payment-policy.ts:109-129`) و `PaymentPanel` همان سه مبلغ را نمایش می‌دهد. | در سیاست `NONE` پیام کلی «تسویه‌حساب ثبت نشده» است (`enrollment-financial-gate.ts:69`)؛ «تاریخ سررسید»، «فهرست صورتحساب» و «گام بعدی زمانی» در پرتال نیست؛ Flywire (۲۰۲۵) نشان می‌دهد ۵۳٪ دانشجویان برای روشن شدن وضعیت پرداخت به دانشگاه ایمیل می‌زنند. |
| **US-F06** | *به‌عنوان دانشجو، می‌خواهم شهریهٔ خود را به‌صورت قسطی و با یادآوری پرداخت کنم.* | فقط پرداخت جزئیِ اختیاری در همان لحظه (`PaymentPanel.tsx:55-62`)؛ `student_loans.installments` متادیتاست. | هیچ برنامهٔ تقسیط/زمان‌بندی، کسر خودکار دوره‌ای، یادآوریِ self-service یا لینک «پرداخت قسط بعدی» وجود ندارد. |
| **US-F07** | *به‌عنوان دانشجو، می‌خواهم پس از پرداخت آنلاین، رسیدِ رسمی و وضعیت تسویهٔ همان بند را ببینم.* | `PaymentHistory` تراکنش‌ها (تا ۲۰ ردیف) و `bankRefId`/وضعیت را نشان می‌دهد (`student/finance/page.tsx:125-141`). | پرداخت به بندِ بدهی تخصیص داده نمی‌شود؛ فاقد «رسید PDF/QR تراکنش» یا اعلان ایمیل/پیامک خودکار به پرداخت‌کننده است (فقط `payerMobile` به درگاه ارسال می‌شود، `start/route.ts:317`). |
| **US-F08** | *به‌عنوان کارشناس مالی، می‌خواهم مرخصی/انصراف دانشجو به فاکتور واقعی تبدیل شود.* | پیاده‌شده در `HEAD=863fa763` (`leave-tuition-charge.ts:144-253`) با لاگ ممیزی و فرمول در توضیح سند. | وضعیت از رشتهٔ آزاد `statusTitle` با `includes('مرخص')`/`includes('انصراف')` استنتاج می‌شود (خطوط ۶۳-۶۴) — شکننده در برابر املای جدید یا تغییر عناوین در سما؛ فاقد نسخه‌بندی فرمول در سند. |

---

## 4. مقایسه با نمونه‌های جهانی (منابع ساختارمند)

### ۴٫۱ نمونه‌های مرجع و منابع رسمی

| نمونه | جایگاه در مقایسه | منبع رسمی / مستند |
|---|---|---|
| **SAP S/4HANA Cloud (AR Automation + SLcM)** | دانشگاهیِ Enterprise: جریان Student Financials ← FI-AR/FI-CA، کاربرد وجوه نقد (Cash Application)، dunning/dispute | [SAP — Accounts Receivable Automation](https://www.sap.cn/products/financial-management/accounts-receivable-automation.html)؛ [SAP SLcM / FI-CA توضیح تکمیلی](https://spikha.com/en/blog/sap-fi-ca-and-slcm-for-universities) (ثانویه) |
| **Oracle Student Financial Planning + Fusion Cloud ERP** | برنامهٔ مالی دانشجومحور، self-service «How much? When? Why?»، اتوماسیون ۹۰٪ فرآیندها | [Oracle Student Financial Planning](https://www.oracle.com/industries/government/education/higher-education/student-financial-planning/) |
| **Ellucian Student (Banner SaaS) / Workday Student** | SIS یکپارچه با Student Financials و Finance، self-service | [Ellucian Student](https://www.ellucian.com/products/ellucian-student) (تغییر نام Banner SaaS به *Ellucian Student powered by Banner* و *Student Financial Success* به *Student Aid*)؛ [Workday Student](https://www.workday.com/en-us/products/student.html) |
| **NetSuite for Educational Organizations** | ERP ابری با مدل OneWorld، بودجه/پیش‌بینی، OneWorld چندارزی/مالیاتی، audit trail | [NetSuite Education](https://www.netsuite.com/portal/industries/education.shtml) |
| **Xero / QuickBooks Online** | حسابداری مدرن، bank feeds + auto-reconciliation، Pay Now invoice، credit note | [Xero Accounting](https://www.xero.com/us/accounting-software/)؛ [QuickBooks Invoicing](https://quickbooks.intuit.com/accounting/invoicing/) |
| **Stripe Billing / Invoicing** | چرخهٔ عمر صورتحساب (`draft→open→paid/void/uncollectible`)، Smart Retries، Credit Notes، Idempotency | [Stripe Billing](https://docs.stripe.com/billing)؛ [Stripe Invoicing](https://docs.stripe.com/invoicing/overview)؛ [Idempotent Requests](https://docs.stripe.com/api/idempotent_requests)؛ [Balance Summary Report](https://docs.stripe.com/reports/balance) |
| **Zuora Billing** | ۵۰ مدل pricing، low-code pricing designer، ۴۰+ gateway، ۴۰۰K invoice/hour، e-invoicing/tax | [Zuora Billing](https://www.zuora.com/products/billing-software/) |
| **TouchNet Student Finance** (مرجع حوزه‌ای مکمل) | Bill+Payment، Payment Center، Third-Party Payments با automatic statements/payments/reconciliation | [TouchNet Student Finance](https://www.touchnet.com/student-finance) |
| **استانداردها/حاکمیت** | کنترل داخلی، حریم سوابق، امنیت پرداخت | [GAO Green Book](https://www.gao.gov/products/gao-14-704g)، [FERPA](https://studentprivacy.ed.gov/ferpa)، [PCI DSS v4.0.1](https://www.pcisecuritystandards.org/document_library/)، [OWASP Top 10:2025](https://owasp.org/Top10/)، [Flywire–Edified 2025](https://www.flywire.com/resources/international-student-payment-research-2025-spain-france) |

### ۴٫۲ تحلیل محوربه‌محور

#### الف) مدل صورتحساب و Smart Invoicing
- **جهانی:** Stripe صورتحساب را موجودیتی با وضعیت صریح `draft → open → paid / void / uncollectible` تعریف می‌کند و امکان `void` (حفظ سابقه) و `credit note` بدون حذف سند اصلی را می‌دهد ([Stripe Invoicing](https://docs.stripe.com/invoicing/overview)). QuickBooks/Xero صورتحساب قابل ویرایش/تکرارشونده با «Pay Now» و یادآوری خودکار ارائه می‌کنند. Zuora تا ۵۰ مدل pricing و pricing designer بدون کد را پشتیبانی می‌کند.
- **آفاق (واقعیت):** موجودیت «صورتحساب» وجود ندارد؛ `TUITION_CHARGE` تنها یک ردیف `student_ledger` است (`tuition-engine.ts:480-487`) که حتی امکان «دوباره شارژ/بروزرسانی» دارد (خطوط ۴۷۴-۴۷۷) و فاقد status، due date، شمارهٔ سند و خطوط بند است. «صورت‌حساب» در آفاق = خروجی محاسبه‌شدهٔ `statement.ts` است، نه سند صادرشده.
- **داوری (استنتاج):** این تفاوت، مهم‌ترین شکاف مدلِ دادهٔ محصولی است؛ بدون Invoice، «Smart Invoicing»، تخصیص پرداخت، دunning و credit note Either ممکن نیستند یا باید بر روی دفتر خام پیاده شوند.

#### ب) زنجیرهٔ Bootstrap-to-Cash / Order-to-Cash
- **جهانی:** SAP جریان SLcM (محاسبهٔ شهریه بر مبنای برنامه/واحدها/بورسیه) ← FI-CA/FI-AR (پستینگ، وصول گروهی، dunning، تسویه) را یکپارچه می‌کند؛ SAP AR Automation «تطبیق و کاربرد خودکار وجوه نقد» و «صورتحساب و پرداخت آنلاین مشتری» را با Cash Application و Multi-Bank Connectivity پوشش می‌دهد. TouchNet «Bill+Payment» و «Third-Party Payments» همان زنجیره را در آموزش عالی ارائه می‌دهد.
- **آفاق (واقعیت):** زنجیره تا «شارژ → گیت → پرداخت → دفتر» کار می‌کند، ولی دو بریدگی دارد: (۱) تخفیف/پوشش جدولی وارد دفتر نمی‌شود (`statement.ts:631-665`)؛ (۲) دفتر به‌صورت خودکار وارد دفتر کل (GL) نمی‌شود (`backfill.ts` تنها مسیر تاریخی است). تفصیل در بند ۵٫۲.

#### ج) اتوماسیون تسویه و تطبیق
- **جهانی:** SAP Cash Application با rule engine + AI و electronic bank statements؛ Xero/JAX «auto bank reconciliation» با bank feeds و human-in-the-loop؛ Stripe Balance Summary Report برای reconcile؛ TouchNet Third-Party Payments «automated statements, payments, and reconciliation».
- **آفاق (واقعیت):** `reconciliation/page.tsx` فقط‌خواندنی و داخلی است؛ `ops-health.ts` یافته‌های مشکوک می‌سازد؛ `src/app/api/cron/` تنها `cheque-reminders` مالی دارد؛ **هیچ تطبیق VERIFIED↔ledger↔بانک و هیچ انقضای `expiresAt` وجود ندارد**.

#### د) چندارزی و مالیات
- **جهانی:** NetSuite OneWorld «Adjust for currency, taxation and legal compliance differences»؛ Zuora «multiple currencies» و e-invoicing/tax compliance؛ Stripe «multi-currency pricing» و Stripe Tax؛ SAP/Zuora الزامات مالیاتی الکترونیکی.
- **آفاق (واقعیت):** شهریهٔ دانشجو **تک‌ارزیِ ریال**، بدون مالیات بر صورتحساب شهریه است؛ به‌درستی با بوم ایران همخوان است. بااین‌حال جدول `financial_vat_entries` و گزارش `vat-report` برای کسب‌وکارهای پیمانکاری/عمومی وجود دارد (`src/lib/finance-base/entities.ts:201-216`). بنابراین «فقدان multi-currency» برای شهریه داخلی **نباید به‌عنوان شکاف P0 تلقی شود**؛ تنها در صورت پذیرش دانشجوی بین‌الملل (P2) مطرح است.

#### هـ) دفتر دوطرفه و کنترل داخلی
- **جهانی:** SAP Universal Journal تک‌منبع حسابداری؛ NetSuite «complete audit trail visibility» و «segregation of duties»؛ GAO Green Book جدایی وظایف و مستندسازی تراکنش‌ها را اصل می‌داند.
- **آفاق (واقعیت):** نقاط قوت قابل‌توجه: قواعد نگاشت ۲۰ نوع (`accounting/rules.ts`)، سند متوازن/idempotent (`posting.ts:286`)، دورهٔ بسته (`periodStatus`)، برگشتی با جدایی وظایف (`actions/ledger.ts:238-246`)، ردپای هشزنجیره‌ای (`src/lib/audit-writer.ts`). شکاف: نوشته‌های جاری دفتر بهGL پست نمی‌شوند؛ `payment_transactions.ledgerTxnId` فاقد FK است (`schema.ts:3872`)؛ قفل دورهٔ مالی متصل نیست.

#### و) Self-service پرداخت دانشجو
- **جهانی:** Oracle SFP «How much? When? Why?» و «Automates 90% of financial aid processes»؛ Stripe Customer Portal بدون کد؛ Ellucian/Workday Self-Service؛ MIT/Harvard SFS و USF Student Self-Service «یک مکان».
- **آفاق (واقعیت):** `PaymentPanel` مبلغ سه‌گانه + پرداخت جزئی + `PaymentHistory` + کارنامه با QR + هشدار سررسید چک. شکاف: بدون «چرا/تا کی» ساختاریافته در سطح بند، بدون تقسیط، بدون رسید قابل دانلود، بدون اعلان فعال و بدون چنددرگاهی. پژوهش Flywire–Edified (۲۰۲۵) نشان می‌دهد ۵۳٪ از ۱٬۰۷۲ دانشجوی نمونه برای روشن شدن وضعیت پرداخت ایمیل زدهاند و ۴۲٪ «ایمنی پرداخت» را مهم‌ترین عامل می‌دانند (محدودیت: نمونهٔ شش مدرسهٔ تجاری اسپانیا/فرانسه و سفارش فروشنده؛ تعمیم قیاسی).

#### ز) پیکربندی بدون کد
- **جهانی:** Zuora «low-code/no-code pricing designer» و Extension Studio؛ Stripe Dashboard=no-code subscriptions/customer portal؛ SAP policy-based collections/dunning.
- **آفاق (واقعیت):** قواعد شهریه، ضرایب، مبالغ موضوعی، تخفیف، بنیاد، وام، کد دوره، مرخصی/انصراف و درگاه‌ها **همگی از UI قابل تعریف‌اند و نرخ‌ها سخت‌کد نیستند** — مزیت رقابتی واقعی. amplitude فقدان «شبیه‌سازی/پیش‌نمایش اثر قبل از انتشار» (effective dating و versioning)، «تأیید دومرحله‌ای برای تغییر تعرفه» و «تست قاعده روی یک دانشجوی نمونه» است (پیش‌نمایش فقط در `previewSpecialTermChargeAction` برای مرخصی/انصراف وجود دارد، `actions/tuition-leave.ts:49`).

#### ح) Credit Notes و بازگشت مالی
- **جهانی:** Stripe Credit Note کاهش/ refund/اعتبار آینده بدون ابطال فاکتور؛ SAP credit memo + رسیدگی به اختلافِ کسریِ وصول (short payment dispute)؛ Xero/QBO refund/credit note.
- **آفاق (واقعیت):** `recordReversalAction` برگشتیِ امن با SoD و سقف دارد، ولی **فقط سه نوع `PAYMENT/CHARGE/POS_PAYMENT`** را می‌پذیرد (`actions/ledger.ts:195`)؛ برگشتیِ آنلاین به درگاه نمی‌رود (فقط ردیف منفی دفتر)، تخفیفِ بعدازشارژ به‌صورت «صفر کردن ردیفTUITION_CHARGE» است (`tuition-engine.ts:461-467`) و نه سند اصلاحی؛ هیچ Credit Note/سند تصحیحی جداگانه وجود ندارد.

#### ط) Partitioning، گزارش‌گیری و حسابرس
- **جهانی:** SAP real-time analytics & cash forecasting؛ NetSuite role-based dashboards + audit trail + financial consolidation؛ Zuora ۴۰۰K invoice/hour.
- **آفاق (واقعیت):** ~۴۰ نوع گزارش مالی، خروجی CSV/XLS/print با مگادیتا و ثبت ممیزی (`reports/actions.ts:956-1060`)، ایندکس `idx_student_ledger_student` و `idx_student_ledger_fin_term` (`schema.ts:1918-1924`)، ماژول خالص ops-health. شکاف: فاقد پارتیشن‌بندی فیزیکی جدول دفتر بر اساس `financialTermId` (با ۶۹۲٬۹۲۷ ردیف تاریخی)، فاقد preserved snapshotِ تعرفه/قاعده در لحظهٔ شارژ (توضیح متنی تنها در `description`)، و سقف ۱۰٬۰۰۰ ردیف در خروجی بدون «export آسینکرون/پارتیشن‌شده» برای حسابرس کل‌دوره.

#### ی) یکپارچگی «تعریف → شارژ → سند»
- **جهانی:** SAP SLcM↔FI-CA و Ellucian/Workday Student↔Finance، سند حسابداری از همان رویداد شارژ/zAmazon به‌صورت اتمیک زاده می‌شود.
- **آفاق (واقعیت):** «تعریف → شارژ» یکپارچه است (resolver واحد + `chargeTermTuition`)؛ «شارژ → کارنامه» تا حد زیادی یکپارچه است (هر دو از `ledger-balance.ts` و همان `computeTermTuition`)؛ ولی «شارژ → سند دوبل» و «تخفیف/پوشش → دفتر» **یکپارچه نیستند** (بند ۵٫۲).

### ۴٫۳ جدول Feature Parity (آفاق در برابر هر نمونه)

**قرارداد وضعیت:** `پیاده‌شده` = قابلیت معادل با عمق قابل مقایسه؛ `جزئی` = بخشی پیاده‌شده یا فقط معادل نزدیک؛ `فقدان` = در کد/مستند یافت نشد. ارزیابی «نمونه‌های جهانی» بر مبنای مستندات رسمی عمومی است، نه آزمون زندهٔ محصولات.

| # | قابلیت / محور | **آفاق** | SAP S/4HANA (AR/SLcM) | Oracle SFP / Fusion | Ellucian Student / Workday Student | NetSuite Education | Xero / QBO | Stripe Billing / Zuora |
|---|---|---|---|---|---|---|---|---|
| 1 | مدل Invoice با چرخهٔ عمر (`draft/open/paid/void`) | **فقدان** (ردیف دفتر + کارنامهٔ محاسبه‌شده) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 2 | تخصیص پرداخت به بند/صورتحساب (Cash Application) | **فقدان** | پیاده‌شده (AI + rules) | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی (auto-match) | پیاده‌شده |
| 3 | قواعد تعرفه پیکربندیپذیر بدون کد (مقطع/رشته/ترم/واحد) | **پیاده‌شده** | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی | جزئی | پیاده‌شده (Zuora 50 مدل) |
| 4 | ضریب/تعدیل دوره‌ای و مبالغ موضوعی | **پیاده‌شده** | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی | جزئی | پیاده‌شده |
| 5 | مرخصی/انصراف/معافیت به فاکتور واقعی | **پیاده‌شده** (`863fa763`) | پیاده‌شده | پیاده‌شده | پیاده‌شده | فقدان | فقدان | فقدان (غیرآموزشی) |
| 6 | گیت مالی وابسته به پرداخت/بدهی | **پیاده‌شده** (۴ سیاست) | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی | فقدان | فقدان |
| 7 | تقسیط (Payment Plan) + یادآوری/دunning خودکار | **فقدان** (اقساط وام فقط متادیتا؛ یادآوری چک فقط) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی (یادآوری) | پیاده‌شده (Smart Retries) |
| 8 | Self-service پرداخت و نمایش «چقدر/تا کی/چرا» | **جزئی** (چقدر ✓، تاکی/چرا جزئی) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 9 | درگاه چندگانه + Failover/Orchestration | **جزئی** (MOCK/ZARINPAL، تک‌انتخاب) | پیاده‌شده | پیاده‌شده | پیاده‌شده (TouchNet/Nelnet) | پیاده‌شده | پیاده‌شده | پیاده‌شده (Zuora 40+) |
| 10 | تطبیق بانکی / bank feeds / dispute | **فقدان** (فقط تشخیص داخلی) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 11 | دفتر دوطرفه، دورهٔ مالی، کدینگ حساب | **پیاده‌شده** (پستینگ لحظه‌ای به GL نشده) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی (Revenue Rec.) |
| 12 | یکپارچگی اتمیک شارژ→سند دوبل (GL) | **فقدان** (فقط backfill/دستی) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 13 | Credit Note / بازگشت مالی امن + SoD | **جزئی** (reversal دفتر ✓، بدون سند اصلاحی/بازپرداخت به درگاه) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 14 | چندارزی و مالیات بر صورتحساب دانشجو | **فقدان** (عمداً تک‌ریال؛ VAT فقط پیمانکاری) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 15 | Idempotency و کنترل تکراری پرداخت | **پیاده‌شده** (callback ۳لایه) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 16 | جدایی وظایف و ردپای ممیزی | **پیاده‌شده** (با استثنای قفل دوره) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی | پیاده‌شده |
| 17 | گزارش‌های مالی/قانونی و خروجی چندفرمته | **پیاده‌شده** (~۴۰ نوع، CSV/XLS/Print، ۱۰K سقف) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده |
| 18 | partitioning/آرشیو و اسنپ‌شات تغییرناپذیر تعرفه | **فقدان** (ایندکس ✓، پارتیشن/snapshopt ✗) | پیاده‌شده | پیاده‌شده | پیاده‌شده | پیاده‌شده | جزئی | پیاده‌شده |

**خلاصهٔ جانبه for آفاق در برابر هر نمونه (استنتاج):**

| نمونه | نزدیک‌ترین همخوانی با آفاق | برجسته‌ترین برتریِ نمونه بر آفاق |
|---|---|---|
| SAP S/4HANA | قواعد تعرفه، تراز دانشجو، گیت مالی، دفتر دوبل | FI-CA/FI-AR، Cash Application، dunning، پستینگ یکپارچه و پشتیبانی از حجم انبوه مطالبات دانشجویی (۴۲ هزار پرونده) |
| Oracle SFP / Fusion | self-service مالی، قواعد پیکربندیپذیر | «How much/When/Why»، تغذیهٔ خودکار ۹۰٪ فرآیند aid، ارتباط plan↔aid↔cashflow |
| Ellucian Student / Workday Student | SIS+Finance یکپارچه (پایگاه مشترک آموزش/مالی) | چرخهٔ کامل Bill→Payment→Refund→GL و self-service بالغ |
| NetSuite Education | کدینگ/اسناد/گزارش و بودجه | OneWorld چندشرکت/چندارزی،budgeting/forecasting، audit trail یکپارچه |
| Xero / QBO | invoice+\u200fPay Now، سادگی عملیاتی | Auto bank reconciliation و payment matching خودکار (۶ ساعت/هفته صرفه‌جویی ادعایی Xero) |
| Stripe Billing / Zuora | Idempotency، reversal امن، pricing بدون کد | Invoice lifecycle، Smart Retries، Credit Note، ۴۰+ gateway، مقیاس ۴۰۰K invoice/hour |

---

## 5. شکاف‌ها و پیشنهادهای محصولی (P0 / P1 / P2)

### ۵٫۱ جدول شکاف‌ها و پیشنهادها

#### لایهٔ P0 — یکپارچگی مالی و پاسخگویی (باید-رفع)

| # | شکاف (واقعیتِ کد) | توجیه کسب‌وکار دانشگاهی | پیشنهاد محصولی | محدودیت بومی / مرجع جهانی |
|---|---|---|---|---|
| **P0-1** | نبود Invoice/Snapshot و تخصیص پرداخت؛ `student_ledger` تنها ردیف تراکنش است (`schema.ts:1883`)؛ شارژ قبلی به‌جای سند اصلاحی «بروزرسانی» می‌شود (`tuition-engine.ts:474-477`) | ۴۲ هزار پرونده و صدها هزار ردیف، پاسخ به اعتراض «چرا فلان ترم بدهکار است» و ممیزی دیوان محاسبات بدون سند تغییرناپذیر دشوار است | معرفی `finance_invoices` (وضعیت `DRAFT/ISSUED/PARTIAL/PAID/VOID/CREDITED`، `due_date_jalali`، `rule_snapshot_json`) + `invoice_lines` + `payment_allocations`؛ نگه‌داشت `student_ledger` به‌عنوان دفتر مرجع و تولید همزمان | ریال، کد ترم جلالی، حفظ ۲۰ نوع legacy در دفتر؛ [Stripe Invoicing](https://docs.stripe.com/invoicing/overview)، [SAP AR](https://www.sap.cn/products/financial-management/accounts-receivable-automation.html) |
| **P0-2** | چهار محاسبهٔ مانده/تعدیل و گسست از GL: `statement.ts:706-739` (سقف زمان نمایش)، `list-students.ts:392-489`، `enrollment-payment-policy.ts:189-239`، `ledger-balance.ts`؛ و `postLedgerRow` تنها توسط `backfill.ts:618` و اسناد دستی خوانده می‌شود | واگرایی «کارتابل ≠ کارنامه ≠ گیت ≠ ترازنامه» ریسک مسدودسازی نابجای انتخاب واحد و خطای صورت‌های مالی را بالا می‌برد | استخراج «سرویس تراز واحد» (pure + DB adapter) با قرارداد صریح سقف تخفیف/پوشش؛ فراخوانی `postLedgerRow` **درون همان تراکنش** برای هر درج/ویدی `student_ledger` (با feature flag محدود به ردیف‌هایnew و backfill تدریجی)؛ تست هم‌ارزی ۴ مصرف‌کننده | `gl_periods` بسته را محترم بشمارد؛ [GAO Green Book](https://www.gao.gov/products/gao-14-704g)، [SAP Universal Journal] |
| **P0-3** | `payment_transactions.ledgerTxnId` فاقد FK (`schema.ts:3872`)؛ `expiresAt` بدون job؛ `reconciliation/page.tsx` فقط‌خواندنی و مبتنی بر انواع قدیمی (خط ۹۳)؛ بدون تطبیق بانکی | پرداختِ تأییدشده بدون دفتر (یا دوبار دفتر)، و تراکنش‌های معلقِ فراموش‌شده، زیان مستقیم و بی‌اعتمادی دانشجو |job مغایرتگیری (`VERIFIED ↔ student_ledger ↔ bank/گزارش درگاه`) + انقضای `INITIATED/REDIRECTED` + FK additive و backfill ردیف‌های یتیم + اصلاح چک `reconciliation` به `DEBT_LEDGER_TYPES` | اتصال بانکی از طریق reporting درگاه/شاپرک یا import فیش؛ [OWASP A08](https://owasp.org/Top10/)، [Stripe Balance Report](https://docs.stripe.com/reports/balance) |
| **P0-4** | قفل دورهٔ مالی `assertEntryAllowed()` به اکشن‌ها وصل نشده؛ دو مفهوم دوره (`accounting_periods` و `gl_periods`) | ادعای «قفل دوره» در UI در حالی که ثبت خارج از پنجره ممکن است = شکست کنترل داخلی و ریسک حسابرس | وصل گیت به نقطهٔ مشترک `writeLedgerRow` و تمام مسیرهای شارژ/پرداخت/POS/تخفیف؛ یکپارچه‌سازی with `gl_periods`؛ تست «ثبت در دورهٔ بسته رد شود» | پنجره‌های جلالی و اعلان زودهنگام به کارشناس؛ [NetSuite audit trail](https://www.netsuite.com/portal/industries/education.shtml) |
| **P0-5** | وضعیت مرخصی/انصراف از `statusTitle` با `includes()` استنتاج می‌شود (`leave-tuition-charge.ts:62-65`)؛ فاقد نسخه‌بندی فرمول | یک تغییر عنوان در سامانهٔ سما یا املای جدید، صدور فاکتور را بی‌صدا خاموش/نادرست می‌کند | ستون وضعیت ساختاریافته (`LEAVE/WITHDRAWAL/NORMAL`) در `student_term_states` + نگاشت صریح از سما + ذخیرهٔ `formula_version` در توضیح/سند | همراستاسازی با `sama-sync`؛ [Ellucian Student](https://www.ellucian.com/products/ellucian-student) (رویدادهای آکادمیک←مالی) |

#### لایهٔ P1 — تجربه، تابآوری و اتوماسیون

| # | شکاف | پیشنهاد محصولی | محدودیت بومی / مرجع |
|---|---|---|---|
| **P1-1** | پرتال دانشجو فاقد «روایت مالی» و «گام بعدی» (`PaymentPanel.tsx:88-104`) | صفحهٔ «صورتحساب من»: فهرست invoiceها با بندها، مهلت جلالی، وضعیت قفل+مبلغ دقیق+دکمهٔ پرداخت همان مبلغ، رسید قابل چاپ/QR | [Oracle SFP «How much? When? Why?»](https://www.oracle.com/industries/government/education/higher-education/student-financial-planning/)؛ Flywire ۲۰۲۵ |
| **P1-2** | تقسیط شهریه وجود ندارد؛ فقط پرداخت جزئی لحظه‌ای | موتور Payment Plan: الگوی قسطی (تعداد، فواصل جلالی، مبلغ)، اتصال به گیتِ «حداقل پرداخت‌شده»، یادآوری PIAM/ایمیل و Smart Retry | آیین‌نامه‌های مقطع/سقف واحد؛ [Nelnet Campus Commerce](https://campuscommerce.com/)، [Stripe Smart Retries](https://docs.stripe.com/billing) |
| **P1-3** | تک‌درگاهی (`MOCK`/`ZARINPAL`) و انتخاب تک‌ردیفی (`payment-gateway.ts:441-446,507-520`) | لایهٔ Gateway Orchestrator با adapter بانک ملت/پارسیان/سامان، Failover و^{-} health-check، Idempotency Key صریح و Expiry Job | شاپرک/PCI DSS، تفکیک merchant per university؛ [Zuora 40+ gateways](https://www.zuora.com/products/billing-software/) |
| **P1-4** | Credit Note / بازگشت آنلاین تکمیل نیست (`actions/ledger.ts:195`) | سند «تصحیح/برگشت مالی» با علت، پیوند به ردیف اصل، مسیر بازپرداخت به درگاه و تخصیص مجدد بهInvoice | مقررات بازگشت وجه وزارت علوم، SoD؛ [Stripe Credit Notes](https://docs.stripe.com/invoicing/overview) |
| **P1-5** | `reconciliation` قدیمی و فقط‌خواندنی؛ `/admin/finance` فاقد «صفحهٔ قواعد فعال دانشجو» | گسترش تطبیق به `TUITION_CHARGE` + نمایش «قواعد و مهلت‌های فعال من» به دانشجو و «دلیل قفل» به کارشناس | [GAO Green Book](https://www.gao.gov/products/gao-14-704g)، [FERPA](https://studentprivacy.ed.gov/ferpa) |
| **P1-6** | قاعدهٔ تغییر تعرفه بدون شبیه‌سازی/تأیید دوم و بدون effective-dating در سطح نسخه | «شبیه‌ساز شهریه» (what-if روی ۱۰ دانشجو/یک ترم) + انتشار مرحلهای با تأیید دوم و نسخه‌بندی قاعده | حفظ رفتار فعلی ۴۲ هزار پرونده؛ [Zuora low-code pricing](https://www.zuora.com/products/billing-software/) |

#### لایهٔ P2 — مقیاس، آرشیو و قابلیت‌های پیشرفته

| # | شکاف | پیشنهاد محصولی | محدودیت بومی / مرجع |
|---|---|---|---|
| **P2-1** | بدون پارتیشن‌بندی فیزیکی دفتر (۶۹۲٬۹۲۷ ردیف طبق کامنت `backfill.ts:8`) و export محدود به ۱۰٬۰۰۰ ردیف | پارتیشن‌بندی `student_ledger` بر اساس `financialTermId`/سال مالی + خروجی آسینکرون/پارتیشن‌شده برای حسابرس | [Zuora 400K invoice/hour](https://www.zuora.com/products/billing-software/) |
| **P2-2** | پشتیبانی از پرداخت‌کنندهٔ ثالث (بنیاد/سازمان دولتی) به‌صورت جدولی و واریز، نه eBill جداگانه | eBill و تسویهٔthird-party با رسید و مغایرتگیری خودکار | [TouchNet Third-Party Payments](https://www.touchnet.com/student-finance/third-party-payments) |
| **P2-3** | تک‌ارزی ریال | Adapter ارزی/حوالهٔ بینالمللی (مشروط به پذیرش دانشجوی خارجی) | نرخ ارز رسمی بانک مرکزی، مقررات ارزی؛ [Flywire](https://www.flywire.com/) |
| **P2-4** | فقدان «لاگ افشا» به معنای FERPA برای کارنامه و مدرک مالی | ثبت هدف افشا/دریافت‌کننده/زمان در ممیزی کارنامهٔ QR | [FERPA §99.32](https://studentprivacy.ed.gov/ferpa) |
| **P2-5** | پاکسازی artifact اسکیما (`financial_clearances.UNIQUE` در `schema.ts:1941`) و به‌روزرسانی مستندات «قفل دوره» | حذف ستون sistemas باقی‌مانده و هم‌راستاسازی متن UI With واقعیت اجرا | — |

### ۵٫۲ تشریح سه شکاف ساختاری کلیدی

**الف) چرا «تعریف → شارژ → سند» فعلاً بسته نیست؟**
`chargeTermTuition` ردیف `student_ledger` می‌نویسد (`tuition-engine.ts:480-487`)؛ `recordLedgerAction` و `callback` نیز چنین می‌کنند (`actions/ledger.ts:48-67`، `callback/route.ts:201-216`). در مقابل، `postLedgerRow` (`accounting/posting.ts:468-575`) **تنها** از `backfill.ts:618` و مسیرهای دستی حسابداری فراخوانی می‌شود. یعنی ردیف‌های جدید تا زمان اجرای دوبارهٔ بازسازی، در دفتر کل (`gl_vouchers`) حضور ندارند. این مسأله به‌خصوص برای «بستن دورهٔ مالی ماهانه» و «ترازنامهٔ لحظه‌ای» حیاتی است.

**ب) چرا چهار محاسبهٔ ماندهrisk واگرایی دارد؟**
- `ledgerBalance()` (`ledger-balance.ts:98-109`) Collect تمام ردیف‌های بدهی و اعتبار را بدون سقف جمع می‌زند؛ مبنای گیت و policy است.
- `statement.ts:706-739` تخفیف/پوششِ جدولی را **پس از جمع** تا سقف شهریهٔ ترم محدود می‌کند و «پوششِ واریز واقعی» را مستثنا می‌سازد.
- `list-students.ts:392-489` تعدیلات تخفیف/پوشش را با `computeTermAdjustments` جداگانه محاسبه و از ماندهٔ SQL کم می‌کند.
- `enrollment-payment-policy.ts:204-239` «پرداختیِ ترم» را صرفاً مجموع `CREDIT_LEDGER_TYPES` می‌داند و `fixedPaid` را با شهریهٔ ثابت مقایسه می‌کند.
نتیجه: در حضور تخفیف/پوششِ بیش از شهریه یا انواع میراثی، اعدادِ نمایشی و گیت الزاماً یکسان نیستند. پیشنهاد P0-2 این چهار مسیر را به یک سرویسِ قرارداد واحد ملزم می‌کند، نه حذفِ منطقِ هرکدام.

**ج) چرا «صورتحساب» کلیدِ رفعِ تجربهٔ دانشجو است؟**
بدون Invoice و `payment_allocations`، نه «رسیدِ پرداختِ بندِ مشخص» ممکن است، نه «مهلت پرداخت»، نه «سند اصلاحی/credit note» و نه «تقسیط با برچسب قسط». قابلیت‌هایی چون Smart Retries و dunning در Stripe/Zuora/SAP دقیقاً بر روی همان موجودیت Invoice ساخته شدهاند ([Stripe Invoicing](https://docs.stripe.com/invoicing/overview)، [Zuora Billing](https://www.zuora.com/products/billing-software/)).

### ۵٫۳ توالی پیشنهادی (وابستگیها)

```mermaid
flowchart LR
    P0A["P0-3 FK + Job مغایرت + انقضای تراکنش"] --> P0B["P0-1 Invoice / Lines / Allocations"]
    P0B --> P0C["P0-2 سرویس تراز واحد + پستینگ اتمیک GL"]
    P0C --> P0D["P0-4 اتصال قفل دوره به نقطهٔ مشترک نوشتن"]
    P0B --> P1A["P1-1 روایت مالی دانشجو"]
    P1A --> P1B["P1-2 تقسیط + یادآوری"]
    P0A --> P1C["P1-3 Gateway Orchestrator"]
    P0B --> P1D["P1-4 Credit Note / بازپرداخت"]
    P0C --> P2A["P2-1 Partitioning + Export حسابرس"]
```

### ۵٫۴ معیارهای پذیرش محصولی (Acceptance Criteria)

| شکاف | معیار قابل سنجش |
|---|---|
| P0-1 | برای ۱۰۰٪ شارژهایnew، شمارهٔ Invoice و Snapshot قاعقه در لحظهٔ صدور قابل بازیابی است؛ جمع `allocations` هر پرداخت برابر مبلغ دفتر است. |
| P0-2 | در نمونهٔ ۱٬۰۰۰ دانشجوی دارای تخفیف/پوشش/وام، چهار مقدار «کارتابل، کارنامه، گیت، دفتر کل» با اختلاف صفر (یا با اختلاف مستند و توضیحدادهشده) برابرند. |
| P0-3 | تعداد ردیف `VERIFIED` بدون `ledgerTxnId` و تعداد تراکنش‌های `REDIRECTED` older than `expiresAt` به صفر میرسد و هر دو درjob روزانه گزارش میشوند. |
| P0-4 | تست «ثبت مالی در دورهٔ قفلشده» در تمام مسیرها (فیش، شارژ، POS، پرداخت آنلاین، تخفیف) رد شود. |
| P1-1 | دانشجو در یک صفحه، مبلغ قابل پرداخت، مهلت جلالی، علت قفل و دکمهٔ پرداخت همان مبلغ را بدون مراجعه به کارشناس ببیند. |

---

## 6. منابع و شواهد

### ۶٫۱ منابع خارجی (راستیآزماییشده)

**ERP / SIS دانشگاهی**
1. SAP, *Accounts Receivable Automation for SAP S/4HANA Cloud* — https://www.sap.cn/products/financial-management/accounts-receivable-automation.html
2. Oracle, *Oracle Student Financial Planning* — https://www.oracle.com/industries/government/education/higher-education/student-financial-planning/
3. Ellucian, *Ellucian Student* (Banner SaaS / Student Financial Success naming) — https://www.ellucian.com/products/ellucian-student
4. Workday, *Workday Student* — https://www.workday.com/en-us/products/student.html
5. NetSuite, *Educational Organizations* — https://www.netsuite.com/portal/industries/education.shtml
6. TouchNet, *Student Finance (Bill+Payment, Payment Center, Third-Party Payments)* — https://www.touchnet.com/student-finance
7. Nelnet Campus Commerce — https://campuscommerce.com/ ; Flywire — https://www.flywire.com/
8. SpikHA, *SAP FI-CA and SLCM for Universities* (ثانویه، توضیح معماری SLcM↔FI-CA) — https://spikha.com/en/blog/sap-fi-ca-and-slcm-for-universities

**حسابداری و صورتحساب مدرن**
9. Xero, *Accounting Software* — https://www.xero.com/us/accounting-software/
10. Intuit, *QuickBooks Online Invoicing* — https://quickbooks.intuit.com/accounting/invoicing/
11. Stripe, *Billing* — https://docs.stripe.com/billing ; *How invoicing works* — https://docs.stripe.com/invoicing/overview ; *Idempotent requests* — https://docs.stripe.com/api/idempotent_requests ; *Balance summary report* — https://docs.stripe.com/reports/balance
12. Zuora, *Billing Software* — https://www.zuora.com/products/billing-software/

**حاکمیت، امنیت و پژوهش**
13. GAO, *Green Book (GAO-14-704G)* — https://www.gao.gov/products/gao-14-704g
14. U.S. Dept. of Education, *FERPA* — https://studentprivacy.ed.gov/ferpa
15. PCI SSC, *PCI DSS v4.0.1* — https://www.pcisecuritystandards.org/document_library/
16. OWASP, *Top 10:2025* — https://owasp.org/Top10/
17. Flywire & Edified (2025), *International Student Payment Research Report 2025* — https://www.flywire.com/resources/international-student-payment-research-2025-spain-france
18. MIT Student Financial Services — https://sfs.mit.edu/ ; Harvard SFS — https://sfs.harvard.edu/ ; USF Student Self-Service — https://www.usf.edu/registrar/register/studentself-service.aspx
19. منبع داخلی مکمل: `afagh-edu-finance-research-report.md` (فصل ۲ و ضمیمهٔ دوم، ۲۰۲۶-۱۲-۲۱) — استفاده به‌عنوان زمینه، با بازراستیآزمایی ادعاها در کد فعلی.

### ۶٫۲ شاخص فایل‌های کد مرجع

| فایل | نقش در این گزارش |
|---|---|
| `afagh-next/src/lib/ledger-balance.ts` | تراز کانونی، ۲۰ نوع تراکنش، قرارداد علامت |
| `afagh-next/src/lib/tuition-resolver.ts`, `tuition-rules.ts`, `tuition-engine.ts` | resolver اختصاصیت، ضریب، موضوعی، شارژ اتمیک/idempotent |
| `afagh-next/src/lib/leave-tuition.ts`, `leave-tuition-charge.ts` | فرمول و صدور فاکتور مرخصی/انصراف |
| `afagh-next/src/lib/enrollment-financial-gate.ts`, `enrollment-payment-policy.ts` | گیت و چهار سیاست قفل مالی |
| `afagh-next/src/lib/payment-gateway.ts`, `src/app/api/payment/**` | adapterها، اعتبارسنجی سرور، idempotency callback |
| `afagh-next/src/app/admin/finance/actions/{ledger,discounts,loans,sponsorships,cheques,tuition-leave}.ts` | اکشن‌های مالی و برگشتی با SoD |
| `afagh-next/src/app/admin/finance/reconciliation/page.tsx`, `src/lib/finance-reports/ops-health.ts` | تشخیص مغایرت و سلامت مالی |
| `afagh-next/src/lib/finance-rules/statement.ts`, `src/lib/finance-engine/{statement,list-students,student-detail}.ts` | محاسبهٔ کارنامه و کارتابل |
| `afagh-next/src/lib/accounting/{posting,accounts,rules,backfill}.ts`, `src/app/admin/accounting/*` | دفتر کل دوبل و بازسازی |
| `afagh-next/src/lib/finance-time-control.ts`, `src/app/admin/finance/time-control/*` | قفل دورهٔ مالی (نمایشی) |
| `afagh-next/src/db/schema.ts`, `schema-welfare.ts` | اسکیمای ۲۰ نوع دفتر، پرداخت، قواعد،GL و صندوق رفاه |
| `afagh-next/src/app/student/finance/*`, `src/lib/finance-approval.ts` | self-service، پنل پرداخت، کارنامهٔ تأییدشده |

### ۶٫۳ محدودیتها و اقلام باز

- ارزیابی بیرونی بر مبنای مستندات رسمی عمومی است؛ آزمون زندهٔ محصولات فروشندگان در محدودهٔ این مأموریت نبود.
- شمار ردیف‌های واقعی `student_ledger`، تراکنش‌های یتیم و تراکنش‌های منقضی، اندازهگیری نشد؛ اعداد ۳۴۳هزار و ۶۹۲٬۹۲۷ از کامنت‌های کد نقل شدهاند (`schema.ts:1923`، `backfill.ts:8`).
- وضعیت «اتصال `assertEntryAllowed` به اکشن‌ها» و «عدم فراخوانی `postLedgerRow` در مسیرهای جاری» بر مبنای جست‌وجوی سراسری در `src/` در HEAD `863fa763` است؛ پیش از اجرای P0-2/P0-4 باید با تیم بک‌اند و دادهٔ عملیاتی تطبیق شود.
- تقسیم‌بندی P0/P1/P2، داوری محصولی است (استنتاج) و جایگزین اولویتبندی مهندسی/امنیتی تیم معماری و QA نیست.
