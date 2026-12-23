# حسابرسی از-صفر تجربهٔ کاربری دسکتاپ سامانهٔ آفاق: معماری فعلی، وضعیت یافته‌های ۲۲ دسامبر، چالش‌های باقی‌مانده و نقشهٔ اصلاح

**تاریخ:** 2026-12-23
**حالت اجرا:** چرخهٔ کامل (Workflow A) — بازنویسی کامل از صفر؛ گزارش ۲۲ دسامبر صرفاً به‌عنوان مبنای مقایسه در جدول «وضعیت یافته‌های پیشین» استفاده شد و هیچ ادعایی از آن به‌عنوان شاهد وضعیت فعلی نقل نشد
**دامنه:** مرورگر دسکتاپ (عرض ≥ ۱۰۲۴px) در هر شش پرتال + صفحهٔ ورود، راهنما و صفحه‌های استعلام عمومی
**نسخهٔ مبنا:** `0fa260d8` (۲۰۲۶-۱۲-۲۳) — آخرین کامیت مخزن در زمان نگارش، به‌همراه تغییرات درج‌نشدهٔ working tree
**کامیت‌های مورد بررسی پس از ۲۲ دسامبر:** `ab21eaf4`, `12b9f8d3`, `70a98544`, `892f796f`, `46f40cef`, `4fd7ea6c`, `f95f90e4`, `0fa260d8`
**منابع خارجی تأییدشده:** ۲۵ نشانی یکتا

---

## فهرست مطالب

