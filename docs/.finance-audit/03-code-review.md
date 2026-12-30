# بررسی سطح کد ماژول مالی سامانه آفاق (Backend + Frontend)

**بازبین:**寇豆码 (Kou) · Software Engineer — تیم `software-afagh-finance-audit`
**مبنا:** ریپو `D:\farzi\git\afagh`، FINAL، `HEAD=863fa763` (`feat(finance): connect leave/withdrawal formula to real invoice issuance`)
**دامنه:** `afagh-next/src/app/admin/finance/{actions,desk,student/[id],reports,rules,coefficients,subject-fees,payments}`، `src/app/admin/accounting/*`، `src/app/api/payment/*`، `src/app/api/admin/finance/*`، `src/lib/leave-tuition-charge.ts`، `src/lib/leave-tuition.ts`، `src/lib/tuition-engine.ts`، `src/lib/finance-engine/*`، `src/lib/ledger-balance.ts`، `src/app/admin/reports/r-finance*.ts`، `src/app/admin/finance/reports/legacy-financial.ts`
**روش:** خواندن ایستا و ردیابی جریان داده از صفحه → اکشن → کتابخانه → دیتابیس → گزارش؛ **هیچ تغییری در `src/` انجام نشده است.**

---

## ۱. خلاصه اجرایی

| شدت | تعداد | مهم‌ترین نمونه |
|---|---:|---|
| Critical | ۱ | کرش کامل رندر صفحهٔ پرونده و میزکار مالی به‌علت Line TDZ |
| High | ۷ | انصراف بدون قاعده → شارژ کامل شهریه؛ نشت مرجع بین‌دانشگاهی؛ سقف اثر مالی ناقص |
| Medium | ۱۴ | Race condition، نبود CSRF، برش خاموش ۵۰۰۰ ردیف، مغایرت پیش‌نمایش/صدور |
| Low | ۸ | رنگ‌بندی معکوس بدهی، فرمول‌خوانی CSV، همپوشانی گارد ایموجی/`!important` |
| **جمع** | **۳۰** | **حداقل ۱۵ یافتهٔ مشخص با شاهد کد واقعی تأمین شد** |

**۵ یافتهٔ برتر:**
1. **Critical** — `FinanceStudentClient.tsx:119` در برابر `:122`: `discountTypeId` پیش از تعریف `useState` خوانده می‌شود → `ReferenceError` هنگام رندر هر دو صفحهٔ اصلی مالی.
2. **High** — `leave-tuition-charge.ts:54-65` فقط `statusTitle` را می‌خواند؛ `student-detail.ts:188` از `normalizedStatusTitle`/`sourceStatusTitle` بهره می‌برد → ترم مهاجرتی مرخصی/انصراف شناسایی نشده و شهریه عادی کامل شارژ می‌شود.
3. **High** — `tuition-engine.ts:410` + `leave-tuition-charge.ts:120`: «انصراف بدون قاعده» به `null` برمی‌گردد و جریان به شارژ عادی سقوط می‌کند، خلاف قرارداد مستند «بدون برداشت خودکار».
4. **High** — `discounts.ts:26` و `sponsorships.ts:108`: سقف اثر مالی فقط `TUITION_CHARGE`/`CHARGE` را جمع می‌زند و `TUITION_FIXED`/`TUITION_VARIABLE` را نادیده می‌گیرد → رد ناعادلانهٔ تخفیف/پوشش ثابت برای دانشجویان legacy.
5. **High** — `leave-tuition-charge.ts:191-199` + `tuition-leave.ts:74-87`: پیش‌نمایش فاکتور گیت معافیت کد دوره ندارد، ولی صدور مبلغ را «0» می‌نویسد؛ هم‌زمان `appendAudit` مبلغ محاسبه‌شدهٔ غیرصفر را لاگ می‌کند.

**ارزیابی کلی:** لایهٔ اکشن‌ها از نظر گارد نقش، `assertServerActionOrigin`، تفکیک وظایف و `safeRials` تا حد قابل‌قبولی سخت‌گیری شده است، اما **(الف)** یک باگ بحرانی TDZ در کامپوننت مرکزی پروندهٔ مالی، **(ب)** شکاف‌های جدی در اتصال تازهٔ فرمول مرخصی/انصراف به فاکتور، **(ج)** ناهمخوانی واژگان انواع تراکنش میان سقف مالی/گزارش‌ها و **(د)** نبود مرز دانشگاه در چند مسیر خواندن/تأیید دستی، از مهم‌ترین ریسک‌های این HEAD هستند.

