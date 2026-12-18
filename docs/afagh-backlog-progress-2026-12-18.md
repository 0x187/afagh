# به‌روزرسانی وضعیت بک‌لاگ — ۱۸ دسامبر ۲۰۲۶ (پس از `4e185860`)

> **نوع سند:** داخلی / افزونهٔ وضعیت روی `afagh-backlog-status-2026-12-17.md` (Documentation-only).
> **HEAD:** `4e185860` روی `FINAL` — کامیت‌شده و به `origin/FINAL` پوش شده است.
> **راستی‌آزمایی محلی:** `tsc --noEmit` سبز و کل `npm test` سبز (`FULLTEST_EXIT=0`)، شامل تست‌های جدید `evaluation-response-core`، `print-forms-core`، `applicant-portal-core`، `sms-core`، `virtual-class-core` و گاردهای UI/لینک/چاپ.

## چه چیزی در `4e185860` تکمیل شد

| مورد | وضعیت | خلاصه |
|---|---|---|
| **N-3 / G1** — مسیر دادهٔ ارزشیابی | ثبت جدید انجام شد؛ backfill باقی است | `src/lib/evaluation-response-core.ts` + `evaluation-response-server.ts`: نوشتن ساختاریافتهٔ `evaluation_responses` با `periodId/questionId/selectedOptionId/universityId`، ساخت idempotent فرم/سؤال/گزینه در همان تراکنش با قفل مشورتی، claim اتمیک `hasEvaluated=0→1`. `submitCourseEvaluationAction` به این مسیر وصل شد. ردیف‌های قدیمی `key=value` بدون `periodId/questionId` هنوز backfill نشده‌اند و آزمون یکپارچهٔ DB لازم است. |
| **P2-02 / G2** — فرم‌های چاپی | انجام شد (تأیید چشمی چاپ باقی) | لینک از کارت دانشجو به `/admin/students/print-forms`؛ تولید فرم رسمی/غیررسمی ماسک‌شده از رسید داوطلب (`/applicant/receipt/print-forms`) با برچسب «کد رهگیری» و بدون شمارهٔ دانشجویی؛ ثبت `PRINT_FORM_GENERATED` (نسخه/زمان) و نمایش سابقه/شمارش از `audit_logs`؛ برچسب فارسی در صفحهٔ audit. |
| **P2-03 / G5** — پیامک امن | کد و سیم‌بندی کامل؛ تست زندهٔ provider باقی | بخش «پیامک گروهی (محدود)» در صفحهٔ اعلان‌ها: قالب‌های allowlist، پرچم پیش‌فرض خاموش (`AFAGH_SMS_BULK_ENABLED`/`SMS_BULK_ENABLED` + `SMS_PROVIDER`)، گیت نقش `ADMIN`/`EDU_EXPERT`، دامنهٔ دانشگاه، سقف هر دسته/روز (`AFAGH_SMS_BULK_MAX_PER_BATCH`/`AFAGH_SMS_BULK_MAX_PER_DAY`)، ماسک شماره در UI/لاگ، ثبت `notification_deliveries` و audit `SMS_BULK_SEND` در تراکنش READ COMMITTED. توجه: `sendSms` پیش از تراکنش نهایی ثبت delivery/audit اجرا می‌شود؛ در صورت خطای آن تراکنش ممکن است پیام رفته ولی ثبت نشود. |
| **P2-04 / G6** — کلاس مجازی/ضبط | کد و سیم‌بندی کامل؛ تأیید زنده با سرویس خارجی باقی | آرشیو ضبط استاد/دانشجو (`/professor/virtual-classes/recordings` و `/student/virtual-classes/recordings`) با `canViewVirtualRecording` (دانشگاه + مالکیت/ثبت‌نام)، فقط فیلدهای امن، audit `VIRTUAL_CLASS_RECORDING_VIEW` و شمارش بازدید؛ لینک از صفحات کلاس مجازی؛ گیت JOIN با توکن HMAC زمان‌دار. |
| **P2-01 / G3** — پرتال داوطلب | هنوز `جزئی` | فاز ۱ + چاپ فرم‌های رسمی/ماسک‌شده در رسید داوطلب فعال است. فرم‌های تکمیلی/بستگان/اتباع خارجی + DPIA و اتصال نهایی به ثبت قطعی/`admin/admissions` باقی است. |

## باقی‌مانده‌ها (به ترتیب)

1. **G3**: فاز ۲ پرتال داوطلب (فرم‌های تکمیلی/بستگان/اتباع خارجی، DPIA، اتصال نهایی به `admin/admissions`) — نیازمند تصمیم محصول/حقوقی.
2. **G1 تکمیلی**: backfill ردیف‌های قدیمی ارزشیابی و تست یکپارچهٔ DB برای BI/پنل استاد.
3. **G4/G5**: آزمون زندهٔ تحویل OTP و SMS با provider واقعی؛ سخت‌سازی ثبت delivery/audit در برابر خطا.
4. **تأیید زندهٔ UI**: چاپ فرم‌ها و ماسک نسخهٔ غیررسمی، صفحهٔ پیامک گروهی (در حالت پرچم خاموش)، و آرشیو ضبط با دادهٔ واقعی.
5. **P3**: وزارت/نظرسنجی/سلف‌سرویس — همچنان نیازمند تصمیم حقوقی/محصول و بدون ورود به sprint.

> این سند جایگزین تست زنده، استقرار یا تأیید کارفرما نیست. هیچ دادهٔ شخصی یا اعتبارنامه‌ای در آن درج نشده است.