- [مقدمه: حسابرسی از صفر پس از هشت کامیت تازه](#مقدمه)
- [فصل ۱: معماری دسکتاپ فعلی و تحولات ۲۳ دسامبر](#فصل-۱)
- [فصل ۲: وضعیت یافته‌های گزارش ۲۲ دسامبر (۶ یافتهٔ پیشین + ۵ یافتهٔ تازه)](#فصل-۲)
- [فصل ۳: حسابرسی مستقل وضعیت فعلی دسکتاپ](#فصل-۳)
- [فصل ۴: مقایسه با الگوهای جهانی و نقشهٔ اصلاح اولویت‌بندی‌شده](#فصل-۴)
- [نتیجه‌گیری](#نتیجه‌گیری)
- [منابع](#منابع)
- [یادداشت انتشار](#یادداشت-انتشار)

---

## <a id="مقدمه"></a>مقدمه: حسابرسی از صفر پس از هشت کامیت تازه

گزارش دسکتاپ ۲۲ دسامبر (مبنا `c6aa6add`) شش یافتهٔ اصلی ثبت کرد که چهار مورد از آن‌ها را «ناهم‌خوانی اجرای قرارداد» نامید: سرستون چسبان با `top: 0`، ظرف `.rt-wrap`، دو `DensityToggle`، و دو قاعدهٔ کف تایپوگرافی. تنها یک روز بعد، کاربر در ۲۳ دسامبر خواست «از اول» بازبینی شود، چون هشت کامیت تازه (`ab21eaf4` تا `0fa260d8`) روی همان نقاط نشسته بود. امروز HEAD مخزن `0fa260d8` است و گیت بدون مرورگر `tests/ui-ux-guards.test.ts` با **۲۳۸ قبول / ۰ رد** سبز است.

این سند دو کار را با شاهد مستقیم کد انجام می‌دهد. نخست، **تطبیق موردبه‌مورد شش یافتهٔ ۲۲ دسامبر** با کد امروز و صدور حکم «حلشده / جزئی / باز» به‌همراه `مسیر/فایل:خط`، و سپس بررسی **پنج حوزهٔ تازه**یی که کامیت‌های ۲۳ دسامبر ساخته‌اند (منوی نقش‌محور، پوستهٔ استاد در مسیرهای مشترک، کارنامهٔ مالی جدا، مرتب‌سازی، و لایه‌های کیفیت بصری). دوم، **حسابرسی مستقل وضعیت فعلی** بدون تکیه بر گزارش پیشین. نتیجهٔ اصلی این دوره آن است که چهار P0 دسکتاپ واقعاً و با گارد بسته شده‌اند، ولی همان الگوی پیشین بار دیگر تکرار شده است: قرارداد تازهٔ `.dt-head` درست است، اما **۱۱ جدول با `<thead sticky top-0>` درون‌خطی** هنوز خارج از آن قرارداد مانده‌اند و دو شکاف پوششی (`scope="row"` صفر و `aria-sort` در ۵ از ۱۷۲ فایل) دست‌نخورده‌اند.

روش کار: هر ادعا یا با تگ **(واقعیت)** و ارجاع `مسیر/فایل:خط` (خوانده‌شده از مخزن در همین نشست) آمده، یا با تگ **(استنتاج)** و صراحت در اینکه داوری پژوهش است. شمارش‌ها با `grep`/`wc` روی `afagh-next/src` و عمداً با قیدِ پسوند فایل انجام شده تا رشته‌های قالبِ سندسازی در `.ts` با عناصر JSX برابر نشمرده شوند (روش کامل در «چکیدهٔ دادهها» و «یادداشت انتشار»). گزارۀ ۲۲ دسامبر **هیچ‌جا به‌عنوان شاهد وضعیت فعلی نقل نشده** و صرفاً در جدول فصل ۲ به‌عنوان «یافتهٔ پیشین» حضور دارد. هیچ آزمون مرورگری، صفحه‌خوان یا آزمون کاربردپذیری زنده اجرا نشد؛ هر جا نتیجه به رندرکننده وابسته است، تصریح شده است.

---

## <a id="فصل-۱"></a>1. معماری دسکتاپ فعلی و تحولات ۲۳ دسامبر

### طرح دعوی

(استنتاج) دسکتاپ آفاق امروز بر سه توکن مرکزی (ارتفاع سربرگ، سقف عرض پوسته، هوک دام فوکوس) و یک لایهٔ جدولِ قراردادمند بنا شده است. تفاوت ۲۳ دسامبر با روز پیش در آن است که **خودِ قراردادها اصلاح شدند**، نه این‌که قرارداد تازه‌ای روی ناهم‌خوانی قبلی سوار شود: چهار ردیف P0 نقشهٔ پیشین (`12b9f8d3`) یک‌به‌یک بسته شدند و گاردهای «انسجام» به جای گاردهای «وجود» به گیت اضافه شدند. هم‌زمان سه تغییر معماری تازه آمد: منوی نقش‌محور (`4fd7ea6c`)، پوستهٔ استاد در مسیرهای مشترک (`0fa260d8`)، و جداکردن کارنامهٔ مالی (`f95f90e4`).

### شواهد

**۱-۱. سه توکن بنیادین و سربرگ چسبانِ شش پرتال.** (واقعیت) `src/app/globals.css:111-112` متغیرهای `--app-header-h: 6.5rem` و `--app-header-h-lg: 4.25rem` را تعریف می‌کند و `globals.css:120` سقف `--portal-shell-max: 1600px` را؛ مدیریت روی ریشهٔ خود ۲۱۰۰px بازنویسی می‌کند (`admin/layout.tsx:194`). (واقعیت) سربرگِ هر شش پرتال `sticky top-0 z-40` است: `admin/layout.tsx:199`, `student/layout.tsx:162`, `professor/layout.tsx:116`, `group-manager/layout.tsx:68`, `proctor/layout.tsx:56`, `alumni/layout.tsx:23`. (واقعیت) مصرف‌کنندگان چسبان پایین سربرگ همگی از `--app-header-h` می‌خوانند: سایدبار مدیریت `AdminNav.tsx:242`، سایدبار مشترک `PortalNav.tsx:57`، نوار فیلتر گزارش‌ها `ReportsClient.tsx:820`، سربرگ هویت `StickyIdentityHeader.tsx:69`، و `scroll-mt` بدنهٔ شش پرتال (`admin/layout.tsx:293`, `student/layout.tsx:268`, `professor/layout.tsx:194`, `group-manager/layout.tsx:124`, `proctor/layout.tsx:112`, `alumni/layout.tsx:70`). (واقعیت) هوک `useFocusTrap.ts` شش فراخوانی دارد: `AdminNav.tsx:81`, `ProfessorNav.tsx:73`, `StudentNav.tsx:61`, `MobilePortalNav.tsx:54`, `HelpScreenshot.tsx:23`, `Modal.tsx:39`. (استنتاج) سه ستون معماری امروز منبع واحد دارند و در دسکتاپ، جایی که سایدbars دائمی است، دام فوکوس فقط برای دیالوگ‌ها فعال می‌شود و به سایدبار دست نمی‌زند.

**۱-۲. چهار P0 دسکتاپ در `12b9f8d3` — اصلاحِ خودِ قرارداد.** (واقعیت) جزئیات دقیق در کد امروز چنین است:

- **آفست سرستون چسبان (P0-1):** `globals.css:529-535` قاعدهٔ `.dt-head thead th` را به `position: sticky; top: var(--app-header-h); z-index: 30` رسانده و کامنت صریحاً `top: 0` و `[SC 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)` را ذکر می‌کند. چهار جدول حسابداری سازوکار موازیِ `sticky top-0 z-10` درون‌خطی خود را از دست دادند (`AccountingClient.tsx:579-580, 718-719, 865-866, 1094-1095` اکنون تنها `dt-head rt rt--scroll` دارند) و گارد `tests/ui-ux-guards.test.ts:621-623` هم آفست توکنی و هم نبود چسبانی موازی را قفل می‌کند.
- **ظرف `.rt-wrap` (P0-3):** `src/styles/mobile-tables.css:97-105` قاعدهٔ تازه‌ای در `@media screen and (min-width: 769px)` اضافه کرد: `.rt-wrap:has(> .dt-head) { overflow: visible; }`. چون چهار جدول حسابداری `<table className="dt-head ...">` فرزند مستقیم `<div className="rt-wrap">`اند، در دسکتاپ ظرف اسکرولِ افقی حذف می‌شود و [معناشناسی `position: sticky` در MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/position) اجازه می‌دهد سرستون به viewport بچسبد. گارد `tests/ui-ux-guards.test.ts:626-627` این قاعده را می‌سنجد.
- **یکی‌سازی تراکم (P0-2):** فایل `src/app/admin/DensityToggle.tsx` حذف شد؛ تنها `src/components/ui/DensityToggle.tsx` باقی است. کلید `afagh-table-density` و ویژگی `data-table-density` تنها سازوکارند (`DensityToggle.tsx:23,32-34`)، با مهاجرت یک‌بارهای از `afagh-density` و پاک‌کردن `data-density` (`DensityToggle.tsx:25,48-57`). سربرگ management (`admin/layout.tsx:27,188` با `variant="header"`) و فوتر سایدبار (`AdminNav.tsx:10,390`) هر دو این مؤلفهٔ واحد را رندر می‌کنند. قاعدهٔ مردهٔ `html[data-density]` از `globals.css` حذف و در کامنت `globals.css:2272-2273` ثبت شده؛ گاردها `tests/ui-ux-guards.test.ts:614-620,627` یکتایی فایل، کلید و نبود قاعدهٔ مرده را تأیید می‌کنند.
- **کف تایپوگرافی (P0-4):** تنها یک قاعده در `globals.css:516-519` باقی است (`@media screen and (min-width: 1024px)`، درون `.app-page`، `2xs⇒۱۳px` و `3xs⇒۱۲px`). بلوک الحاقی انتهایی (`globals.css:2233-2237`) قاعدهٔ `!important` پیشین را حذف کرده و علت را ثبت نموده؛ گارد `tests/ui-ux-guards.test.ts:628-629` تک‌بودن قاعده را می‌سنجد.

(استنتاج) نکتهٔ کیفی مهم: چهار گارد تازه در «— انسجام P0 دسکتاپ —» (`tests/ui-ux-guards.test.ts:610-630`) بر خلاف گاردهای قدیمی، **یکتایی و هم‌خوانی** را می‌سنجند، نه صرفاً وجود فایل را. این دقیقاً همان درسی است که گزارش ۲۲ دسامبر پیشنهاد داده بود.

**۱-۳. گارد متن مخدوش (`ab21eaf4`) و گیت ۲۳۸تایی.** (واقعیت) `tests/ui-ux-guards.test.ts:649-669` همهٔ فایل‌های `.ts/.tsx/.css/.sql` را در `src` و `drizzle` برای `\uFFFD` و الگوی `\?{3,}` اسکن می‌کند و آخرین گارد عبارت است از «هیچ متن مخدوش (???? / U+FFFD) در src و drizzle نیست». (واقعیت) اجرای اسکریپت در همین نشست **✓ ۲۳۸ قبول / ۰ رد** برگرداند (فایل ۶۷۲ خط، ۱۸۱ فراخوانی `ok(`، برخی در حلقه). (استنتاج) ترمیم متن‌های فارسی آسیب‌دیده و قفل کردن آن با گارد، از جنس «پوشش رگرسیونی متن» است که پیش‌تر در هیچ گیتی نبود.

**۱-۴. منوی نقش‌محور و جابه‌جایی لوگوی دانشگاه (`4fd7ea6c`).** (واقعیت) `admin/layout.tsx:152-164` بر اساس `user.roles`، `primaryRoleLabel`، `isAdminLike`، `shellTitleMobile`، `shellTitleDesktop` و `navLabel = منوی ${primaryRoleLabel}` را محاسبه می‌کند؛ `AdminNav.tsx:60` پراپ `navLabel` می‌گیرد و آن را در `aria-label` دکمهٔ منو (`:151`)، عنوان پانل (`:251`) و `aria-label` ناوبری (`:313`) به کار می‌برد. (واقعیت) پرتال مراقب برچسب ثابت «پرتال مراقب» و نقشِ هاردکدشده را به `کارتابل مراقب آزمون` و فهرست پویای `ROLE_LABELS` تغییر داد (`proctor/layout.tsx:74,77`). (واقعیت) نشان دانشگاه در هدر استاد (`professor/layout.tsx:143-155`)، دانشجو (`student/layout.tsx:224-236`) و دانش‌آموخته (`alumni/layout.tsx:54-61`) به سمت چپ هدر منتقل شد. (استنتاج) «منوی بالا»ی ذکرشده در پیام کامیت عمدتاً مربوط به شیت موبایل (`rounded-b-3xl`) است؛ سهم دسکتاپ از این کامیت، **نقش‌محور شدن برچسب‌ها و یکنواختی ترتیب عناصر هدر** است، نه تغییر مدل ناوبری سایدبار.

**۱-۵. پوستهٔ استاد در مسیرهای مشترک (`0fa260d8`).** (واقعیت) `admin/layout.tsx:158-160` پرچم `isProfessorArea` را برای استادِ صرف (بدون نقشِ شاخهٔ مدیریت) محاسبه می‌کند؛ در `:275-288` به‌جای `AdminNav`، رندر می‌شود `PortalNav` با `PROFESSOR_GROUPS` (`surface="professor"`) و `ProfessorNav`، و `AdminBackBar` برای او رندر نمی‌شود (`:299`). لینک هویت سربرگ به `homeHref = homeFor(user.roles)` می‌رود (`:164,240`) و `shellTitleDesktop` در `:162` به `پنل مدیریت ${curUni.title}` کوتاه شد. (استنتاج) این، بسته‌شدن یک شکاف واقعی نقش‌محور است: استادی که صرفاً به `/admin/online-exams` یا `/admin/exam-reviews` دسترسی دارد، اکنون به‌جای «منوی مدیریت» همان سایدبار و شیت آشنای استاد را می‌بیند.

**۱-۶. کارنامهٔ مالی جدا و مرتب‌سازی‌های تازه (`f95f90e4`, `892f796f`, `46f40cef`).** (واقعیت) کارنامهٔ مالی از `student/finance/page.tsx` جدا و به `student/finance/transcript/page.tsx` منتقل شد و صفحهٔ مالی تنها یک پیوند «مشاهدهٔ کارنامه مالی» دارد (`student/finance/page.tsx:312-315`)؛ مقصد `/student/finance/transcript` به گروه «مالی» در `src/lib/portal-nav.ts` افزوده شد و در کارنامه، وضعیت «غیرقابل استناد» در برابر «تأیید کارشناس امور مالی» صریحاً نمایش داده می‌شود (`student/finance/transcript/page.tsx:228-245`). (واقعیت) پیش‌فرض مرتب‌سازی فهرست حضور از ردیف به نام خانوادگی تغییر کرد (`ProfessorAttendanceClient.tsx:402`) و شمارهٔ ردیف جدول دسکتاپ از موقعیت بصری پس از مرتب‌سازی محاسبه می‌شود (`:1647-1648`)؛ گروه‌های «همهٔ جلسات» با `localeCompare(..., 'fa')` بر اساس نام درس مرتب‌اند (`:356-360`, مصرف در `:1089,1168`). (استنتاج) جداکردن کارنامه، بارِ شناختی صفحهٔ مالی را کاهش می‌دهد و مرتب‌سازی نام، نیاز رایج استاد را در همان نمای دسکتاپ پاسخ می‌دهد — هرچند سازوکار اعلام وضعیت مرتب‌سازی در جدول هنوز `aria-sort` نیست (فصل ۳).

### تحلیل

(استنتاج) فصل نخست تصویر روشنی می‌دهد: ۲۳ دسامبر، دورهٔ «تصفیهٔ بدهی» بود، نه «انباشت قرارداد». چهار P0 دسکتاپ با همان چهار گارد انسجامی بسته شدند، متن مخدوش ریشه‌کن و گارد شد، و سه بهبود نقش‌محور/ساختاری بدون دست‌زدن به سه توکن بنیادین آمدند. نقطهٔ قابل توجه آن است که «بسته‌شدن قرارداد» به معنای «بسته‌شدن همهٔ مصرف‌کنندگان» نیست — همان‌طور که فصل ۲ و ۳ نشان می‌دهند.

### یافته‌های کلیدی

- توکن `--app-header-h` (`globals.css:111`) و `--portal-shell-max` (`globals.css:120`) منبع واحدِ چسبانی و عرضاند؛ سربرگ شش پرتال `sticky top-0 z-40` است.
- چهار P0 دسکتاپ (`12b9f8d3`) با شاهد کد بسته شدند: `globals.css:534`, `mobile-tables.css:102-105`, `DensityToggle.tsx`, `globals.css:516-519`.
- گیت `tests/ui-ux-guards.test.ts` (۶۷۲ خط) با **۲۳۸ قبول / ۰ رد**، شامل ۴ گارد «انسجام P0 دسکتاپ» (`:610-630`) و گارد mojibake (`:649-669`).
- منوی نقش‌محور (`admin/layout.tsx:152-164`, `AdminNav.tsx:60`) و پوستهٔ استاد در مسیرهای مشترک (`admin/layout.tsx:158-160,275-299`) سهم دسکتاپِ کامیت‌های تازه‌اند.
- کارنامهٔ مالی صفحهٔ مستقل شد (`student/finance/transcript/page.tsx`) و پیش‌فرض مرتب‌سازی حضور «نام خانوادگی» گشت (`ProfessorAttendanceClient.tsx:402`).

### چکیدهٔ دادهها

| شاخص | مقدار | منبع / روش |
| --- | --- | --- |
| ارتفاع سربرگ / سقف عرض پوسته | ۶٫۵rem (lg: ۴٫۲۵rem) / ۱۶۰۰px (مدیریت ۲۱۰۰px) | `globals.css:111-112,120`, `admin/layout.tsx:194` |
| سربرگ چسبان `z-40` | ۶ از ۶ پرتال | `grep -rn "sticky top-0 z-40" src/app/*/layout.tsx` |
| مصرف‌کنندهٔ `useFocusTrap(` | ۶ فایل | `grep -rn "useFocusTrap(" src/` |
| پرتال‌های دارای سایدبار دسکتاپ | ۶ از ۶ (`PortalNav` در ۵ + `AdminNav`؛ `PortalNav` مشروط در admin) | `grep -rn "import PortalNav" src/app` |
| گاردهای UI/UX | ۲۳۸ قبول / ۰ رد | اجرای `tests/ui-ux-guards.test.ts` |
| فایل‌های `DensityToggle` | ۱ | `find src -name "DensityToggle*"` |
| قواعد کف تایپوگرافی `text-2xs/3xs` | ۱ | `globals.css:516-519`, گارد `:628-629` |
| آفست `.dt-head thead th` | `var(--app-header-h)`، `z-index: 30` | `globals.css:534-535` |
| `<table>` / `<caption>` (فقط `.tsx`) | ۲۷۳ / ۲۷۲ (تک‌مورد کامنت `DataTable.tsx:11`) | `grep -ro "<table" --include="*.tsx"` |
| `scope="col"` / `scope="row"` | ۱۵۸۱ / ۰ | `grep -ro` با قید `.tsx` |
| فایل‌های جدول‌دار / مصرف‌کنندهٔ `DataTable` | ۱۷۲ / ۵ | `grep -rl "<table"` / `grep -rln "DataTable"` |
| جدول‌های کلاس `dt-head` | ۲۲ در ۱۲ فایل (+ یک ارجاع کامنت در `DataTable.tsx:11`) | `grep -rl "dt-head" --include="*.tsx"` |
| `<thead>` چسبان درون‌خطی | ۲۴ (۱۳ در ظرف مقید / ۱۱ در ظرف نامقید) | فصل ۳-۱ |
| `dir="auto"` / `dir="ltr"` | ۶۷ (۲۷ فایل) / ۷۱۴ | `grep -ro` |
| `dark:` / `hover:` / `focus-visible` | ۱۰۴۴ / ۱۷۹۴ / ۷۹ | `grep -ro` |
| `aria-hidden` / `aria-current` / `aria-modal` | ۱۶۳۹ / ۱۶ / ۱۰ | `grep -ro` |
| بلوک‌های `prefers-reduced-motion` | ۴ (در ۵ خط شامل کامنت) | `grep -n` در `globals.css` |
| خطوط `globals.css` | ۲۲۷۴ | `wc -l` |

---

## <a id="فصل-۲"></a>2. وضعیت یافته‌های گزارش ۲۲ دسامبر (۶ یافتهٔ پیشین + ۵ یافتهٔ تازه)

### طرح دعوی

(استنتاج) این فصل تنها جایی است که گزارش ۲۲ دسامبر به‌عنوان «یافتهٔ پیشین» یاد می‌شود؛ حکم هر ردیف **کاملاً از خوانش کد امروز** (`0fa260d8`) صادر شده است. شش یافتهٔ آن گزارش، چهار مورد **حلشده** و دو مورد **باز**اند؛ هیچ موردی «جزئی» نمانده است، چون یا قرارداد با گارد بسته شد یا اساساً دست خورده نشد. جدول دوم، پنج حوزهٔ تازهٔ معرفی‌شده توسط هشت کامیت را با شاهد امروز ارزیابی می‌کند.

### جدول ۲-۱. وضعیت شش یافتهٔ گزارش ۲۲ دسامبر

| # | یافتهٔ ۲۲ دسامبر | وضعیت امروز | شاهد فعلی (فایل:خط) | توضیح و باقی‌مانده |
| --- | --- | --- | --- | --- |
| ۱ | `.dt-head thead th` آفست `top: 0` و `z-30` داشت و زیر سربرگ `z-40` پنهان می‌شد | **حلشده** | `globals.css:529-535` (`top: var(--app-header-h); z-index: 30`)؛ `AccountingClient.tsx:579-580,718-719,865-866,1094-1095` (حذف `sticky top-0` درون‌خطی)؛ `tests/ui-ux-guards.test.ts:621-623` | قرارداد واحد و آفست توکنی، با گارد. **اما** ۱۱ جدول خارج از `dt-head` هنوز `<thead sticky top-0>` نامقید دارند (یافتهٔ ۳-۱، بازِ تازه) |
| ۲ | `.rt-wrap` با `overflow-x: auto` بی‌قید، چسبانی عمودی ۴ جدول حسابداری را بی‌اثر می‌کرد | **حلشده** | `mobile-tables.css:97-105` (`.rt-wrap:has(> .dt-head) { overflow: visible }` در ≥۷۶۹px)؛ `tests/ui-ux-guards.test.ts:626-627` | چهار جدول حسابداری فرزند مستقیم `dt-head`اند و در دسکتاپ ظرف اسکرول افقی ندارند. **اما** `ReportsClient.tsx:1532-1535` با `rt-wrap` و `<thead sticky top-0>` بدون `dt-head` از این وصله بهره نمی‌برد (۳-۱) |
| ۳ | دو `DensityToggle` با کلیدهای `afagh-density` / `afagh-table-density` و قاعدهٔ مردهٔ `data-density` | **حلشده** | حذف `admin/DensityToggle.tsx`؛ تنها `src/components/ui/DensityToggle.tsx:23-57`؛ `globals.css:546-553` و `:2272-2273`؛ `admin/layout.tsx:27,188`؛ `AdminNav.tsx:10,390`؛ `tests/ui-ux-guards.test.ts:614-620,627` | یک مؤلفه، یک کلید، مهاجرت یک‌بارهای از کلید قدیمی، و گارد یکتایی. دو دکمه (سربرگ + فوتر سایدbar) باقی‌اند ولی **هم‌وضعیت**اند (توضیح ۳-۴) |
| ۴ | دو قاعدهٔ کف تایپوگرافی با دو مقدار متفاوت (۱۲px در برابر ۱۳px) | **حلشده** | `globals.css:516-519` (تنها قاعده)، `:2233-2237` (کامنت حذف)؛ `tests/ui-ux-guards.test.ts:628-629` | `!important` موازی حذف شد؛ مقدار در کامنت و کد یکی است (3xs⇒۱۲px در `.app-page`) |
| ۵ | `scope="row"` برابر صفر در برابر ۱۵۸۱ `scope="col"` | **باز** | `grep -ro 'scope="row"' --include="*.tsx" src/` ⇒ **۰**؛ `scope="col"` ⇒ **۱۵۸۱**؛ [GOV.UK Table](https://design-system.service.gov.uk/components/table/) | هیچ کامیتی به آن نپرداخته؛ نیمهٔ دوم قرارداد GOV.UK هنوز اجرا نشده است (۳-۲) |
| ۶ | پوشش `aria-sort` محدود به ۵ فایل از ۱۷۲ فایل جدول‌دار | **باز** | `DataTable.tsx:115,256`؛ ۵ importکننده (`AdmissionsClient.tsx`, `DepartmentsClient.tsx`, `FinanceTable.tsx`, `StaffTable.tsx`, `StudentsManagerClient.tsx`)؛ ۱۷۲ فایل `<table>` | مرتب‌سازی تازهٔ حضور از طریق `<select>` (`ProfessorAttendanceClient.tsx:1035-1048`) است، نه `aria-sort` روی `<th>`؛ پوشش تغییری نکرد (۳-۳) |

**حکم کلی:** ۴ حلشده، ۰ جزئی، ۲ باز. چهار مورد حلشده دقیقاً همان چهار P0 هستند که `12b9f8d3` هدف گرفته بود، و هر چهار گارد دارند — یعنی برخلاف هفتهٔ پیش، بسته‌شدنشان با «انسجام تست‌شده» همراه است.

### جدول ۲-۲. پنج حوزهٔ تازه در هشت کامیت ۲۳ دسامبر

| # | حوزهٔ تازه | وضعیت | شاهد فعلی (فایل:خط) | ارزیابی |
| --- | --- | --- | --- | --- |
| ن۱ | منوی نقش‌محور و چینش هدر (`4fd7ea6c`) | **بهبود یافته** (با استثنای جزئی) | `admin/layout.tsx:152-164`, `AdminNav.tsx:60,151,251,313`, `proctor/layout.tsx:74,77`, `professor/layout.tsx:143-155`, `student/layout.tsx:224-236`, `alumni/layout.tsx:54-61` | برچسب منو و عنوان پوسته بر اساس نقش پویا شدند و لوگوی دانشگاه به سمت چپ هدر رفت؛ استثنا: `aria-label` دیالوگ موبایل در `AdminNav.tsx:236` هنوز «منوی مدیریت» ثابت است (جزئی، موبایل) |
| ن۲ | پوستهٔ استاد در مسیرهای مشترک (`0fa260d8`) | **حلشده** | `admin/layout.tsx:158-160,164,240,243,275-299` | استادِ صرف در `/admin/online-exams` و `/admin/exam-reviews` اکنون `PortalNav(PROFESSOR_GROUPS)` + `ProfessorNav` می‌بیند و `AdminBackBar` ندارد؛ لینک هویت به `homeFor(user.roles)` می‌رود |
| ن۳ | کارنامهٔ مالی جدا (`f95f90e4`, `0fa260d8`) | **حلشده** | `student/finance/page.tsx:312-315`؛ `student/finance/transcript/page.tsx:228-245`؛ `src/lib/portal-nav.ts` (گروه finance)؛ حذف بلوک پرداخت آنلاین در `0fa260d8` | صفحهٔ مالی سبک‌تر و کارنامه با هشدار «غیرقابل استناد» / «تأیید کارشناس» و انتخاب مقطع (`:200-211`)، مسیر مستقل دارد؛ جدول آن با `overflow-x-auto` محافظت می‌شود (`:253`) |
| ن۴ | مرتب‌سازی حضور و «همهٔ جلسات» (`892f796f`, `46f40cef` + working tree) | **بهبود یافته** (با شکاف اعلان) | `ProfessorAttendanceClient.tsx:356-360,402,1035-1048,1089,1168,1647-1648`؛ `AttendanceMatrixSheet.tsx` (تغییر درج‌نشده) | پیش‌فرض «نام خانوادگی»، شمارهٔ ردیف بصری، و مرتب‌سازی درس‌ها با `localeCompare(..., 'fa')`؛ برگهٔ چاپیِ درج‌نشده اکنون همان ترتیب/فیلتر را دنبال می‌کند؛ ولی وضعیت مرتب‌سازی روی `<th>` با `aria-sort` اعلام نمی‌شود |
| ن۵ | دارک مود، RTL، فوکوس و هاور (لایه‌های بصری) | **حفظ و تقویت** | `tailwind.config.ts:4`؛ `globals.css:2239-2270` (حلقهٔ فوکوس ۲px + وصله‌های تیره)؛ `src/app/layout.tsx:30,59`؛ `globals.css:609,1592,1981` | ۱۰۴۴ `dark:`، ۱۷۹۴ `hover:`، ۶۷ `dir="auto"` در ۲۷ فایل، ۷۱۴ `dir="ltr"`، ریشه `rtl`، skip-link و ۳ بلوک `prefers-reduced-motion`؛ بازآزمایی مرورگریِ تم‌ها باقی است (۴-۴) |

### تحلیل

(استنتاج) الگوی ۲۳ دسامبر دو سر دارد. در **سر قرارداد**، چهار P0 با دقت بسته شدند و حتی مهاجرت کلید قدیمی تراکم (`afagh-density` → `afagh-table-density`) پیش‌بینی شده است — نشان‌دهندهٔ بلوغ فرایند. در **سر مصرف‌کننده**، هنوز همان شکاف هفتهٔ پیش دیده می‌شود: تعمیم قرارداد به همهٔ جدول‌ها (`aria-sort`, `scope="row"`, و اکنون `dt-head` برای ۱۱ `<thead>` درون‌خطی) انجام نشده است. به بیان دیگر، مخزن امروز «قراردادِ درست + جزایرِ خارج از قرارداد» است، نه «قراردادِ نادرست».

### یافته‌های کلیدی

- از ۶ یافتهٔ ۲۲ دسامبر: **۴ حلشده** (چهار P0)، **۲ باز** (`scope="row"` و پوشش `aria-sort`)، و **۰ جزئی**.
- چهار مورد حلشده هر یک گارد اختصاصی در `tests/ui-ux-guards.test.ts:610-630` دارند.
- دو مورد باز، هر دو در لایهٔ پوشش دسترس‌پذیری جدول‌اند و هیچ کدام توسط هشت کامیت اخیر لمس نشده است.
- پنج حوزهٔ تازه عمدتاً «بهبود»اند؛ تنها پوستهٔ استاد در مسیرهای مشترک و کارنامهٔ مالی جدا را می‌توان «حلشده» خواند.

### چکیدهٔ دادهها

| دسته | حلشده | جزئی | باز |
| --- | --- | --- | --- |
| شش یافتهٔ ۲۲ دسامبر | ۴ | ۰ | ۲ |
| پنج حوزهٔ تازه (۲۳ دسامبر) | ۲ | ۲ (بهبود یافته با استثنا) | ۰ (شکاف اعلان در ۳-۳ ثبت می‌شود) |

---

## <a id="فصل-۳"></a>3. حسابرسی مستقل وضعیت فعلی دسکتاپ

### طرح دعوی

(استنتاج) با بسته‌شدن چهار P0، دسکتاپ آفاق از «ناهم‌خوانی در قرارداد» به «تعمیم ناکامل قرارداد» رسید. حسابرسی مستقل امروز چهار چالش باز و یک ملاحظهٔ جزئی می‌یابد، که مهم‌ترین آن **یافتهٔ تازهٔ ۳-۱** است: ۱۱ جدول با `<thead className="sticky top-0">` درون‌خطی خارج از قرارداد `.dt-head` مانده‌اند و همان نقص آفست/ظرف را تکرار می‌کنند که `12b9f8d3` برای جدول‌های کلاسی حل کرد.

### ۳-۱. جزایر خارج از قرارداد: ۱۱ `<thead sticky top-0>` در ظرف نامقید

(واقعیت) شمارش در `src` (با قید `.tsx`) **۲۴** رخداد `<thead ... sticky ... top-0>` می‌دهد، پراکنده در ۱۳ فایل زیر شاخهٔ `admin`. دسته‌بندی ظرف اسکرولِ بلافاصلهِ هر یک بر اساس خواندن ۶ خط بالادست:

- **۱۳ مورد در ظرف مقید** (`max-h-*` + `overflow-auto`/`overflow-y-auto`) — در این‌ها `top: 0` **درست** است، چون سرستون به ظرف داخلی می‌چسبد نه به viewport؛ نمونه: `AdmissionsClient.tsx:855` (`max-h-64 overflow-auto`), `sanjesh/page.tsx:158` (`max-h-[60vh] overflow-auto`), `QuestionBankClient.tsx:686` (`max-h-72 overflow-auto`), `ManualEnrollClient.tsx:579` (`max-h-[30rem] overflow-y-auto`).
- **۱۱ مورد در ظرف نامقید** (`overflow-x-auto` یا بدون ظرف اسکرول مشخص)، هر یک با `top-0` و `z-10`/`z-20`: `course-finance/page.tsx:216`، `finance/base-data/BaseDataClient.tsx:281`، `finance/rules/RulesClient.tsx:202,290,402,515,606,803,938` (هفت جدول)، `finance/student-formula/StudentFormulaClient.tsx:183`، `finance/welfare/WelfareClient.tsx:204`، و `reports/ReportsClient.tsx:1535`.

(واقعیت) نمونهٔ نماینده: `RulesClient.tsx:200-202` جدول را در `<div className="overflow-x-auto">` می‌گذارد و `<thead className="sticky top-0 z-10 bg-white">` می‌دهد، بدون `dt-head` و بدون ارتفاع مقید. (واقعیت) [MDN دربارهٔ `position`](https://developer.mozilla.org/en-US/docs/Web/CSS/position) تصریح می‌کند که عنصر چسبان به نزدیک‌ترین جدِ دارای سازوکار اسکرول (`overflow` برابر `auto`/`scroll`/`hidden`/`overlay`) می‌چسبد، حتی اگر آن جد واقعاً اسکرول نشود. (استنتاج) در این ۱۱ مورد، چون ظرف تنها در محور افقی `auto` است و ارتفاع مقید ندارد، `top: 0` یا به ظرفی بی‌اسکرول عمودی می‌چسبد (پس سرستون در عمل نمی‌چسبد) و یا — در جایی که ظرفی هم نباشد — سرستون به viewport با `top: 0` و `z-10/z-20` می‌چسبد و زیر سربرگ `z-40` پنهان می‌شود. مورد `ReportsClient.tsx:1532-1535` دوگانه است: هم `rt-wrap` دارد و هم `<thead sticky top-0>`، ولی جدولش `rt rt--scroll` است و **نه `dt-head`**، پس وصلهٔ `.rt-wrap:has(> .dt-head)` در `mobile-tables.css:103` شامل آن نمی‌شود. (استنتاج) این یافته، همان «ناهم‌خوانی اجرای قرارداد» هفتهٔ پیش است که این بار در ۱۱ جدول باقی مانده؛ رفع آن یا تبدیل به `dt-head` است یا محدودکردن `sticky` به ظرف‌های مقید (مانند ۱۳ مورد درست). تأیید نهایی رفتار، نیازمند اسکرین‌شات مرورگری است.

### ۳-۲. `scope="row"` صفر — نیمهٔ اجرا نشدهٔ قرارداد GOV.UK

(واقعیت) `scope="col"` در `.tsx`ها **۱۵۸۱** بار و `scope="row"` **صفر** بار آمده است. (واقعیت) [GOV.UK Design System](https://design-system.service.gov.uk/components/table/) می‌نویسد: «از ویژگی `scope` استفاده کنید تا به کاربران فناوری کمکی کمک کنید بین سرستون سطری و ستونی تمایز بگذارند»، و [ARIA APG Table](https://www.w3.org/WAI/ARIA/apg/patterns/table/) سلول‌ها را به `columnheader` و `rowheader` تفکیک می‌کند. (واقعیت) در جدول حضور دسکتاپ، ستون دوم کد دانشجو (`dir="ltr"`) و ستون سوم نامِ چسبان است (`ProfessorAttendanceClient.tsx:1660-1666`) و اولی ردیف است؛ در جدول‌های مالی، ستون اول کد حساب یا شماره سند است (`AccountingClient.tsx:581-583`, `:1096-1098`). (استنتاج) بدون `scope="row"`، صفحه‌خوان هنگام خواندن سلول عددی یک سطر، تنها سرستون ستونی را اعلام می‌کند و پیوند «این رقم به کدام دانشجو/حساب تعلق دارد» برقرار نمی‌شود. این شکاف پوششی، ارزان ولی گسترده است.

### ۳-۳. پوشش `aria-sort` و الگوی مرتب‌سازی در جدول‌های تازه

(واقعیت) `aria-sort` تنها در `src/components/DataTable.tsx:115` (`ClientTh`) و `:256` (`ServerTh`) مقداردهی می‌شود و `DataTable` توسط پنج فایل import می‌شود: `AdmissionsClient.tsx`, `DepartmentsClient.tsx`, `FinanceTable.tsx`, `StaffTable.tsx`, `StudentsManagerClient.tsx`. در برابر **۱۷۲ فایل جدول‌دار**، یعنی حدود ۳٪ پوشش. (واقعیت) مرتب‌سازی تازهٔ حضور (`892f796f`) از دو `<select>` و یک دکمهٔ جهت تشکیل شده است: `ProfessorAttendanceClient.tsx:1035-1048` (`rosterSortKey`, `rosterSortDir`)، و سرستون جدول دسکتاپ (`:1620-1645`) فاقد `aria-sort` و فاقد دکمهٔ مرتب‌سازی است. (واقعیت) [نمونهٔ جدول مرتب‌پذیر APG](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/) توصیه می‌کند سرستون مرتب‌پذیر یا itself دکمه باشد یا `aria-sort` روی `<th>` و دکمهٔ کیبوردی درون آن قرار گیرد — همان کاری که `DataTable.tsx:113-124` انجام می‌دهد. (استنتاج) انتخاب `<select>` برای مرتب‌سازی از دید کیبورد قابل استفاده است، ولی **وضعیت مرتب‌سازی را در ساختار جدول اعلام نمی‌کند**؛ کاربر صفحه‌خوان نمی‌داند جدول بر اساس کدام ستون چیده شده است. تعمیم `DataTable` (یا استخراج یک لایهٔ `aria-sort` مستقل) به جدول‌های ستادی، طبق [Atlassian Dynamic Table](https://atlassian.design/components/dynamic-table/examples)، ارزان‌ترین مسیر است.

### ۳-۴. ملاحظهٔ جزئی: دو نمونهٔ هماهنگِ `DensityToggle` و برچسب ثابت دیالوگ

(واقعیت) در دسکتاپ مدیریت دو دکمهٔ تراکم رندر می‌شود: `<DensityToggle variant="header" />` در سربرگ (`admin/layout.tsx:188`) و `<DensityToggle />` در فوتر سایدبار (`AdminNav.tsx:390`)؛ هر دو به فایل واحد `components/ui/DensityToggle.tsx` وصل‌اند و وضعیتشان از یک کلید `localStorage` خوانده می‌شود (`:23,49-57`). (استنتاج) برخلاف هفتهٔ پیش، این دو دکمه **دیگر واگرا نیستند** و وضعیت یکدیگر را می‌بینند؛ صرفاً یک تکرار ظاهریِ بی‌خطر است (و حتی از دید [Atlassian Dynamic Table](https://atlassian.design/components/dynamic-table/examples) دسترسی به تراکم از دو نقطه، قابل قبول است). (واقعیت) استثنای واقعیِ نقش‌محوری در `AdminNav.tsx:236` است: هنگام باز بودن کشو، `aria-label: 'منوی مدیریت'` هاردکد مانده، در حالی که عنوان پانل از `navLabel` پویاست (`:251`). این مورد مربوط به موبایل است و در دسکتاپ (`open` همیشه `false`) اثر ندارد.

### ۳-۵. لایه‌های بصری: دارک مود، RTL، فوکوس و هاور

(واقعیت) `tailwind.config.ts:4` `darkMode: 'class'` دارد و ۱۰۴۴ مورد استفاده از `dark:` در `src` ثبت است؛ بلوک `globals.css:2239-2270` وصله‌های هدفمند («Dark mode small gaps (P1-3)») را برای `text-slate-400`، placeholder، `divide-*`, `bg-white/*` و `ring-slate-*` اعمال می‌کند. (واقعیت) حلقهٔ فوکوس سراسری با `:where(...):focus-visible` و `outline: 2px solid #1d4ed8; outline-offset: 2px` و واریانت تیره `#93c5fd` تعریف شده (`globals.css:2243-2249`)، با ۷۹ رخداد `focus-visible` و ۱۷۹۴ رخداد `hover:` در سراسر `src`. (واقعیت) ریشهٔ سند `lang="fa" dir="rtl"` است (`src/app/layout.tsx:30`) و skip-link به `#main` (`:59`)؛ ۶۷ `dir="auto"` در ۲۷ فایل و ۷۱۴ `dir="ltr"` برای کدها، ارقام و تاریخ‌ها به کار رفته است؛ سه بلوک `@media (prefers-reduced-motion: reduce)` در `globals.css:609,1592,1981` انیمیشن‌ها را خاموش می‌کنند. (استنتاج) این لایه با [NN/g دربارهٔ دارک مود](https://www.nngroup.com/articles/dark-mode/) (گزینه نه پیش‌فرض، یکنواخت)، [W3C qa-html-dir](https://www.w3.org/International/questions/qa-html-dir) (جهت پایه + `dir="auto"` برای متن پویا + `dir="ltr"` برای دادهٔ لاتین) و [SC 2.4.13 Focus Appearance](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html) (ضخامت ۲px و آفست ۲px) هم‌خوان است. نکتهٔ محتاطانه: ثابت‌بودن رنگ حلقهٔ فوکوس در برابر تم‌های پویای دانشگاه (`UniTheme`) پوشش‌داده نشده و کنتراست آن برای هر تم به ممیزی مرورگری نیاز دارد؛ این محدودیت صریحاً ثبت می‌شود.

### ۳-۶. جمع‌بندی به تفکیک پرتال

| پرتال | قوت دسکتاپ امروز | چالش باقی‌مانده | شدت |
| --- | --- | --- | --- |
| مدیریت | آفست توکنی `.dt-head` + وصلهٔ `rt-wrap` + تراکم یکتا + کف تایپوگرافی واحد (همه گارددار)؛ منوی نقش‌محور؛ پوستهٔ استاد در مسیرهای مشترک | ۱۱ `<thead sticky top-0>` نامقید در مالی/گزارش‌ها؛ `scope="row"` صفر؛ `aria-sort` در ۵ فایل | **بالا** |
| دانشجو | کارنامهٔ مالی جدا با هشدار اعتبار؛ داشبورد سه‌ستونه در `xl`؛ سقف `70ch`؛ سایدبار مشترک | `scope="row"` و `aria-sort` در جدول‌های شهریه/کارنامه | متوسط |
| استاد | مرتب‌سازی پیش‌فرض «نام خانوادگی» + شمارهٔ ردیف بصری + مرتب‌سازی درس‌ها؛ لوگوی چپ هدر؛ ویجت «وظیفهٔ بعدی» | جدول حضور بدون `aria-sort` و `scope="row"`؛ برگهٔ چاپیِ درج‌نشده تأیید مرورگری نشده | متوسط |
| مدیرگروه | سایدبار مشترک؛ سربرگ هم‌لبه | شکاف پوششی `scope="row"` / `aria-sort` | متوسط |
| مراقب | سایدبار دسکتاپ؛ برچسب پویای نقش‌ها (`ROLE_LABELS`) | جدول حضور بلندِ فاقد سرستون چسبان با آفست توکنی در برخی مسیرها | متوسط |
| دانش‌آموخته | سایدبار دسکتاپ؛ لوگوی چپ هدر | جدول‌های کم‌شمار؛ شکاف پوششی | پایین |
| ورود / راهنما / استعلام | دوستونی `lg:grid-cols-5`، کارت چسبان، نورگیر با دام فوکوس | نوار بالای اختصاصی راهنما (استثنای پذیرفته، چون پوستهٔ پرتال نیست) | پایین |

### یافته‌های کلیدی

- **یافتهٔ تازهٔ ۳-۱:** ۲۴ `<thead sticky top-0>` درون‌خطی، که ۱۳ مورد در ظرف مقید درست است و **۱۱ مورد در ظرف نامقید** (`RulesClient.tsx` به‌تنهایی ۷ مورد) همان نقص آفست/ظرف را تکرار می‌کند؛ `ReportsClient.tsx:1535` از وصلهٔ `rt-wrap:has(> .dt-head)` مستثناست.
- **`scope="row"` برابر ۰** در برابر ۱۵۸۱ `scope="col"` — نیمهٔ اجرا نشدهٔ [GOV.UK](https://design-system.service.gov.uk/components/table/).
- **`aria-sort` در ۵ از ۱۷۲ فایل**؛ مرتب‌سازی حضور از `<select>` می‌آید و وضعیت مرتب‌سازی در `<th>` اعلام نمی‌شود ([APG Sortable Table](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/)).
- دو نمونهٔ `DensityToggle` در مدیریت **هم‌وضعیت**اند (نه واگرا)؛ تنها استثنای جزئی، `aria-label` ثابت دیالوگ در `AdminNav.tsx:236` است.
- لایهٔ بصری (دارک مود، RTL/`dir="auto"`, حلقهٔ ۲px فوکوس، reduced-motion) با الگوهای جهانی هم‌خوان است؛ کنتراست حلقهٔ فوکوس در تم‌های پویا نیازمند بازآزمایی مرورگری است.

### چکیدهٔ دادهها

| شاخص | مقدار | منبع / روش |
| --- | --- | --- |
| `<thead>` چسبان درون‌خطی — کل / مقید / نامقید | ۲۴ / ۱۳ / ۱۱ | `grep -rn "<thead[^>]*sticky" src/ --include="*.tsx"` + بررسی ظرف ۶ خط بالادست |
| جدول‌های نامقید در `RulesClient.tsx` | ۷ | `RulesClient.tsx:202,290,402,515,606,803,938` |
| `scope="col"` / `scope="row"` | ۱۵۸۱ / ۰ | `grep -ro` با قید `.tsx` |
| فایل‌های جدول‌دار / مصرف‌کنندهٔ `aria-sort` | ۱۷۲ / ۵ | `grep -rl "<table"` / `grep -rln "DataTable"` |
| نمونهٔ `DensityToggle` در دسکتاپ مدیریت | ۲ نمونه، ۱ مؤلفه، ۱ کلید | `admin/layout.tsx:188`, `AdminNav.tsx:390`, `DensityToggle.tsx:23` |
| `dark:` / `hover:` / `focus-visible` | ۱۰۴۴ / ۱۷۹۴ / ۷۹ | `grep -ro` |
| `dir="auto"` / `dir="ltr"` | ۶۷ (۲۷ فایل) / ۷۱۴ | `grep -ro` |
| `min-h-[44px]` / `aria-hidden` | ۲۰۳ / ۱۶۳۹ | `grep -ro` |

---

## <a id="فصل-۴"></a>4. مقایسه با الگوهای جهانی و نقشهٔ اصلاح اولویت‌بندی‌شده

### ۴-۱. چارچوب مقایسه

(واقعیت) معیارها از چهار دستهٔ منبع تأییدشده گرفته شده‌اند: **استانداردها** — [SC 1.4.8](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)، [SC 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)، [SC 2.4.7](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)، [SC 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)، [SC 2.4.12](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html)، [SC 2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)، [SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)، [SC 3.3.7](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html)، [SC 3.3.8](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html)، [W3C qa-html-dir](https://www.w3.org/International/questions/qa-html-dir)، [ARIA APG Table](https://www.w3.org/WAI/ARIA/apg/patterns/table/) و [نمونهٔ جدول مرتب‌پذیر APG](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/)؛ **سیستم‌های طراحی** — [M3 Navigation Rail](https://m3.material.io/components/navigation-rail/overview)، [GOV.UK Table](https://design-system.service.gov.uk/components/table/)، [Atlassian Table](https://atlassian.design/components/table/examples)، [Atlassian Dynamic Table](https://atlassian.design/components/dynamic-table/examples)، [Fluent 2](https://fluent2.microsoft.design/) و [SAP Fiori for Web](https://www.sap.com/design-system/fiori-design-web)؛ **پژوهش UX و مستندات فنی** — [NN/g Mega Menus](https://www.nngroup.com/articles/mega-menus-work-well/)، [NN/g Dark Mode](https://www.nngroup.com/articles/dark-mode/)، [Baymard Line Length](https://baymard.com/blog/line-length-readability)، [MDN `:focus-visible`](https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible) و [MDN `position`](https://developer.mozilla.org/en-US/docs/Web/CSS/position)؛ **فروشندگان SIS/ERP** — [Workday Student](https://www.workday.com/en-us/products/student/student-experience.html) و [Ellucian Experience](https://www.ellucian.com/solutions/ellucian-experience). (استنتاج) «شکاف» در این چارچوب یعنی ناهم‌خوانی با الگو، نه حکم کیفیت مطلق؛ شواهد داخلی همیشه با `مسیر:خط` استناد می‌شوند.

### ۴-۲. انطباق‌های تثبیت‌شده

(واقعیت) [Navigation Rail متریال ۳](https://m3.material.io/components/navigation-rail/overview) ریل را برای اندازه‌های medium تا extra-large، با مکان ثابت و ۳ تا ۷ مقصد تعریف می‌کند؛ آفاق امروز سایدبار ثابت در شش پرتال دارد (`PortalNav.tsx:57`, `AdminNav.tsx:242`) و سربرگ/بدنه از یک سقف عرض می‌خوانند (`globals.css:120`). نقش‌محور شدن برچسب‌ها (`admin/layout.tsx:163`, `proctor/layout.tsx:74`) و پوستهٔ استاد در مسیرهای مشترک (`admin/layout.tsx:275-288`) با توصیهٔ [Workday Student](https://www.workday.com/en-us/products/student/student-experience.html) و [Ellucian Experience](https://www.ellucian.com/solutions/ellucian-experience) دربارهٔ تجربهٔ نقش‌محور هم‌خوان است؛ جست‌وجوی همیشه‌دیدهٔ ماژول‌های مدیریت (`AdminNav.tsx:282-290`) مبادلهٔ ۸ بخش در برابر سقف ۷ مقصد را جبران می‌کند، مطابق [NN/g Mega Menus](https://www.nngroup.com/articles/mega-menus-work-well/). (واقعیت) در جدول، caption (۲۷۲/۲۷۳)، `scope="col"` (۱۵۸۱) و `tabular-nums` سراسری (`globals.css:559-561`) دو قرارداد نخست [GOV.UK](https://design-system.service.gov.uk/components/table/) را پوشش می‌دهند و چهار P0 بسته‌شده، آفست و تراکم را به قرارداد بازگردانده‌اند. (استنتاج) در سایدبار، عرض، فوکوس، دام دیالوگ، RTL، دارک مود و احراز هویت ([SC 3.3.8](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html): OTP + SSO)، آفاق **منطبق** است.

### ۴-۳. جدول مقایسهٔ خلاصه

| بُعد | الگوی جهانی (منبع) | وضعیت آفاق امروز | ارزیابی |
| --- | --- | --- | --- |
| ریل/سایدبار دائمی | مکان ثابت، ۳–۷ مقصد ([M3 Rail](https://m3.material.io/components/navigation-rail/overview)) | سایدبار مشترک در ۵ کارتابل + `AdminNav`، نقش‌محور | **منطبق** |
| عرض کانتینر | یکنواختی پنجره‌ای ([M3 Rail](https://m3.material.io/components/navigation-rail/overview)) | `--portal-shell-max`؛ سربرگ = بدنه | **منطبق** |
| پوستهٔ نقش‌محور | تجربهٔ مبتنی بر نقش ([Workday](https://www.workday.com/en-us/products/student/student-experience.html), [Ellucian](https://www.ellucian.com/solutions/ellucian-experience)) | برچسب پویا + پوستهٔ استاد در مسیرهای مشترک | **منطبق** |
| caption جدول | caption توصیفی ([GOV.UK](https://design-system.service.gov.uk/components/table/)) | ۲۷۲ از ۲۷۳ | **منطبق** |
| `scope` | تمایز سرستون سطری/ستونی ([GOV.UK](https://design-system.service.gov.uk/components/table/)) | `col` ۱۵۸۱ / `row` ۰ | **نیمه‌منطبق** |
| مرتب‌سازی | `aria-sort` + `button` ([APG Sortable Table](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/)) | `DataTable` در ۵ از ۱۷۲؛ حضور با `<select>` | **نیمه‌منطبق** |
| سرستون چسبان (قرارداد) | آفست هم‌راستا با سربرگ ([SC 2.4.12](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html)) | `.dt-head` از `--app-header-h` می‌خواند + گارد | **منطبق** |
| سرستون چسبان (مصرف‌کنندگان) | آفست هم‌راستا ([SC 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html), [MDN position](https://developer.mozilla.org/en-US/docs/Web/CSS/position)) | ۱۱ `<thead sticky top-0>` نامقید خارج از قرارداد | **ناهم‌خوان** |
| تراکم جدول | قابلیت داخلی مؤلفه ([Atlassian Dynamic Table](https://atlassian.design/components/dynamic-table/examples)) | مؤلفهٔ واحد، کلید واحد، دو نمونهٔ هم‌وضعیت | **منطبق** |
| کف تایپوگرافی | خوانایی و تراکم آگاهانه ([Fiori](https://www.sap.com/design-system/fiori-design-web), [SC 1.4.8](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)) | یک قاعده، 3xs⇒۱۲px در `.app-page` | **منطبق** |
| خط طول | ۵۰–۷۵ نویسه ([Baymard](https://baymard.com/blog/line-length-readability))، ≤۸۰ ([SC 1.4.8](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)) | سقف `70ch` روی بلوک‌های متن | **منطبق** |
| فوکوس کیبورد | `:focus-visible` ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible)) + ۲px/۳:۱ ([SC 2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)) | حلقهٔ سراسری + واریانت تیره؛ تم‌های پویا نیاز به بازآزمایی | **نزدیک به الگو** |
| دیالوگ و دام | دام + بازگردانی ([SC 2.4.7](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)) | `useFocusTrap` در ۶ مصرف‌کننده | **منطبق** |
| دارک مود | گزینه نه پیش‌فرض، یکنواخت ([NN/g](https://www.nngroup.com/articles/dark-mode/)) | `darkMode:'class'` + ۱۰۴۴ `dark:` + وصله‌های هدفمند | **نزدیک به الگو** |
| RTL و دادهٔ دوطرفه | ویژگی‌های منطقی + `dir="auto"` ([W3C](https://www.w3.org/International/questions/qa-html-dir)) | ریشه `rtl`، ۶۷ `dir="auto"`، ۷۱۴ `dir="ltr"` | **منطبق** |
| جریان و بازتاب | عدم پوشیدگی، هدف لمسی، ورودی تکراری ([SC 2.4.12](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html), [SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [SC 3.3.7](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html)) | `scroll-mt` توکنی، ۲۰۳ `min-h-[44px]`، جداکردن کارنامه | **منطبق** |
| جدول ستادی / Reflow | مؤلفهٔ هوشمند ([Atlassian Table](https://atlassian.design/components/table/examples), [Fluent 2](https://fluent2.microsoft.design/), [SC 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)) | `DataTable` موجود ولی تعمیم‌نیافته | **نیمه‌منطبق** |

### ۴-۴. نقشهٔ اصلاح اولویت‌بندی‌شده

(استنتاج) اولویت‌بندی بر «اثر بر تکمیل وظیفهٔ روزانهٔ ستادی + انطباق استاندارد» در برابر «هزینه و ریسک پس‌رفت» استوار است. تلاش: **S** ≤ یک روز کاری، **M** ≤ یک هفته، **L** بیش از یک هفته. برخلاف نقشهٔ ۲۲ دسامبر، هیچ ردیف P0 مربوط به «خودِ قرارداد» نیست — چهار مورد پیشین بسته شدند و اکنون P0ها معطوف به «تعمیم به مصرف‌کنندگان باقی‌مانده»اند.

| اولویت | اقدام | توجیه (یافته) | الگوی جهانی برای کپی | تلاش | معیار پذیرش |
| --- | --- | --- | --- | --- | --- |
| **P0-1** | تبدیل ۱۱ `<thead sticky top-0>` نامقید به `dt-head` (یا محدودکردن `sticky` به ظرف مقید) در ۶ فایل مالی/گزارش، با حذف `top-0` درون‌خطی و افزودن گارد «شماری از `<thead sticky top-0>` خارج از ظرف مقید» | ۳-۱؛ سرستون در مالی/گزارش‌ها یا نمی‌چسبد یا زیر سربرگ `z-40` پنهان می‌شود | [SC 2.4.12](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html), [MDN `position`](https://developer.mozilla.org/en-US/docs/Web/CSS/position) | S | در اسکرول جدول ۱۰۰ سطریِ «قاعده‌های تخفیف» در ۱۹۲۰px، سرستون کامل دیده شود؛ `ReportsClient.tsx:1535` یا `dt-head` گیرد یا ظرف مقید؛ شمارش موارد نامقید به صفر رسد |
| **P0-2** | افزودن `scope="row"` به سرستونِ شناسهٔ سطر در جدول‌های ستادی (کد دانشجو، کد حساب، شماره سند) با گارد پوشش حداقلی | ۳-۲؛ ۱۵۸۱ در برابر ۰ | [GOV.UK Table](https://design-system.service.gov.uk/components/table/), [ARIA APG Table](https://www.w3.org/WAI/ARIA/apg/patterns/table/) | M | هر جدول ستادی با ستون شناسه، `scope="row"` روی آن سلول داشته باشد؛ آزمون صفحه‌خوان نام سطر را همراه سلول عددی بخواند |
| **P1-1** | تعمیم لایهٔ `aria-sort` (از `DataTable` یا مؤلفهٔ مستقل `<th>`) به جدول حضور استاد و سپس سایر جدول‌های مرتب‌پذیر ستادی | ۳-۳؛ ۵ از ۱۷۲، و مرتب‌سازی حضور با `<select>` بدون اعلان در `<th>` | [APG Sortable Table](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/), [Atlassian Dynamic Table](https://atlassian.design/components/dynamic-table/examples) | L | هر جدول مرتب‌پذیر سرستونِ فعال با `aria-sort="ascending\|descending"` و دکمهٔ کیبوردی درون `<th>` داشته باشد |
| **P1-2** | ممیزی مرورگری P0-1 در ۱۹۲۰ و ۲۵۶۰px (اسکرین‌شات از مالی، گزارش، حسابداری) و ثبت نتیجه در `docs/DESIGN-SYSTEM.md` | ۳-۱ استنتاج از معناشناسی CSS است | [SC 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) | S | سه سناریو با اسکرین‌شات تأیید یا رد شوند؛ قرارداد «آفست سرستون چسبان» در سند طراحی ثبت شود |
| **P1-3** | ممیزی کنتراست حلقهٔ فوکوس به تفکیک تم دانشگاه (`UniTheme`) و تبدیل رنگ ثابت به متغیر پویا | ۳-۵؛ `globals.css:2244-2249` یک رنگ ثابت دارد | [SC 2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html), [SC 2.4.7](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html) | M | جدول کنتراست هر تم ≥۳:۱؛ در دارک مود واریانت همهٔ تم‌ها پوشش‌داده شود |
| **P2-1** | یکسان‌سازی `aria-label` دیالوگ موبایل `AdminNav.tsx:236` با پراپ `navLabel` | ۳-۴؛ تنها استثنای نقش‌محوری | [M3 Rail](https://m3.material.io/components/navigation-rail/overview) | S | عنوان دیالوگ و `aria-label` آن در همهٔ نقش‌ها یکسان و پویا باشند |
| **P2-2** | تدوین سند «قراردادهای دسکتاپ آفاق» پیوست `docs/DESIGN-SYSTEM.md` با چهار بند: عرض، ارتفاع/آفست چسبان، تراکم و کف تایپوگرافی، قرارداد جدول (`dt-head`, `scope`, `aria-sort`) | درس دو دورهٔ متوالی: قرارداد بدون تعمیم، جزایر خارج از قرارداد می‌سازد | [GOV.UK](https://design-system.service.gov.uk/components/table/), [Fluent 2](https://fluent2.microsoft.design/), [SAP Fiori](https://www.sap.com/design-system/fiori-design-web) | S | سند شامل معیار پذیرش و لینک گاردهای مربوط باشد و به‌عنوان مرجع نسل بعدی صفحه‌ها ثبت شود |

### ۴-۵. جمع‌بندی

(استنتاج) فاصلهٔ امروز با الگوی جهانی دسکتاپ ERP به‌طور محسوسی کمتر از ۲۲ دسامبر است: چهار ردیف P0 پیشین همگی با گارد بسته شدند و آفاق در پوسته، ناوبری نقش‌محور، تراکم، فوکوس، RTL و دارک مود **منطبق** است. آنچه باقی مانده، دیگر «ناهم‌خوانی در قرارداد» نیست بلکه «دنبالهٔ تعمیم» است: ۱۱ جدول خارج از `dt-head`، `scope="row"` صفر، و `aria-sort` در ۵ درصد جدول‌ها. دو ردیف P0 تازه هر دو تلاش S/M دارند و پیش از آنکه قراردادهای بعدی ساخته شوند، ارزان‌ترین زمان برای بستن آن‌هاست.

### یافته‌های کلیدی

- آفاق امروز در سایدبار، عرض، پوستهٔ نقش‌محور، فوکوس، تراکم، RTL، دارک مود و احراز هویت با الگوهای جهانی **منطبق** است.
- تنها بُعد «ناهم‌خوان»، **۱۱ `<thead sticky top-0>` نامقید** خارج از قرارداد `.dt-head` است ([SC 2.4.12](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html), [MDN `position`](https://developer.mozilla.org/en-US/docs/Web/CSS/position)).
- دو شکاف «نیمه‌منطبق» پابرجاست: `scope="row"` صفر و `aria-sort` در ۵ از ۱۷۲ ([GOV.UK](https://design-system.service.gov.uk/components/table/), [APG](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/)).
- نقشهٔ اصلاح تازه ۲ ردیف P0، ۳ ردیف P1 و ۲ ردیف P2 دارد؛ P0-1 تلاش **S** است و مستقماً همان الگوی بسته‌شدهٔ `12b9f8d3` را تعمیم می‌دهد.

---

## <a id="نتیجه‌گیری"></a>نتیجه‌گیری

پرسش آغازین ۲۳ دسامبر این بود: آیا هشت کامیت تازه، یافته‌های گزارش ۲۲ دسامبر را بسته‌اند و دسکتاپ آفاق امروز از الگوهای جهانی پیروی می‌کند؟ پاسخ کوتاه: **چهار P0 قراردادی بسته شدند و با گارد قفل گشتند؛ ولی تعمیم قرارداد به همهٔ جدول‌ها هنوز ناتمام است.**

از شش یافتهٔ ۲۲ دسامبر، چهار مورد **حلشده**اند — آفست سرستون چسبان (`globals.css:534`)، ظرف `.rt-wrap` (`mobile-tables.css:102-105`)، دو `DensityToggle` و قاعدهٔ مرده (`DensityToggle.tsx`, `globals.css:2272-2273`)، و دو قاعدهٔ کف تایپوگرافی (`globals.css:516-519`) — و هر چهار گارد انسجامی در `tests/ui-ux-guards.test.ts:610-630` دارند. دو مورد **باز** مانده‌اند: `scope="row"` صفر در برابر ۱۵۸۱ `scope="col"`، و `aria-sort` محدود به ۵ فایل از ۱۷۲. در کنار آن، پنج حوزهٔ تازه عمدتاً بهبود یافتند: منوی نقش‌محور، پوستهٔ استاد در مسیرهای مشترک (`admin/layout.tsx:158-160,275-299`)، کارنامهٔ مالی جدا (`student/finance/transcript/page.tsx`) و مرتب‌سازی حضور/جلسات، با حفظ لایه‌های دارک مود، RTL، فوکوس و reduced-motion.

اما حسابرسی مستقل، یافتهٔ تازه‌ای را آشکار کرد که از جنس همان درس هفتهٔ پیش است: **۱۱ جدول با `<thead sticky top-0>` درون‌خطی** در شاخهٔ مالی و گزارش‌ها خارج از قرارداد `.dt-head` مانده‌اند (`RulesClient.tsx` به‌تنهایی ۷ مورد) و همان نقص آفست/ظرف را تکرار می‌کنند (`ReportsClient.tsx:1535` حتی از وصلهٔ `.rt-wrap:has(> .dt-head)` مستثناست). نکتهٔ روش‌شناختی این است که این ۱۱ مورد با گارد فعلی قابل دیدن نبودند، چون گاردها «قرارداد درست است» را می‌سنجند، نه «همهٔ مصرف‌کنندگان از قرارداد استفاده می‌کنند». از این‌رو نخستین ردیف P0 نقشهٔ تازه، تبدیل این جزایر به `dt-head` و افزودن گارد شمارش است.

سه جهت برای آینده پیشنهاد می‌شود. نخست، **تعمیم قرارداد جدول**: بستن ۱۱ مورد نامقید، افزودن `scope="row"` و تعمیم `aria-sort`، که همگی با الگوی [GOV.UK](https://design-system.service.gov.uk/components/table/) و [ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/table/) قابل کپی‌اند. دوم، **تأیید مرورگری**: یافتهٔ ۳-۱ از معناشناسی CSS استنتاج شده و P1-2 برای بازآزمایی آن و کنتراست حلقهٔ فوکوس در تم‌های پویا (P1-3) پیشنهاد می‌شود. سوم، **تدوین سند «قراردادهای دسکتاپ آفاق»** پیوست `docs/DESIGN-SYSTEM.md` تا نسل بعدی صفحه‌ها، قرارداد را ارث ببرند نه عادت را.

محدودیت‌ها صریح بماند: یافته‌ها از خوانش کد و منابع مستند به‌دست آمده‌اند، نه از آزمون کاربردپذیری زنده، اسکرین‌خوان یا ممیزی رسمی دسترس‌پذیری. شمارش‌ها با `grep`/`wc` و با قید پسوند فایل (`--include="*.tsx"`) انجام شده و ممکن است خطوط کامنت را بشمارد یا موارد پویا را از دست دهد. هیچ مرورگری اجرا نشد؛ ادعاهای وابسته به رندرکننده (به‌ویژه ۳-۱) با تگ (استنتاج) آمده‌اند. تغییرات درج‌نشدهٔ working tree در `AttendanceMatrixSheet.tsx`، `ProfessorAttendanceClient.tsx` و `ProfessorAvailabilityClient.tsx` در همین نشست خوانده و در یافتهٔ ن۴/۳-۶ لحاظ شده‌اند؛ چون کامیت نشده‌اند، پس از هر بازنویسی working tree بازآزمایی لازم است. سرانجام، این حسابرسی دسکتاپ را پوشش می‌دهد و گزارش موبایلِ همتا (`docs/afagh-mobile-ux-research-report.md`) مرجع سطح لمسی است.

---

## <a id="منابع"></a>منابع

**استانداردها (WCAG 2.2، W3C و ARIA APG)**

1. Understanding SC 1.4.8 Visual Presentation, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)
2. Understanding SC 1.4.10 Reflow, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
3. Understanding SC 2.4.7 Focus Visible, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)
4. Understanding SC 2.4.11 Focus Not Obscured (Minimum), n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)
5. Understanding SC 2.4.12 Focus Not Obscured (Enhanced), n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-enhanced.html)
6. Understanding SC 2.4.13 Focus Appearance, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)
7. Understanding SC 2.5.8 Target Size (Minimum), n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
8. Understanding SC 3.3.7 Redundant Entry, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html)
9. Understanding SC 3.3.8 Accessible Authentication (Minimum), n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html)
10. Setting the dir attribute (qa-html-dir), n.d., W3C Internationalization [پیوند](https://www.w3.org/International/questions/qa-html-dir)
11. Table Pattern, n.d., W3C WAI-ARIA Authoring Practices Guide [پیوند](https://www.w3.org/WAI/ARIA/apg/patterns/table/)
12. Sortable Table Example, n.d., W3C WAI-ARIA Authoring Practices Guide [پیوند](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/)

**سیستم‌های طراحی و مؤلفه‌ها**

13. Navigation rail, n.d., Material Design 3 [پیوند](https://m3.material.io/components/navigation-rail/overview)
14. Table component, n.d., GOV.UK Design System [پیوند](https://design-system.service.gov.uk/components/table/)
15. Table — Examples, n.d., Atlassian Design System [پیوند](https://atlassian.design/components/table/examples)
16. Dynamic Table — Examples, n.d., Atlassian Design System [پیوند](https://atlassian.design/components/dynamic-table/examples)
17. Fluent 2 Design System, n.d., Microsoft [پیوند](https://fluent2.microsoft.design/)
18. SAP Design System — Fiori for Web, n.d., SAP [پیوند](https://www.sap.com/design-system/fiori-design-web)

**پژوهش تجربهٔ کاربری و مستندات فنی**

19. Mega Menus Work Well for Site Navigation, 2017, Nielsen Norman Group [پیوند](https://www.nngroup.com/articles/mega-menus-work-well/)
20. Dark Mode (مرور مطالعات عملکرد بینایی), 2020, Nielsen Norman Group [پیوند](https://www.nngroup.com/articles/dark-mode/)
21. Readability: The Optimal Line Length, 2022, Baymard Institute [پیوند](https://baymard.com/blog/line-length-readability)
22. `:focus-visible` CSS pseudo-class, n.d., MDN Web Docs [پیوند](https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible)
23. `position` CSS property, n.d., MDN Web Docs [پیوند](https://developer.mozilla.org/en-US/docs/Web/CSS/position)

**فروشندگان SIS/ERP**

24. Student Experience Management, n.d., Workday [پیوند](https://www.workday.com/en-us/products/student/student-experience.html)
25. Central Workspace (Ellucian Experience), n.d., Ellucian [پیوند](https://www.ellucian.com/solutions/ellucian-experience)

**یادداشت صحت منابع**: هر ۲۵ پیوند خارجی بالا از فهرست تأییدشدهٔ حسابرسی پیشین بازاستفاده شده‌اند که در نشست نگارش آن با واکشی مستقیم (پاسخ ۲۰۰) بررسی شده بودند؛ در این نشست هیچ نشانی تازه‌ای جعل یا افزوده نشد و تنها همان منابع معتبر به کار رفتند. شواهد داخلی با `مسیر/فایل:خط` استناد شده و همگی در نشست نگارش از مخزن در نسخهٔ `0fa260d8` (به‌همراه تغییرات درج‌نشدهٔ working tree) خوانده شده‌اند.

---

## <a id="یادداشت-انتشار"></a>یادداشت انتشار

- **مبنای نسخه و محدوده**: این بازنویسی کامل از صفر برابر HEAD `0fa260d8` (۲۰۲۶-۱۲-۲۳) و هشت کامیت پس از گزارش ۲۲ دسامبر (`ab21eaf4`, `12b9f8d3`, `70a98544`, `892f796f`, `46f40cef`, `4fd7ea6c`, `f95f90e4`, `0fa260d8`) انجام شد، به‌همراه تغییرات درج‌نشدهٔ working tree در `AttendanceMatrixSheet.tsx`، `ProfessorAttendanceClient.tsx`، `ProfessorAvailabilityClient.tsx` و `tests/ui-ux-guards.test.ts`. گارد `tests/ui-ux-guards.test.ts` در همین نشست اجرا و **۲۳۸ قبول / ۰ رد** تأیید شد.
- **وضعیت بازبینی**: هر فصل یک دور بازبینی درون‌فرایندی داشت. سه تصحیح در بازبینی اعمال شد: (۱) شمارش `<table>` از ۲۸۲ به **۲۷۳ در `.tsx`** تصحیح شد، چون ۹ مورد نخست رشته‌های قالبِ سندسازی در فایل‌های `.ts` (`doc-template.ts`, `export-doc.ts`, `report-export-core.ts`, `equivalence-form.ts`) بودند و نباید با عناصر JSX برابر شمرده می‌شدند؛ (۲) یافتهٔ ۳-۱ به دو دستهٔ «۱۳ مورد در ظرف مقید (درست)» و «۱۱ مورد در ظرف نامقید (باز)» تفکیک شد تا از اتهام نادرست به ظرف‌های مقید جلوگیری شود؛ (۳) دو نمونهٔ `DensityToggle` در مدیریت، بر خلاف گزارش پیشین، **هم‌وضعیت** (نه واگرا) ارزیابی و به ملاحظهٔ جزئی تنزل یافت.
- **چرخهٔ کار و صداقت همکاری**: این گزارش با چرخهٔ کامل (Workflow A) و شش نقش تدوین شد — پژوهشگر موضوع ← برنامه‌ریز ← پژوهش عمیق هر فصل ← بازبین ← نویسندهٔ گزارش ← ناشر. در این نشست ابزار فراخوانی همکار مستقل در دسترس نبود؛ بنابراین هر شش نقش **در یک فرایند و به‌صورت ترتیبی درون‌فرایندی** اجرا شدند و **هیچ ادعایی برای همکار مستقل جعل نشد**.
- **شمارش منابع**: **۲۵ نشانی خارجی یکتا** (۱۲ استاندارد/APG، ۶ سیستم طراحی، ۵ پژوهش/مستندات فنی، ۲ فروشندهٔ SIS) — همگی از فهرست تأییدشدهٔ پیشین، بدون جعل یا نشانی تازه.
- **روش شمارش کمی**: شمارش‌ها با `grep`/`wc` روی `afagh-next/src` با قید `--include="*.tsx"` (یا `.ts`/`.css` بسته به مورد) گرفته شد. شمارش `<table>` شامل یک ارجاع متنی در کامنت `DataTable.tsx:11` است که در متن تصحیح شد. طبقه‌بندی `<thead>` چسبان بر اساس خواندن ۶ خط بالادست هر مورد و جست‌وجوی `max-h-*`/`overflow-auto`/`overflow-y-auto` بوده است.
- **عدم تغییر کد**: جز همین فایل report، هیچ فایل دیگری توسط این نشست ویرایش نشد و هیچ کامیتی ساخته نشد.
- **محدودیت‌ها**: بدون اجرای مرورگر، صفحه‌خوان یا آزمون کاربردپذیری زنده. توصیه می‌شود ردیف P0-1 (و تأیید مرورگری P1-2) پیش از اعمال در ۱۹۲۰ و ۲۵۶۰px با اسکرین‌شات بازآزمایی شوند و تغییرات درج‌نشدهٔ working tree پس از تثبیت، مجدداً حسابرسی گردند.

---

> این گزارش توسط تیم تحقیق عمیق AI تولید شده است؛ تصمیم‌های مهم را پیش از اجرا با کارشناس انسانی تأیید کنید. صحت و تازگی منابع خارجی را در کاربردهای حساس دوباره بررسی کنید. شواهد داخلی با ارجاع `مسیر:خط` آمده و به نسخهٔ `0fa260d8` گره خورده است؛ پس از هر کامیت تازه، بازآزمایی لازم است.

---

> این گزارش توسط تیم تحقیق عمیق AI تولید شده است؛ تصمیم‌های مهم را پیش از اجرا با کارشناس انسانی تأیید کنید. صحت و تازگی منابع خارجی را در کاربردهای حساس دوباره بررسی کنید. شواهد داخلی با ارجاع `مسیر:خط` آمده و به نسخهٔ `0fa260d8` گره خورده است؛ پس از هر کامیت تازه، بازآزمایی لازم است.