---

## ۲. جدول یافته‌ها

| # | فایل:خط | شدت | خلاصهٔ مشکل | اثر واقعی | پیشنهاد اصلاح |
|---:|---|---|---|---|---|
| C1 | `src/app/admin/finance/student/[id]/FinanceStudentClient.tsx:119` ↔ `:122` | **Critical** | `selectedType` با `discountTypeId` پیش از اعلان `const [discountTypeId, …]` در همان محدوده اجرا می‌شود (TDZ) | `ReferenceError: Cannot access 'discountTypeId' before initialization` → '/admin/finance/student/[id]' و `/admin/finance/desk?student=…` کاملاً کرش می‌کنند (با Node تأیید شد) | انتقال خط ۱۲۲–۱۲۴ بالای خط ۱۱۹ (پس از بقیهٔ `useState`ها) |
| H1 | `src/lib/leave-tuition-charge.ts:54-65` ↔ `src/lib/finance-engine/student-detail.ts:179-190` | **High** | تشخیص وضعیت ویژه فقط از `statusTitle`؛ کارنامه از `statusTitle \|\| normalizedStatusTitle \|\| sourceStatusTitle` استفاده می‌کند | ترم‌های مهاجرتی که وضعیت مرخصی/انصرافشان فقط در `normalizedStatusTitle`/`sourceStatusTitle` است، «عادی» تلقی شده و شهریهٔ کامل شارژ می‌شود، در حالی‌که کارنام وضعیت مرخصی/انصراف نشان می‌دهد | همان first-non-empty fallback را در `resolveSpecialTermCharge` به‌کار ببرید (یا از تابع مشترک بخوانید) |
| H2 | `src/lib/tuition-engine.ts:409-413` + `src/lib/leave-tuition-charge.ts:113-120` | **High** | `resolveSpecialTermCharge` برای «انصراف بدون قاعده» `null` برمی‌گردد؛ `chargeTermTuition` `null` را با «وضعیت عادی» اشتباه گرفته و به `computeTermTuition` سقوط می‌کند | نقض صریح قرارداد مستند (`leave-tuition.ts:162-163`، `leave-tuition-charge.ts:32`): برای انصراف بدون قاعده شهریهٔ عادی (شامل ثابت) شارژ می‌شود | تابعی جدا برای «آیا وضعیت ویژه دارد؟» بسازید و در `chargeTermTuition` وقتی وضعیت انصراف/مرخصی هست و `special === null`، زود برگردد (`charged: 0`) |
| H3 | `src/app/admin/finance/actions/discounts.ts:26` + `src/app/admin/finance/actions/sponsorships.ts:108` | **High** | `discountSponsorshipCapTx` و سقف پوشش، «شهریهٔ شارژشده» را فقط از `IN ('TUITION_CHARGE','CHARGE')` جمع می‌زنند | واژگان کانونی `DEBT_LEDGER_TYPES` شامل `TUITION_FIXED` و `TUITION_VARIABLE` هم هست؛ برای دانشجویان legacy با شهریهٔ `TUITION_FIXED`/`TUITION_VARIABLE`، `charges=0` شده و هر تخفیف/پوشش ثابت با خطای «سقف اثر مالی … ۰ ریال» رد می‌شود | از `ledgerTypesCsv(DEBT_LEDGER_TYPES)` (با فیلتر `amount > 0`) برای محاسبهٔ سقف استفاده کنید |
| H4 | `src/lib/leave-tuition-charge.ts:191-199,241-250` + `src/app/admin/finance/actions/tuition-leave.ts:74-87` + `FinanceStudentClient.tsx:703,710-715` | **High** | پیش‌نمایش فاقد گیت معافیت کد دوره است؛ مسیر صدور ردیف موجود را به `amount:'0'` تغییر می‌دهد ولی `appendAudit` با متغیر `amount` (غیرصفر) نوشته می‌شود و اکشن `ok:true` برمی‌گرداند | کارشناس مبلغی را پیش‌نمایش می‌بیند که صادر نمی‌شود؛ لاگ حسابرسی با دفتر مغایرت دارد؛ پیام «فاکتور صادر شد» برای مبلغ صفر گیج‌کننده است | گیت معافیت را به `resolveSpecialTermCharge` منتقل کنید تا Preview و Charge یکسان شوند؛ در مسیر معاف `auditDetails.amount = 0` و پیام صریح «معاف از شهریه» برگردانید |
| H5 | `src/app/admin/finance/payments/actions.ts:36-42,84-98` | **High** | `verifyPaymentManually` و `cancelPayment` ردیف `payment_transactions` را فقط با `id` پیدا می‌کنند؛ `ADMIN_GUARD` مرز دانشگاه ندارد و تأیید دستی `appendAudit` هم ندارد | کارشناس مالی یک دانشگاه می‌تواند تراکنش دانشگاه دیگر را دستی تأیید/ابطال و در دفتر آن دانشگاه اعتبار ثبت کند؛ تأیید دستی در `audit_logs` ردیابی‌ناپذیر است | `eq(payment_transactions.universityId, c.universityId)` را به `WHERE` هر دو اکشن اضافه و `appendAudit('FINANCE_PAYMENT_MANUAL_VERIFIED')` ثبت کنید |
| H6 | `src/lib/finance-engine/student-detail.ts:125-130,165-175` | **High** | با وجود `opts.universityId` (فقط روی ردیف دانشجو اعمال شده)، کوئری‌های `academic_terms`، `tuition_discount_types`، `tuition_sponsors`، `loan_products` فاقد فیلتر دانشگاه‌اند | فهرست ترم‌ها و تعاریف تخفیف/بنیاد/وام سایر مؤسسات در صفحهٔ پروندهٔ مالی و selectها نشت می‌کند و امکان انتخاب مرجع بیگانه فراهم می‌شود | `uniScopeOf`/`or(eq(universityId, opts.universityId), isNull(...))` را به هر چهار کوئری اضافه کنید |
| H7 | `src/app/api/admin/finance/reports/student-statement/route.ts:45-52` | **High** | خواندن دفتر با `limit(5000)` و سپس محاسبهٔ `balance = ledgerBalance(ledgerRows)` و `byTermType` روی همان ردیف‌های برش‌خورده | برای دانشجویان پرتراکنش، `balance` برگشتی با `totals.balance` (از `getStudentFinance` بدون برش) و ستون‌های تفکیک سما ناهمخوان می‌شود؛ خطا/هشداری به کاربر نمایش داده نمی‌شود | حذف برش یا تجمیع SQL (`GROUP BY`) و مقایسه با `totals.balance`؛ در صورت برش، پرچم `truncated: true` برگردانید |
| M1 | `src/app/admin/finance/actions/discounts.ts:78-83` + `src/app/admin/finance/actions/sponsorships.ts:107-117` | **Medium** | بررسی سقف اثر مالی (خواندن جمع دفتر + تخفیف/پوشش‌های تأییدشده) بدون قفل سطری روی ردیف‌های جمعی انجام می‌شود (TOCTOU) | دو تأیید همزمان می‌توانند هر دو از سقف بگذرند و جمع تخفیف/پوشش ثابت از شهریهٔ شارژشده فراتر رود | خواندن aggregates داخل همان تراکنش با `SELECT … FOR UPDATE` روی ردیف دفتر/قفل مشترک دانشجو-ترم، یا قفل advisory |
| M2 | `src/app/admin/finance/actions/ledger.ts:313-321` ↔ `src/db/schema.ts:1931` | **Medium** | `chargeByFormulaAction` مستقیماً `INSERT … TUITION_CHARGE` می‌کند بدون upsert/`FOR UPDATE`، در حالی‌که ایندکس یکتای جزئی `uq_student_ledger_tuition_charge(studentId, termId, TUITION_CHARGE)` وجود دارد | تکرار شارژ فرمولی با خطای خام `duplicate key value violates unique constraint` به کاربر نمایش داده می‌شود؛ نمی‌تواند فاکتور مرخصی/انصراف موجود را به‌روزرسانی کند (برخلاف `chargeTermTuition`) | الگوی `chargeTermTuition` (`tuition-engine.ts:442-509`) را کپی کنید: `FOR UPDATE` + upsert + بازیابی رقابت 23505 |
| M3 | `src/app/admin/finance/actions/tuition-leave.ts:20-43` | **Medium** | تنها اکشن تغییردهندهٔ مالی بدون `assertServerActionOrigin()` (preview و charge در همان فایل آن را دارند) | درخواست cross-site می‌تواند قواعد سراسری شهریهٔ مرخصی/انصراف (`TUITION_LEAVE_RULE`, `TUITION_WITHDRAWAL_RULES`) را تغییر دهد | `const og = await assertServerActionOrigin(); if (!og.ok) return { ok: false, error: og.error };` در ابتدای اکشن |
| M4 | `src/app/api/payment/callback/route.ts:96-104` | **Medium** | شاخهٔ لغو، وضعیت را با `WHERE id = …` و بدون قفل/گارد وضعیت به `CANCELLED` می‌نویسد (برخلاف شاخهٔ تأیید که `FOR UPDATE` و `status === 'VERIFIED'` دارد) | یک callback دیررس `NOK` می‌تواند همزمان با تأیید موفق، وضعیت تراکنش وصول‌شده را `CANCELLED` کند یا برعکس؛ ناسازگاری دفتر و وضعیت درگاه | `.where(and(eq(id), ne(status, 'VERIFIED')))`, یا همان قفل `FOR UPDATE` و بررسی وضعیت داخل تراکنش |
| M5 | `src/app/api/payment/_lib/amount.ts:188-198` | **Medium** | خواندن دفتر با `limit(5000)` پیش از `paidForTerm` و `ledgerBalance(previousRows)` | برش خاموش برای دانشجویان پرتراکنش → مبلغ شهریهٔ ثابت/علی‌الحساب/ماندهٔ معوقهٔ نادرست محاسبه و از کلاینت قابل پرداخت می‌شود | تجمیع بانکی (`SUM`) یا حذف برش؛ در صورت برش، محاسبه را رد کنید (fail-closed) |
| M6 | `src/app/admin/finance/desk/actions.ts:44-68` + `src/app/admin/finance/desk/page.tsx:114-135` | **Medium** | `needle` با `toEnDigits` نرمال می‌شود، ولی `fullNameCond(..., q)` و `usersNcSearchBlind(q)` ورودی خام `q` را می‌گیرند | جستجوی کد ملی/نام با ارقام فارسی یا عربی نتیجهٔ ناقص/صفر می‌دهد، در حالی‌که جستجوی شمارهٔ دانشجویی کار می‌کند | `const qNorm = toEnDigits(needleRaw)` را به تمام سه شاخهٔ `or(...)` بدهید |
| M7 | `src/app/admin/finance/desk/actions.ts:118-127` | **Medium** | `setTermClearanceAction` تعلق دانشجو به دانشگاه فعال را چک می‌کند، ولی وجود/تعلق `termId` به همان دانشگاه را بررسی نمی‌کند | ثبت «تسویهٔ مالی» برای یک نیمسال متعلق به دانشگاه دیگر (یا شناسهٔ نامعتبر) ممکن است | با `academic_terms` + `uniScope` وجود ترم و هم‌دانشگاهی بودنش را قبل از upsert تأیید کنید |
| M8 | `src/app/admin/finance/student/[id]/FinanceStudentClient.tsx:179,293,400,499,730` | **Medium** | `e.currentTarget.reset()` بلافاصله پس از فراخوانی `run(...)` و پیش از بازگشت نتیجهٔ اکشن اجرا می‌شود | هر خطای اعتبارسنجی/سقف/شبکه، مقادیر تایپ‌شدهٔ کارشناس را پاک می‌کند و بازکاری را دشوار می‌سازد | `reset()` را فقط در شاخهٔ موفقیت (`r.ok`) و پس از اتمام `startTransition` انجام دهید (الگوی `FishPaymentForm.tsx:109`) |
| M9 | `src/app/admin/finance/reports/StudentStatementClient.tsx:147-152` | **Medium** | `fetch(...).then(r => r.json())` بدون بررسی `res.ok`، بدون state خطا و بدون `AbortController` | پاسخ ۴۰۱/۵۰۰ به‌صورت خاموش `data=[]` می‌شود و صورت‌حساب «۱ ریال بدهی هم ندارد» نمایش می‌دهد؛ تعویض سریع دانشجو می‌تواند دادهٔ کهنه را نشان دهد | بررسی `res.ok`، نمایش پیام خطا، و `AbortController` در cleanup اثر |
| M10 | `src/app/admin/finance/reports/StudentStatementClient.tsx:91-100` | **Medium** | `generateCSV` فقط `"` را escape می‌کند؛ سلول‌هایی که با `=`, `+`, `-`, `@` شروع شوند محافظت نمی‌شوند | Formula Injection در Excel/LibreOffice از طریق نام دانشجو، کد دانشجویی یا عنوان ترم (دادهٔ خارجی/مهاجرتی) | پیش‌اندازی `'` یا `\t` برای سلول‌های شروع‌شونده با کاراکتر فرمول |
| M11 | `src/app/admin/finance/reports/legacy-financial.ts:46-54` ↔ `src/app/admin/reports/r-finance.ts:684-690` | **Medium** | ناهمخوانی واژگان: `CHARGE`, `POS_REFUND`, `TUITION_ADJUST_DEC` در `DEBT_LEDGER_TYPES` و ستون «شهریه ثابت» `r-finance` حساب می‌شوند، ولی در سم‌ستون‌های `legacy-financial` هیچ جا نیستند؛ `r-finance` `SUBJECT_ADDITIVE` را متغیر می‌شمارد و `legacy` جدا | دو گزارش رسمی از همان دفتر، جمع «شهریه ثابت/متغیر» متفاوت نشان می‌دهند و در `legacy-financial` جمع سم‌ستون‌ها با «جمع بدهکار» برابر نیست | یکpunkt تعریف نگاشت ستون‌ها (shared constant) و پوشش کامل `DEBT_LEDGER_TYPES` / `CREDIT_LEDGER_TYPES` در هر دو |
| M12 | `src/app/admin/finance/actions/sponsorships.ts:46-60` | **Medium** | در `addSponsorshipAction` هیچ اعتبارسنجی برای `amount > 0` در `FIXED` یا `percent > 0` در `PERCENT` وجود ندارد و `pct` حتی برای `FIXED` در `fixedPercent`/`variablePercent` ذخیره می‌شود | ثبت پوشش «صفر اثر» و ثبت همزمان درصد و مبلغ بلااستفاده؛ مغایرت نمایش در جدول (`FinanceStudentClient.tsx:351`) با منطق `applySponsorships` (`sponsorships.ts:39-44`) | اعتبارسنجی مشروط بر `coverageKind` و خالی‌گذاشتن فیلد بی‌ربط |
| M13 | `src/app/admin/finance/actions/loans.ts:66-67,93` و `:305` | **Medium** | `installments` فقط با `Math.max(1, Math.trunc(...))` محدود می‌شود (بدون سقف)؛ `firstDueDate` نامعتبر بی‌صدا `null` می‌شود | ثبت وام با ۹۹۹٬۹۹۹٬۹۹۹ قسط؛ تاریخ سررسید اشتباه تایپ‌شده بدون خطا حذف می‌شود | سقف منطقی (مثلاً ۲۴۰ قسط) و رد صریح تاریخ نامعتبر |
| M14 | `src/app/admin/finance/subject-fees/route.ts:63-67` | **Medium** | شرط `if (Number.isFinite(vPercent) && (vPercent < 0 \|\| vPercent > 100))` مقدار غیرمتناهی/`NaN` را از اعتبارسنجی رد می‌کند | ارسال `Infinity` → ذخیرهٔ رشتهٔ `"Infinity"` در `variablePercent` (یا خطای DB)، دور زدن بازهٔ ۰..۱۰۰ | `if (!Number.isFinite(vPercent) \|\| vPercent < 0 \|\| vPercent > 100) return 400` |
| L1 | `src/app/admin/finance/desk/LedgerRecent.tsx:93` | **Low** | رنگ ردیف صرفاً بر اساس علامت مبلغ: `amount < 0 ? rose : emerald` | unlike قرارداد «مثبت = بدهی»، ردیف `CHARGE`/`TUITION_CHARGE` مثبت به رنگ سبز «وصولی» دیده می‌شود | رنگ‌بندی بر اساس `transactionType` (بدهی vs اعتبار) و نمایش علامت صریح |
| L2 | `src/app/admin/accounting/AccountingClient.tsx:203-208` ↔ `actions.ts:94-99` | **Low** | `parseAmount` تمام غیررقم از جمله `.` را حذف می‌کند؛ سرور `rialAmount` فقط جداکننده‌ها را برمی‌دارد و `"1000.50"` را رد می‌کند | تایپ «1,000.50» جمع زندهٔ بدهکار/بستانکار را ۱۰۰٬۰۵۰ نشان می‌دهد، سپس سرور خطای مبلغ نامعتبر می‌دهد | اعشار را جدا نکنید؛ ورودی ریالی صحیح را همانند سرور اعتبارسنجی کنید |
| L3 | `src/app/admin/finance/QuickToolsRow.tsx:36` + `src/app/admin/finance/reports/StudentStatementClient.tsx:122` | **Low** | آیکون/ایموجی تزئینی بدون `aria-hidden="true"` (برخلاف الگوی غالب ریپو) | خوانندهٔ صفحه نمادهای بی‌معنا قرائت می‌کند؛ همپوشانی با گارد ایموجی ریپو | `<span aria-hidden="true">{l.icon}</span>` و `<span aria-hidden="true">{icon}</span>` |
| L4 | `src/app/admin/finance/desk/FishPaymentForm.tsx:128`; `reports/faculty-financial/page.tsx:134-141`; `reports/semester-financial/page.tsx:100-107` | **Low** | تزریق بلوک `<style>` مهمل با ده‌ها `!important` در مسیر چاپ | همپوشانی با گارد «۸۸۳ رخداد `!important` در globals.css» و احتمال برتری ناخواسته بر قواعد چاپ مرکزی | انتقال به کلاس‌های اختصاصی در `globals.css` با قید `@media print` و بدون `!important` |
| L5 | `src/app/admin/finance/student/[id]/page.tsx:84-95` | **Low** | کوئری `subjectFees` بدون استفاده از نتیجه در هر رندر اجرا می‌شود | بار اضافی دیتابیس و کد منسوخ (احتمالاً بازمانده از نمایش اقلام موضوعی) | حذف کوئری و ایمپورت‌های مرتبط |
| L6 | `src/app/admin/finance/actions/discounts.ts:250` ↔ `:60` | **Low** | `saveDiscountTypeAction` برای `maxPercent` فقط `Math.max(0, …)` می‌کند (بدون سقف ۱۰۰)، ولی `addDiscountAction` درصد را به ۱۰۰ clamp می‌کند | تعریف نوع تخفیف با `maxPercent=۵۰۰` ممکن است، ولی عملاً فقط تا ۱۰۰٪ قابل ثبت است؛ نمایش گیج‌کننده در فرم | `Math.min(100, Math.max(0, num(input.maxPercent)))` |
| L7 | `src/app/api/admin/finance/export/route.ts:164-186` | **Low** | `limit(5000)` خاموش روی فهرست پرداخت‌ها و برچسب ثابت «پرداخت آنلاین» برای تمام `PAYMENT` (شامل نقدی/بانکی میزکار و `CREDIT` حذف شده) | جمع کل و تعداد ردیف‌های خروجی ناقص و نوع واریز نادرست در سند export | تجمیع/حذف برش، و استخراج نوع واقعی از `depositType` |
| L8 | `src/app/admin/finance/desk/ClearanceForm.tsx:34` | **Low** | فراخوانی `setTermClearanceAction` در `startTransition` بدون `try/catch` | خطای شبکه/ریدایرکت سرور بدون feedback به کاربر باقی می‌ماند | `try/catch` با `setMsg({ ok:false, text: … })` |

---

## ۳. جزئیات یافته‌های بحرانی و پرریسک

### C1 — کرش رندر به‌علت TDZ (`FinanceStudentClient.tsx:119`, `:122`)
```tsx
119  const selectedType = props.discountTypes.find((d) => d.id === Number(discountTypeId));
120  const [loanProductId, setLoanProductId] = useState<string>('');
121  const selectedLoan = props.loanProducts.find((l) => l.id === Number(loanProductId));
122  const [discountTypeId, setDiscountTypeId] = useState<string>(
123    props.discountTypes[0] ? String(props.discountTypes[0].id) : ''
124  );
```
`discountTypeId` یک `const` بلوکی است که در خط ۱۲۲ معرفی می‌شود؛ ارجاع به آن در خط ۱۱۹ (درون `.find`) دقیقاً در منطقهٔ مردهٔ موقت (TDZ) رخ می‌دهد. بازتولید مستقیم در Node:
`ReferenceError: Cannot access 'discountTypeId' before initialization`.
این کامپوننت در `desk/page.tsx:19` و `student/[id]/page.tsx:15` استفاده می‌شود، بنابراین هر دو مسیر اصلی کارشناس مالی آسیب‌پذیرند. **حداقل اصلاح:** جابه‌جایی `useState` مربوط به `discountTypeId` به بالای خط ۱۱۹.

### H2 — انصراف بدون قاعده به شارژ کامل سقوط می‌کند
`leave-tuition-charge.ts:113-120`:
```ts
const charge = computeWithdrawalCharge({ ... });
if (!charge) return null;
```
`tuition-engine.ts:409-413`:
```ts
if (await resolveSpecialTermCharge(studentId, termId)) {
  const special = await chargeLeaveWithdrawalTuition(studentId, termId);
  return { charged: special.charged, totalTuition: special.totalTuition };
}
const t = await computeTermTuition(studentId, termId, opts);
```
وقتی وضعیت ترم «انصراف» است ولی قاعده‌ای برای مقطع (و پیش‌فرض) تعریف نشده، `null` برگردانده می‌شود و `chargeTermTuition` فکر می‌کند وضعیت عادی است. مستندات صریحاً می‌گویند «بدون برداشت خودکار» (`leave-tuition-charge.ts:32`، `leave-tuition.ts:162-163`)، ولی جریان خودکار معادل‌سازی شهریهٔ کامل صادر می‌کند. پیشنهاد: جدا کردن «تشخیص وضعیت» (`getSpecialTermStatus`) از «محاسبهٔ قاعده» و توقف شارژ در صورت وضعیت ویژهٔ فاقد قاعده.

### H4 — مغایرت پیش‌نمایش و صدور + لاگ ممیزی نادرست
- `tuition-leave.ts:74-87`: `previewSpecialTermChargeAction` فقط `resolveSpecialTermCharge` را صدا می‌زند (که گیت `course_modes` ندارد).
- `leave-tuition-charge.ts:191-199`: در مسیر معاف، ردیف موجود `TUITION_CHARGE` به `amount: '0'` وارد می‌شود و `return { charged: 0, totalTuition: 0, special }`.
- `leave-tuition-charge.ts:241-250`: با وجود این، `appendAudit` با `details: JSON.stringify({ …, amount, … })` همان `amount` محاسبه‌شدهٔ غیرصفر را ثبت می‌کند، نه `0` واقعی دفتر.
- `tuition-leave.ts:114-119`: اکشن `ok: true, amount: 0` برمی‌گرداند و `FinanceStudentClient.tsx:101,710-713` پیام «فاکتور مرخصی/انصراف صادر شد» را بدون ذکر معافیت نمایش می‌دهد؛ `specialPreview` هنوز مبلغ پیش‌نمایش قبلی را نشان می‌دهد.

### H3 — سقف اثر مالی با واژگان ناقص
`discounts.ts:26` و `sponsorships.ts:108`:
```sql
"transactionType" IN ('TUITION_CHARGE', 'CHARGE') AND ("amount")::numeric > 0
```
در حالی‌که `src/lib/ledger-balance.ts:32-40` (`DEBT_LEDGER_TYPES`) شامل `TUITION_FIXED`, `TUITION_VARIABLE`, `SUBJECT_ADDITIVE`, `POS_REFUND`, `TUITION_ADJUST_DEC` نیز هست. دادهٔ مهاجرتی سما عمدتاً با `TUITION_FIXED`/`TUITION_VARIABLE` ثبت شده است؛ بنابراین سقف برای آن دسته از دانشجویان عملاً صفر محاسبه شده و تأیید تخفیف/پوشش ثابت ناممکن می‌شود.

### M11 — ناهمخوانی ثوابت انواع تراکنش در گزارش‌ها
| نوع | `ledger-balance.ts` | `r-finance.ts:684-690` | `legacy-financial.ts:46-54` | `desk/page.tsx:34-55` |
|---|---|---|---|---|
| `TUITION_CHARGE` | بدهی | ثابت | ثابت | «شارژ فرمولی» |
| `CHARGE` | بدهی | ثابت | **دریافت نشده** | «بدهی» |
| `TUITION_FIXED` / `TUITION_VARIABLE` | بدهی | ثابت / متغیر | ثابت / متغیر | ✔ |
| `POS_REFUND` | بدهی | ستون `REFUND` | **دریافت نشده** | «برگشت POS» |
| `TUITION_ADJUST_DEC` | بدهی | ستون `ADJ_DEC` | **دریافت نشده** | «تعدیل (−)» |
| `SUBJECT_ADDITIVE` | بدهی | متغیر | ستون جداگانه | ✔ |
| `CREDIT` | اعتبار (پرداخت) | پرداختی | پرداختی | «اعتبار» |

همچنین برچسب فارسی `TUITION_CHARGE` در `r-finance-statements.ts:1061` «شهریه (موتور یکپارچه)» و در `desk/page.tsx:37` «شارژ فرمولی» است؛ یکسان‌سازی برچسب‌ها توصیه می‌شود.

---

## ۴. نکات مثبت و نقاطی که سالم ارزیابی شدند

- `recordLedgerAction` و `recordReversalAction` (`actions/ledger.ts:82-279`): مبلغ تنها با `safeRials` مثبتِ صحیح، `SELECT … FOR UPDATE` روی ردیف اصل، سقف «اصل − برگشتی‌های قبلی» و تفکیک وظایف از طریق `audit_logs` — نمونهٔ خوبی از طراحی امن است.
- `api/payment/callback/route.ts:162-248`: سه لایه idempotency (وضعیت `VERIFIED`، قفل سطری، وجود ردیف دفتر با `referenceId`) از ثبت دوبارهٔ پول جلوگیری می‌کند.
- `api/payment/start/route.ts:226-235`: مبلغ همیشه از سرور محاسبه می‌شود و clipping اختیاری کلاینت فقط «کم‌تر پرداختن» را مجاز می‌داند.
- `src/lib/ledger-balance.ts` به‌عنوان منبع کانونی علامت و واژگان دفتر، به‌درستی در اکثر گزارش‌ها (`r-finance.ts`, `r-finance-statements.ts`, `legacy-financial.ts` aggregates) استفاده شده است.
- `AccountingClient.tsx`:feedback کامل با `notify`، تأیید صریح پیش از اجرای واقعی backfill و اعتبارسنجی تراز دوطرفه در `actions.ts:476-531`.
- `resolveTuitionRule` (`tuition-resolver.ts:93-114`) مرز `universityId` را در تطبیق قاعده رعایت می‌کند، بنابراین `leave-tuition-charge.ts:84` با وجود نبود فیلتر SQL، نشت نرخ بین‌دانشگاهی ندارد.

---

## ۵. توصیهٔ اولویت‌بندی اصلاح

1. **P0 (فوری):** C1 (TDZ) — بدون رفع آن، کل رابط کارشناس مالی از کار افتاده است.
2. **P1:** H1، H2، H4 (صحت فاکتور مرخصی/انصراف)، H3 (سقف اثر مالی)، H5 (مرز دانشگاه پرداخت دستی)، H6 (نشت مرجع)، H7 (برش خاموش صورت‌حساب).
3. **P2:** M1–M5 (race/CSRF/برش)، M8–M10 (UX/امنیت صادرات)، M11 (یکسان‌سازی واژگان گزارش).
4. **P3:** سایر موارد Low و پاک‌سازی کد.

*پایان گزارش — تهیه‌شده بر اساس خواندن ایستا؛ اجرای تست‌های زنده و rebuild در حیطهٔ مأموریت Task #4 (QA) پیشنهاد می‌شود.*
