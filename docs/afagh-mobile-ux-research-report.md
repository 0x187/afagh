# حسابرسی تازهٔ تجربهٔ موبایل سامانهٔ جامع آفاق — بازبینی از صفر

- **تاریخ:** 2026-12-22 (۱۴۰۵/۱۰/۰۱)
- **مبنای کد:** `afagh-next` در HEAD `c6aa6add`
- **حالت اجرا:** بازبینی کامل از صفر (Workflow A) — گزارش پیشین (۱۴۰۵/۰۹/۳۰) صرفاً «موضوعِ مقایسه» است، نه شاهد
- **دامنه:** تجربهٔ موبایل (≤۷۶۸px و ≤۶۴۰px) در ۶ کارتابل + سطوح عمومی؛ آزمون آنلاین به‌صورت ویژه

---

## فهرست مطالب

- [چکیدهٔ اجرایی](#abstract)
- [روش، دامنه و محدودیت‌ها](#method)
- [فصل ۱ — معماری موبایل فعلی و نقاط قوت](#ch-1)
  - [۱-۱ پوستهٔ مشترک: کرومِ یکپارچه در پنج کارتابل](#ch-1-1)
  - [۱-۲ ناوبری: ۳–۵ مقصد ثابت + شیت «بیشتر»](#ch-1-2)
  - [۱-۳ سیستم چهارلایهٔ جدول و لایهٔ دسترس‌پذیری](#ch-1-3)
  - [۱-۴ آزمون آنلاین: پالت ۴۴px، متن ≥۱۴px، بنر صادقانه، حل تعارض](#ch-1-4)
  - [۱-۵ PWA، آفلاین و سنجش میدانی](#ch-1-5)
  - [۱-۶ گاردهای خودکار: ۲۰۶ سنجهٔ اجرایی](#ch-1-6)
- [فصل ۲ — وضعیت یافته‌های گزارش پیشین: حل‌شده و باقی‌مانده](#ch-2)
  - [۲-۱ جدول وضعیت یافته‌های پیشین](#ch-2-1)
  - [۲-۲ یافته‌های تازهٔ این بازبینی](#ch-2-2)
- [فصل ۳ — چالش‌های فعلی به تفکیک پرتال](#ch-3)
- [فصل ۴ — مقایسهٔ الگوهای جهانی و نقشهٔ اصلاح P0/P1/P2](#ch-4)
  - [۴-۱ مقایسهٔ چندبُعدی](#ch-4-1)
  - [۴-۲ مقایسهٔ آزمون آنلاین با Moodle/LMS](#ch-4-2)
  - [۴-۳ نقشهٔ اصلاح اولویت‌بندی‌شده](#ch-4-3)
- [نتیجه‌گیری](#conclusion)
- [منابع](#refs)
- [یادداشت انتشار](#release)

---

<a id="abstract"></a>
## چکیدهٔ اجرایی

این گزارش، حسابرسی تجربهٔ موبایل «سامانهٔ جامع آفاق» را **از صفر** و بر پایهٔ کدِ `afagh-next` در `c6aa6add` بازنویسی می‌کند. گزارش پیشین (۱۴۰۵/۰۹/۳۰) در این بازبینی شاهد نیست؛ فقط «موضوع مقایسه» است و ۲۵ یافتهٔ آن ردیف‌به‌ردیف با کد امروز تطبیق داده شده است.

**(واقعیت) سه یافتهٔ محوری:**

1. **پوستهٔ موبایل یکپارچه شد.** پنج کارتابل (دانشجو، استاد، مدیر گروه، مراقب، دانش‌آموخته) و مدیریت، امروز یک کروم مشترک دارند: قرص «منو» بالا-راست با `min-h-[44px]`، شیت پایین با دام فوکوس، نوار پایین ۴ مقصدی + «بیشتر»، و ابزارهای سربرگ که در موبایل داخل شیت آمده‌اند (`src/components/portal/MobilePortalNav.tsx:114,175`، `src/app/professor/ProfessorNav.tsx:119`). این الگو با سقف ۳–۵ مقصدِ [Material Design 3](https://m3.material.io/components/navigation-bar/overview) و کف ۲۴px/پیشرو ۴۴pxِ [WCAG 2.2 SC 2.5.8/2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) هم‌راستاست.
2. **دستاوردها با تست قفل شده‌اند.** اجرای `tests/ui-ux-guards.test.ts` در `2026-12-22` نتیجهٔ **«۲۰۶ قبول / ۰ رد»** داد؛ از جمله ۲۷۲/۲۷۲ جدول با `caption` و همهٔ `th` با `scope`، نبود `text-[10px]/[11px]`، نبود دیالوگ بومی، و برابری کروم موبایل پنج کارتابل. این «قاعدهٔ اجراییِ نسخه‌پذیر» تفاوت اصلی با گزارش پیشین است.
3. **هشت ریسک تازه روی سطح باقی مانده است.** پرمخاطره‌ترین‌ها: ۲۵ رشتهٔ مخدوش فارسی در ۸ فایل (از جمله عنوان بخش میان‌برهای صفحهٔ اول دانشجو، `src/app/student/page.tsx:199-203`)؛ نبودِ هیچ ورودی موبایلی برای مرکز اعلان (زنگ زیر `hidden lg:flex`، `src/app/student/layout.tsx:238-239`)؛ و رفتن نوار نظارت آزمون زیر نوار پایین کارتابل (`ExamGuard.tsx:271` با `z-30` در برابر `StudentNav.tsx:155` با `z-50`) که دکمهٔ «تمام‌صفحه» را در بحرانی‌ترین لحظه می‌پوشاند.

**(استنتاج) داوری کلی:** آفاق از نظر «معماری موبایل» به بلوغ رسیده و از نظر «کف اندازه و نقطهٔ اتصال» ناقص است. مسئلهٔ امروز، نبودِ الگو نیست؛ **پنهان‌شدن چند کنترل حیاتی در لایه‌های شرطی** (`hidden lg:*`، `hidden sm:block`، `z-index`) و **کف تایپوگرافی موبایل** است. نقشهٔ اصلاح این گزارش ۱۴ اقدام دارد (۴ × P0، ۶ × P1، ۴ × P2) که هیچ‌کدام بازنویسی معماری نیست و مجموع تلاش آن‌ها «۷ کوچک، ۶ متوسط، ۱ بزرگ» برآورد می‌شود.

**وضعیت یافته‌های پیشین:** ۱۸ حل‌شده، ۷ جزئی حل‌شده، ۰ باز. سه مورد از «جزئی‌ها» همان‌هایی هستند که به ریسک‌های تازهٔ بالا تبدیل شده‌اند (اعلان، ویترین، تایپوگرافی).

---

<a id="method"></a>
## روش، دامنه و محدودیت‌ها

**شاهدهای این گزارش:**

1. **کدِ زنده:** خواندن مستقیم فایل‌های `afagh-next/src/**` در `c6aa6add`؛ هر ادعای داخلی با `مسیر:خط` مستند شده است.
2. **تاریخ تغییرات:** `git log --oneline -25` و بررسی کامیت‌هایی که رفتار موبایل را تغییر داده‌اند (`975e2e7a`, `60a696ae`, `94402a9e`, `772185b4`, `ffda1205`, `b497819b`, `a09992c1`, `683145e8`, `403bb39f`, `f90b806f`, `269f3729`, `00a96be9`, `395045bb`, `6ad48744`, `62e616d5`, `c6aa6add`).
3. **اجرای گاردها:** `npx tsx tests/ui-ux-guards.test.ts` → ۲۰۶ قبول / ۰ رد.
4. **شمارش‌های کمی:** شمارش `page.tsx`، `text-3xs`/`text-2xs`، `text-[8px]`/`[9px]`، `aria-hidden`، `dir="auto"`، `caption`/`scope` و موارد مخدوش با جست‌وجوی متنی روی `src`.
5. **منابع بیرونی:** ۳۴ نشانی یکتای بیرونی، همه از فهرست منابعِ تأییدشدهٔ گزارش‌های پیشین همین مخزن (WCAG، W3C i18n، MDN، NN/g، Baymard، Material 3، SAP Fiori، Fluent 2، GOV.UK، Atlassian، ARIA APG، MoodleDocs، Ellucian، Workday، Instructure، Rutgers، Fresno State، Glasgow). **هیچ نشانی در این بازبینی ساخته یا حدس زده نشده است.**

**محدودیت‌ها (صادقانه):**

- **(استنتاج)** ارتفاع‌های محاسبه‌شده (مثل «~۳۲px» برای دکمهٔ `py-1.5 text-sm`) از کلاس‌های Tailwind برآورد شده‌اند، نه از اندازه‌گیری در دستگاه واقعی.
- آزمون صفحه‌خوان، بزرگ‌نمایی ۲۰۰٪ و آزمون ۳۲۰px روی دستگاه واقعی انجام نشده است؛ داوری‌های مربوط به Reflow و Resize Text «نیازمند آزمون» علامت خورده‌اند.
- منابع بیرونی در این اجرا به‌صورت زنده واکشی نشدند (شبکه ناپایدار بود) و از فهرست تأییدشدهٔ پیشین استفاده شد؛ برای تصمیم‌های حقوقی/استخدامی، بازبینی تاریخ به‌روزرسانی منابع لازم است.
- این بازبینی فقط موبایل را می‌سنجد؛ لایهٔ دسکتاپ در گزارش جداگانه‌ای بررسی شده و در اینجا تنها جایی آمده که با موبایل هم‌پوشانی دارد.

---

<a id="ch-1"></a>
## فصل ۱ — معماری موبایل فعلی و نقاط قوت

**طرح دعوی (استنتاج):** تجربهٔ موبایل آفاق دیگر «مجموعه‌ای از اصلاحات موردی» نیست؛ در بازهٔ میان گزارش پیشین و `c6aa6add` یک **پوستهٔ موبایلِ مشترک** ساخته شده که پنج کارتابل را روی یک الگوی واحد (قرص «منو» بالا-راست + شیت پایین + نوار پایین ۴ مقصدی + «بیشتر») نشانده و قواعدش با تست خودکار قفل شده است. ارزش این معماری نه در تعداد مؤلفه‌ها، بلکه در این است که «رفتار موبایل» از «صفحه» جدا شده: هر تغییر در `MobilePortalNav`، `mobile-tables.css` و `MobileTableEnhancer` هم‌زمان به همهٔ کارتابل‌ها می‌رسد.

<a id="ch-1-1"></a>
### ۱-۱ پوستهٔ مشترک: کرومِ یکپارچه در پنج کارتابل

- **(واقعیت)** ریشهٔ سند با `<html lang="fa" dir="rtl">` و `viewport` با `width: device-width, initialScale: 1` تنظیم شده و `manifest` اعلام شده است — `src/app/layout.tsx:30`، `src/app/layout.tsx:25`، `src/app/layout.tsx:17`.
- **(واقعیت)** لینک «پرش به محتوای اصلی» در ریشه و بیرون از جریان صفحه است — `src/app/layout.tsx:59`؛ مقصد آن در هر شش پوسته `<main id="main" tabIndex={-1}>` است (نمونه: `src/app/proctor/layout.tsx:112`، `src/app/group-manager/layout.tsx:124`، `src/app/alumni/layout.tsx:69`).
- **(واقعیت)** دکمهٔ «منو» در همهٔ کارتابل‌ها یک شکل است: قرصِ `fixed top-3 right-3 z-40 … min-h-[44px] … px-3 py-2 text-xs` — `src/app/student/StudentNav.tsx:146`، `src/app/professor/ProfessorNav.tsx:119`، `src/components/portal/MobilePortalNav.tsx:114`، `src/app/admin/AdminNav.tsx:154`.
- **(واقعیت)** برای اینکه این قرص روی هویت سربرگ نیفتد، هر پوسته یک «جای‌بین» رزرو می‌کند: `w-20 shrink-0 lg:hidden` در دانشجو/استاد/مدیرگروه/مراقب/دانش‌آموخته و `w-14 … lg:hidden` در مدیریت — `src/app/student/layout.tsx:167`، `src/app/proctor/layout.tsx:61`، `src/app/group-manager/layout.tsx:74`، `src/app/alumni/layout.tsx:28`، `src/app/admin/layout.tsx:199`.
- **(واقعیت)** ابزارهای سربرگ (نیمسال، کارتابل، تم، خروج) در موبایل با `hidden lg:flex` از سربرگ بیرون و داخل شیت می‌آیند — `src/app/professor/layout.tsx:159`، `src/app/admin/layout.tsx:242` و `:248`، `src/app/proctor/layout.tsx:83`، `src/app/alumni/layout.tsx:42`، `src/app/group-manager/layout.tsx:100`.
- **(واقعیت)** شیت‌ها دیالوگ واقعی‌اند: `role="dialog" aria-modal="true"` + دام فوکوس مشترک `useFocusTrap` + بستن با Escape + قفل اسکرول — `src/components/portal/MobilePortalNav.tsx:54,175`، `src/app/professor/ProfessorNav.tsx:72,178`، `src/app/admin/AdminNav.tsx:81`، هوک: `src/components/ui/useFocusTrap.ts`.
- **(واقعیت)** بازخورد سراسری جایگزین دیالوگ‌های بومی شده است: `ToastProvider`/`ConfirmProvider` در ریشه (`src/app/layout.tsx:71-73`) و گاردِ «هیچ alert/confirm بومی نماند» (`tests/ui-ux-guards.test.ts:106-130`).
- **(واقعیت)** سربرگ‌ها دیگر می‌شکنند: مراقب `sticky top-0` + `flex-wrap` دارد (`src/app/proctor/layout.tsx:56-57`) و مدیرگروه هم `flex-wrap` (`src/app/group-manager/layout.tsx:69`).

<a id="ch-1-2"></a>
### ۱-۲ ناوبری: ۳–۵ مقصد ثابت + شیت «بیشتر»

- **(واقعیت)** نوار پایین دانشجو دقیقاً چهار مقصد ثابت دارد (`/student`, `/student/enroll`, `/student/transcript`, `/student/finance`) — `src/app/student/StudentNav.tsx:43`؛ استاد چهار مقصد (`داشبورد`, `برنامه`, `حضور`, `نمرات`) — `src/app/professor/ProfessorNav.tsx:45-50`؛ مدیرگروه چهار مقصد — `src/app/group-manager/GroupManagerNav.tsx:39-44`.
- **(واقعیت)** جای پنجم نوار، دکمهٔ «بیشتر» است که همان شیت را باز می‌کند — `src/components/portal/MobilePortalNav.tsx:149-169`، `src/app/professor/ProfessorNav.tsx:153-173`.
- **(واقعیت)** محتوای شیت از **همان دادهٔ سایدبار دسکتاپ** می‌آید (`STUDENT_GROUPS`, `PROFESSOR_GROUPS`, `PROCTOR_GROUPS`, `ALUMNI_GROUPS` در `src/lib/portal-nav.ts:54` به بعد) و مقصدهای موجود در نوار پایین از شیت حذف می‌شوند تا شیت «سایر مقاصد» بماند — `src/components/portal/MobilePortalNav.tsx:70-74`، `src/app/student/StudentNav.tsx:89-100`.
- **(واقعیت)** تطبیق مقصد فعال با **بلندترین پیشوند + گارد اسلش** انجام می‌شود تا مثلاً `/professor/thesis-research-areas` و `/professor/thesis-requests` هر دو روشن نشوند — `src/app/professor/ProfessorNav.tsx:73-78`، `src/components/portal/MobilePortalNav.tsx:59-65`؛ و همین قاعده برای شش فایل ناوبری با تست قفل شده است (`tests/ui-ux-guards.test.ts:438-441`).
- **(واقعیت)** مقصد فعال با `aria-current="page"` اعلام می‌شود — `src/components/portal/MobilePortalNav.tsx:137`، `src/app/professor/ProfessorNav.tsx:141`.
- **(واقعیت)** شمارندهٔ «در انتظار اقدام» روی ردیف‌های شیت هست — `src/components/portal/MobilePortalNav.tsx:92-99`.
- **(استنتاج)** با این ساختار، هر مقصد از هر صفحه حداکثر **دو لمس** فاصله دارد (نوار پایین یا شیت) و سقف ۳–۵ مقصدِ الگوی جهانی رعایت شده است.

<a id="ch-1-3"></a>
### ۱-۳ سیستم چهارلایهٔ جدول و لایهٔ دسترس‌پذیری

- **(واقعیت)** «طرح چهارلایه» در یک فایل CSS متمرکز است: مدل ۱ (کارت به‌ازای سطر برای `table.rt`) `src/styles/mobile-tables.css:19-69`؛ کف هدف لمسی ۴۴px برای دکمه/لینک/ورودی داخل جدول و کارت `:75-88`؛ مدل ۲ (`rt--scroll` با ستون اول چسبان) `:97-111`؛ پنهان‌کردن نمای دسکتاپ (`.mc-desktop`) `:117-121`؛ کارت واقعی (`.mc-list/.mc-card`) `:127-225`؛ نوار تب و نوار عملیات پایین `:280-325`.
- **(واقعیت)** همهٔ قواعد با `@media screen` مقید شده‌اند تا چاپ A4 (عرض مؤثر ~۷۴۱px) جدول را به کارت نشکند — توضیح صریح در `src/styles/mobile-tables.css:9-16`.
- **(واقعیت)** ترازِ فارسی در کارت‌ها با `text-align: start` و فاصلهٔ برچسب با `margin-inline-start` است (نه left) — `src/styles/mobile-tables.css:48-51,62`؛ و همین با تست منفی قفل شده (`tests/ui-ux-guards.test.ts:94-96`).
- **(واقعیت)** تزریق برچسب ستون‌ها فقط روی صفحه‌های ≤۷۶۸px و در زمان بی‌کاری مرورگر انجام می‌شود — `src/components/MobileTableEnhancer.tsx:25,53-57`.
- **(واقعیت)** پوشش دسترس‌پذیری جدول‌ها اکنون کامل است: هر `<table>` در `src/**/*.tsx` دارای `<caption>` و هر `<th>` دارای `scope` است؛ اجرای تست در `2026-12-22` نتیجهٔ «۲۰۶ قبول / ۰ رد» داد و شمارش خودِ تست ۲۷۲ جدول را گزارش کرد (`tests/ui-ux-guards.test.ts:461-499`).
- **(واقعیت)** وضعیت مرتب‌سازی با `aria-sort` به صفحه‌خوان اعلام می‌شود و نشانهٔ بصری `aria-hidden` است — `src/components/DataTable.tsx:113-116` و `:256`.
- **(واقعیت)** سرستون چسبان دسکتاپ (`.dt-head`) و تراکم فشرده/راحت با `data-table-density` فقط روی `screen` و ≥۷۶۹px اعمال می‌شود — `src/app/globals.css:528-536` و `:547-554`؛ کلید تراکم در فوتر سایدبار مشترک پرتال‌ها هم هست (`src/components/portal/PortalNav.tsx:126`).
- **(واقعیت)** ارقام جدول‌ها `tabular-nums` گرفته‌اند — `src/app/globals.css:556-559`.
- **(واقعیت)** ۹ کلاینت ستادی و کارتابل حضور استاد نمای کارتی موبایل دارند (`MobileCardList` یا کارت دستی): `src/app/admin/students/StudentsManagerClient.tsx`، `src/app/admin/finance/FinanceTable.tsx`، `src/app/professor/attendance/ProfessorAttendanceClient.tsx:1155` (`space-y-3 md:hidden`).

<a id="ch-1-4"></a>
### ۱-۴ آزمون آنلاین: پالت ۴۴px، متن ≥۱۴px، بنر صادقانه، حل تعارض

- **(واقعیت)** پالت شمارهٔ سؤال `h-11 w-11` (۴۴px) است — `src/app/student/online-exams/attempt/[attemptId]/AttemptRunner.tsx:531`؛ و تست، همین رشته را در سطح فایل الزام می‌کند (`tests/ui-ux-guards.test.ts:204`).
- **(واقعیت)** هیچ `text-2xs`/`text-3xs` در چهار فایل مسیر آزمون نمانده و هیچ `text-xs` در `AttemptRunner` نمانده — گاردهای `tests/ui-ux-guards.test.ts:200-203` و `:457-458`؛ یعنی متن جریان آزمون ≥۱۴px است.
- **(واقعیت)** `backdrop-blur` از نوار نظارت حذف شده (توضیح در `src/app/student/online-exams/attempt/[attemptId]/ExamGuard.tsx:270`) و نوار با پس‌زمینهٔ `bg-white/95` و متن `text-sm` رندر می‌شود (`ExamGuard.tsx:271`).
- **(واقعیت)** فهرست آزمون‌ها در موبایل **کارت** است نه جدول ۷ ستونه: `src/app/student/online-exams/StudentExamsClient.tsx:153-181` (کارت‌ها) و `:183-222` (جدول `mc-desktop` که فقط در دسکتاپ/چاپ دیده می‌شود).
- **(واقعیت)** «نشان شرط اجرا» پیش از شروع به دانشجو گفته می‌شود: SEB / قفل پایه / بدون قفل / وب‌کم / تایمردار — `src/app/student/online-exams/StudentExamsClient.tsx:51-67`، و داده‌اش از `webcamRequired` در `src/lib/online-exam-attempt-engine.ts:876,963` می‌آید.
- **(واقعیت)** بنر «ارسال ناموفق» پایدار و صادقانه است: `role="alert"`، شمارهٔ تلاش، و متن متفاوت بر اساس سطح نظارت (در آزمون نظارت‌شده ادعای «ذخیره در حافظهٔ محلی» نمی‌کند) — `AttemptRunner.tsx:549-564`؛ شمارنده در `:292,297` افزایش می‌یابد و در `:287` صفر می‌شود.
- **(واقعیت)** حل تعارض سؤال‌به‌سؤال: کلاینت `seq` و `actionAt` (با اصلاح انحراف ساعت سرور) می‌فرستد (`AttemptRunner.tsx:90-92,127-133,162-163`)؛ سرور نوشتن کهنه را با کد `STALE_ANSWER` رد می‌کند و گارد ۱۰ ثانیه‌ای دارد (`src/lib/online-exam-attempt-engine.ts:523-559`)؛ کلاینت پاسخ کهنه را از صف حذف می‌کند و صادقانه اعلام می‌کند (`AttemptRunner.tsx:137-141`).
- **(واقعیت)** بافر محلی پاسخ فقط برای آزمونِ بدون نظارت (`level === 'NONE'`) مجاز است؛ در `BASIC/STRICT` بافرِ کهنه پاک می‌شود و بازیابی نمی‌گردد — `AttemptRunner.tsx:96-99,106-115,164-169`؛ و ادغام محلی/سرور نیز حاشیهٔ ۱۰ ثانیه دارد (`:185-195`).
- **(واقعیت)** دورهٔ ذخیرهٔ خودکار ۳ ثانیه (`AttemptRunner.tsx:224-227`) و ضربان حضور ۴۰ ثانیه با پنجرهٔ ۶۰ ثانیه‌ای سرور (`:231-242`) است.
- **(واقعیت)** پیش از شروع آزمون قفل‌دار، صفحهٔ پیش‌پرواز و دانلود فایل SEB وجود دارد — `StudentExamsClient.tsx:69-89` و `AttemptRunner.tsx:404-434`.
- **(واقعیت)** اعلان‌های آزمون (ثبت آزمون، انتشار نمره) در هستهٔ ارسال/تصحیح emit می‌شوند و ترجیح کاربر را احترام می‌گذارند — `tests/ui-ux-guards.test.ts:239-256` (شاهد: `notifyExamSubmit`، `EXAM_SUBMITTED`، `EXAM_GRADE_PUBLISHED`، `user_notification_prefs`، مهاجرت `drizzle/0184_user_notification_prefs.sql`).

<a id="ch-1-5"></a>
### ۱-۵ PWA، آفلاین و سنجش میدانی

- **(واقعیت)** `manifest` نصب‌پذیر است: `display: standalone`, `orientation: portrait`, `lang: fa`, `dir: rtl`, آیکون maskable و **چهار میان‌بر** (کارتابل/برنامه/کارنامه/مالی) — `public/manifest.webmanifest`.
- **(واقعیت)** Service Worker سبک و «شبکه‌اول» است با صفحهٔ جانشین آفلاین — `public/sw.js:11-56` (`CACHE='afagh-static-v2'`, `OFFLINE='/offline.html'`).
- **(واقعیت)** اسنپ‌شات آفلاین فقط‌خواندنی و فقط برای دانشجو mount می‌شود: `src/app/student/layout.tsx:287`؛ منطق همگام‌سازی ۱۵ دقیقه‌ای، واکنش به `online/offline` و `visibilitychange` در `src/components/PwaOfflineSync.tsx:21-23,57-128`؛ و صریحاً «هیچ عملیات حساسی در صف آفلاین قرار نمی‌گیرد» (`:17-18`).
- **(واقعیت)** نصب‌پذیری با `PwaInstallPrompt` و ثبت با `PwaRegister` در ریشه انجام می‌شود (`src/app/layout.tsx:62-63`) و محافظ «باندل کهنه» (`VersionGuard`) هم mount است (`:65`).
- **(واقعیت)** سنجهٔ میدانی LCP/INP/CLS به‌صورت بی‌نام و پیش‌فرض خاموش جمع می‌شود — `src/components/RumCollector.tsx` و `src/app/layout.tsx:68`.
- **(واقعیت)** فونت‌ها پیش‌بارگذاری می‌شوند (۴۰۰/۷۰۰/۹۰۰ فارسی و لاتین) و اسکریپت ضدفلشِ حالت شب پیش از paint اجرا می‌شود — `src/app/layout.tsx:35-56`.

<a id="ch-1-6"></a>
### ۱-۶ گاردهای خودکار: ۲۰۶ سنجهٔ اجرایی

- **(واقعیت)** فایل `tests/ui-ux-guards.test.ts` (۵۰۱ سطر) دستاوردهای UX را با خواندن مستقیم فایل‌ها می‌سنجد و در اجرای `2026-12-22` نتیجهٔ **«✓ ۲۰۶ قبول / ۰ رد»** داد.
- **(واقعیت)** این گاردها شامل: توکن‌های تیلویند (`:56-60`)، فوکوس/پرش/کاهش حرکت (`:69-73`)، نبود `text-[10px]/[11px]` (`:99-104`)، نبود دیالوگ بومی (`:117-130`)، `loading.tsx` هر شش شاخه (`:90-92`)، برابری کروم موبایل پنج کارتابل (`:363-410`)، قواعد آزمون (`:189-256`)، و caption/scope همهٔ جدول‌ها (`:461-499`).
- **(استنتاج)** این تفاوت اصلی با گزارش پیشین است: در گزارش قبلی این موارد «توصیه» بودند؛ امروز «قاعدهٔ اجراییِ نسخه‌پذیر»اند و شکستنشان تست را قرمز می‌کند.

### یافته‌های کلیدی فصل ۱

- کروم موبایلِ یکپارچه در پنج کارتابل با یک شکل دکمهٔ «منو» و جای‌بین رزرو‌شده در سربرگ (`src/components/portal/MobilePortalNav.tsx:114`، `src/app/student/layout.tsx:167`).
- ناوبری ۴+«بیشتر» با دادهٔ مشترک سایدبار و گارد اسلش برای تب فعال (`src/lib/portal-nav.ts`, `tests/ui-ux-guards.test.ts:438-441`).
- کف ۴۴px در کارت‌های جدول و ۴۴px برای پالت سؤال آزمون (`src/styles/mobile-tables.css:75-88`, `AttemptRunner.tsx:531`).
- پوشش ۱۰۰٪ `caption`/`scope` روی ۲۷۲ جدول و `aria-sort` در `DataTable` (`tests/ui-ux-guards.test.ts:496-497`, `src/components/DataTable.tsx:115`).
- حل تعارض پاسخ با `seq`/`actionAt` و کد `STALE_ANSWER` (`src/lib/online-exam-attempt-engine.ts:523-559`).
- بافر محلی فقط برای آزمون بدون نظارت (`AttemptRunner.tsx:164-169`).

### چکیدهٔ داده‌های فصل ۱

| شاخص | مقدار | شاهد |
| --- | --- | --- |
| صفحه‌های مسیر (`page.tsx`) | ۲۲۹ | شمارش `src/app` |
| کارتابل‌های با کروم یکپارچهٔ موبایل | ۵ (دانشجو، استاد، مدیرگروه، مراقب، دانش‌آموخته) + مدیریت | `MobilePortalNav.tsx:104-249`, `AdminNav.tsx:236-246` |
| مقصدهای نوار پایین | ۴ + «بیشتر» | `StudentNav.tsx:43`, `ProfessorNav.tsx:45-50` |
| جدول‌های دارای `caption` | ۲۷۲ از ۲۷۲ | `tests/ui-ux-guards.test.ts:496` |
| کف هدف لمسی کارت جدول | ۴۴px | `src/styles/mobile-tables.css:86` |
| اندازهٔ پالت سؤال | ۴۴×۴۴px | `AttemptRunner.tsx:531` |
| کف متن جریان آزمون | ۱۴px (`text-sm`) | `tests/ui-ux-guards.test.ts:457` |
| سنجه‌های گارد UX | ۲۰۶ قبول / ۰ رد | اجرای `npx tsx tests/ui-ux-guards.test.ts` |
| `text-3xs` / `text-2xs` در کد | ۱۰۹۴ / ۲۰۲۸ مورد | شمارش `src/**/*.tsx` |
| `text-[8px]` / `text-[9px]` | ۲۸ / ۷۹ مورد (عمدتاً اسناد چاپی) | شمارش `src/**/*.tsx` |

---

<a id="ch-2"></a>
## فصل ۲ — وضعیت یافته‌های گزارش پیشین: حل‌شده و باقی‌مانده

**طرح دعوی (استنتاج):** گزارش پیشین (۱۴۰۵/۰۹/۳۰) ۲۵ ردیف قابل‌ردیابی داشت (۷ چالش پرتالی + ۱۱ ردیف نقشهٔ اصلاح + ۷ ردیف آزمون آنلاین). در `c6aa6add` **هیچ ردیفی کاملاً باز نمانده**، اما ۷ ردیف «جزئی حل‌شده» است؛ یعنی مسئلهٔ اصلی رفع شده و ریسک به لایهٔ دیگری (تایپوگرافی موبایل، دسترس‌پذیری اعلان، ادغام داده) منتقل شده است. این فصل تنها جایی است که گزارش پیشین به‌عنوان «موضوع مقایسه» استفاده می‌شود، نه شاهد.

<a id="ch-2-1"></a>
### ۲-۱ جدول وضعیت یافته‌های پیشین

| شناسه | یافتهٔ گزارش پیشین | وضعیت | شاهد امروز در کد |
| --- | --- | --- | --- |
| P0-1 | باگ `startsWith` در تعیین تب فعال (دو تب هم‌زمان روشن) | **حل‌شده** | گارد اسلش در `src/components/portal/MobilePortalNav.tsx:62`، `src/app/student/StudentNav.tsx:83`، `src/app/professor/ProfessorNav.tsx:78`؛ تست شش‌فایلی `tests/ui-ux-guards.test.ts:438-441` |
| P0-2 | هدف لمسی دکمه‌های جدول و دکمهٔ QR حضور (۱۶–۳۲px) | **حل‌شده** | کف ۴۴px روی همهٔ کنترل‌های داخل جدول/کارت در موبایل `src/styles/mobile-tables.css:75-88`؛ دکمه‌ها و سربرگ‌های بازشوی QR `src/app/p/[code]/page.tsx:162,354,575` |
| P0-3 | ایموجی‌های تزئینی بدون `aria-hidden` | **حل‌شده** | ۱۶۳۴ مورد `aria-hidden` در `src/**/*.tsx`؛ نمونه: `MobilePortalNav.tsx:90`، `ProfessorNav.tsx:103`، `src/app/student/page.tsx:174`؛ کامیت `f90b806f` |
| P0-4 | جدول پهن به‌جای کارت در حضور/رونوشت (`MobileCardList` بلااستفاده) | **جزئی حل‌شده** | `MobileCardList` در ۸ کلاینت ستادی + کارت دستی حضور استاد (`src/app/professor/attendance/ProfessorAttendanceClient.tsx:1155`)؛ اما کارت حضور مراقب ۹ فیلد دارد (`src/app/proctor/ProctorExamAttendanceClient.tsx:298-360`) |
| P0-5 | بافت‌های اسکرول تودرتو در پوسته | **حل‌شده** | تست منفی برای پنج پوسته: نبود `overflow-y-auto` و وجود `overflow-x-hidden` (`tests/ui-ux-guards.test.ts:452-456`) |
| P1-1 | نوار ۲۱ مقصدی/۹ قرصی → ۳–۵ مقصد + «بیشتر» | **حل‌شده** | `src/app/student/StudentNav.tsx:43,89-100`، `src/app/professor/ProfessorNav.tsx:45-50,85-88`، `src/app/group-manager/GroupManagerNav.tsx:86-96` |
| P1-2 | «داشبورد وظایف» نقش‌محور | **جزئی حل‌شده** | نوار «وظیفهٔ بعدی» در `src/app/student/page.tsx:169-190` و `src/app/professor/page.tsx:255-282`؛ مرکز وظایف یکپارچه عمداً ساخته نشد (سند `docs/afagh-ux-audit-decisions.md` §۴) |
| P1-3 | آدرس‌پذیری مقصدها | **حل‌شده** | همهٔ مقصدها `href` واقعی دارند (`src/lib/portal-nav.ts:54` به بعد)؛ هیچ ناوبری مبتنی بر state نیست |
| P1-4 | مرکز اعلان درون‌برنامه‌ای | **جزئی حل‌شده** | `src/components/notifications/NotificationBell.tsx` + `src/app/api/notifications/route.ts` + مهاجرت `drizzle/0184_user_notification_prefs.sql`؛ اما زنگ در موبایل دیده نمی‌شود (زیر `hidden lg:flex` در `src/app/student/layout.tsx:238-239`) |
| P2-1 | همگام‌سازی آفلاین محتوا | **جزئی حل‌شده** | اسنپ‌شات فقط‌خواندنی دانشجو `src/components/PwaOfflineSync.tsx:57-128` (mount در `src/app/student/layout.tsx:287`)؛ صف نوشتن عمداً ساخته نشد (§۵ سند تصمیم) |
| P2-2 | اپ بومی یا PWA نصب‌پذیر | **حل‌شده** | `public/manifest.webmanifest` (standalone + ۴ میان‌بر + maskable)، `public/sw.js:11-56`، `src/components/PwaInstallPrompt.tsx` |
| P0-E1 | پالت ۳۶→۴۴px، متن ≥۱۴px، حذف `backdrop-blur` | **حل‌شده** | `AttemptRunner.tsx:531`، `ExamGuard.tsx:270-271`؛ گارد `tests/ui-ux-guards.test.ts:200-206,457` |
| P0-E2 | جدول ۷ ستونهٔ فهرست آزمون‌ها | **حل‌شده** | کارت موبایل `StudentExamsClient.tsx:153-181` + پنهان‌سازی جدول `:183` |
| P0-E3 | بنر صادقانهٔ «ارسال ناموفق + شمارهٔ تلاش» | **حل‌شده** | `AttemptRunner.tsx:549-564` با `role="alert"` و تفکیک متن بر اساس سطح نظارت (`:554-556`) |
| P1-E1 | نشان «شرط اجرا» کنار هر آزمون | **حل‌شده** | `StudentExamsClient.tsx:51-67` (SEB/قفل پایه/بدون قفل/وب‌کم/تایمردار) |
| P1-E2 | `seq`/`lastActionAt` و حل تعارض سؤال‌به‌سؤال | **حل‌شده** | کلاینت `AttemptRunner.tsx:90-92,127-133`؛ سرور `src/lib/online-exam-attempt-engine.ts:523-559` (`STALE_ANSWER`) |
| P1-E3 | اعلان شروع/پایان/نمرهٔ آزمون با ترجیح کاربر | **جزئی حل‌شده** | emit و ترجیح: `tests/ui-ux-guards.test.ts:239-256`؛ اما دو مؤلفهٔ زنگ موازی (`NotificationBell` و `src/app/student/online-exams/NotificationsBell.tsx`) و دو API |
| P2-E4 (منع) | بافر محلی فقط برای `level=NONE` | **حل‌شده** | `AttemptRunner.tsx:96-99,164-169`؛ پاک‌کردن بافر کهنه در `:167-168` |
| چ-۱ | ریزنویسی ۱۱/۱۲px و مقادیر ۸–۹px | **جزئی حل‌شده** | ۸/۹px از گواهینامه حذف شد (`src/app/verify-certificate/VerifyCertificateClient.tsx:251-273`)؛ اما کف تایپوگرافی فقط دسکتاپ است (`src/app/globals.css:2236-2239`) |
| چ-۲ | هدر بدون `flex-wrap` در پرتال مراقب | **حل‌شده** | `src/app/proctor/layout.tsx:56-57` (`sticky top-0` + `flex-wrap`) |
| چ-۳ | فرم ورود زیر اسلایدر | **حل‌شده** | پنل معرفی/اسلایدر فقط `lg` است (`src/app/login/page.tsx:100`) و نوار هویت کوچک مخصوص موبایل اضافه شده (`:136`) |
| چ-۴ | اسکرول‌بار پنهان ۹ مقصد مدیرگروه | **حل‌شده** | `src/app/group-manager/GroupManagerNav.tsx:86-96` (پوستهٔ مشترک موبایل) |
| چ-۵ | جدول ۱۱۸۰px مالی و کارت ۱۳فیلدی | **جزئی حل‌شده** | جدول در `mc-desktop` (`src/app/admin/finance/FinanceTable.tsx:72`) و کارت موبایل ۱۳ فیلد (`:197-230`)؛ عرض جدول به `min-w-[1425px]` رسید (`:73`) |
| چ-۶ | هدف لمس ۱۶–۳۲px (چک‌باکس مراقب، قرص مدیرگروه) | **حل‌شده** | `src/app/proctor/ProctorExamAttendanceClient.tsx:346,357` (`min-h-[44px] min-w-[44px]`)؛ نوار قرصی مدیرگروه حذف شد |
| چ-۷ | چهار الگوی هتروژن هدر | **حل‌شده** | برابری کروم پنج کارتابل با تست `tests/ui-ux-guards.test.ts:389-410` |

**جمع‌بندی وضعیت:** ۱۸ ردیف «حل‌شده»، ۷ ردیف «جزئی حل‌شده»، ۰ ردیف «باز».

<a id="ch-2-2"></a>
### ۲-۲ یافته‌های تازهٔ این بازبینی

این موارد در گزارش پیشین نبودند و در بازبینی از صفر کشف شدند. هر مورد با مسیر:خط مستند است.

1. **رشته‌های مخدوش فارسی (دنبالهٔ `?` به‌جای نویسه‌های فارسی) در ۸ فایل — ۲۵ سطر.** نمونه‌ها: عنوان بخش میان‌برها در داشبورد دانشجو (`src/app/student/page.tsx:199,201,203`)، برچسب‌های خلاصهٔ مالی مدیریت (`src/app/admin/finance/page.tsx:326-341,367`)، گزینه‌های مدیر کلاس‌ها (`src/app/admin/settings/ClassroomManager.tsx:595-630`)، پیام خالی حضور استاد (`src/app/professor/attendance/ProfessorAttendanceClient.tsx:1547`)، و پیام‌های خطای فارغ‌التحصیلی/پایان‌نامه (`src/app/student/graduation/actions.ts:66-120`، `src/app/student/thesis-proposal/actions.ts:25`، `src/app/student/thesis-supervisor/ThesisSupervisorClient.tsx:106,116,138`). **(واقعیت)** این نقص با `git log -S` تا کامیت `caf8bc9b` (۲۰۲۶-۱۱-۱۸) و آخرین‌بار تا `975e2e7a` (۲۰۲۶-۱۲-22) وارد شده و امروز روی صفحهٔ اول دانشجو و صفحهٔ مالی مدیریت دیده می‌شود. **(استنتاج)** این بالاترین نسبت «آسیب/هزینهٔ رفع» در کل گزارش است: یک نقص متنی که اعتماد به سامانه را می‌شکند، نه یک نقص چیدمان.
2. **زنگ اعلان در موبایل در دسترس نیست.** زنگ در سربرگ داخل `hidden lg:flex` است (`src/app/student/layout.tsx:238-239`، `src/app/professor/layout.tsx:159-161`) و در شیت موبایل هم ردیفی برای آن نیست (`src/app/student/StudentNav.tsx`، `src/app/professor/ProfessorNav.tsx`). تنها استثنا، صفحهٔ فهرست آزمون‌ها است که زنگ مستقل خودش را دارد (`src/app/student/online-exams/StudentExamsClient.tsx:142`). **(استنتاج)** مرکز اعلان — که کل دستاورد P1-4 است — عملاً روی موبایل «صفر نقطهٔ ورود» دارد.
3. **نوار نظارت آزمون زیر نوار پایین کارتابل می‌رود.** نوار `ExamGuard` با `fixed inset-x-0 bottom-0 z-30` رندر می‌شود (`ExamGuard.tsx:271`) در حالی که نوار پایین دانشجو `fixed inset-x-0 bottom-0 z-50` است (`src/app/student/StudentNav.tsx:155`) و صفحهٔ تلاش داخل همان پوسته رندر می‌شود. دکمهٔ «تمام‌صفحه» — که فقط وقتی `fullscreenStrict` و خروج از تمام‌صفحه رخ دهد ظاهر می‌شود — در همین نوار است (`ExamGuard.tsx:279-283`) و ارتفاعش با `py-1.5` حدود ۳۲px است. **(استنتاج)** در بحرانی‌ترین لحظهٔ آزمون، کنترلِ بازگشت به تمام‌صفحه هم زیر نوار ناوبری پنهان است و هم زیر کف ۴۴px.
4. **قرص «منو» روی سربرگ چسبان آزمون می‌نشیند.** قرص در `fixed top-3 right-3 z-40` است (`StudentNav.tsx:146`) و سربرگ آزمون `sticky top-0 z-10` با عنوان و تایمر (`AttemptRunner.tsx:511-519`). در RTL، `right-3` همان سمت عنوان است. **(استنتاج)** هم‌پوشانی بصری و احتمال لمس اشتباه در جریان آزمون.
5. **ویترین (`PanelHero`) در موبایل نمایش داده نمی‌شود.** کلاس پوسته `hidden … sm:block` است (`src/components/PanelHero.tsx:90`)؛ در نتیجه چهار کاشی آماری استاد (واحد موظفی، وضعیت امضا، مهلت نمرات، ساعات حضور) و شمارندهٔ واحد/پیام دانشجو در عرض‌های زیر ۶۴۰px وجود ندارند — با اینکه همین اعداد به ویترین منتقل شده بودند (`src/app/professor/page.tsx:240-253`، `src/app/student/page.tsx:147-164`). **(استنتاج)** «مهلت نمرات» در موبایل هیچ سطح دیگری ندارد.
6. **کف تایپوگرافی موبایل بالا نرفته است.** قاعدهٔ ارتقا فقط `@media (min-width: 1024px)` است (`src/app/globals.css:2236-2239`) و پوستهٔ پرتال هم فقط در `lg+` پله را بالا می‌برد (`:517-520`). در نتیجه ۱۰۹۴ مورد `text-3xs` (۱۱px) و ۲۰۲۸ مورد `text-2xs` (۱۲px) در موبایل دست‌نخورده‌اند؛ از جمله برچسب کاشی‌های میان‌بر در شبکهٔ ۴ستونی (`src/app/professor/page.tsx:292,304`، `src/app/student/page.tsx:206,218`)، سریال/وضعیت درخواست‌های دانش‌آموخته (`src/app/alumni/AlumniClient.tsx:101-105,171-189`) و برچسب‌های فرم داوطلب (`src/app/applicant/page.tsx:127-215`).
7. **زنگ اعلان ۳۶px است.** دکمهٔ زنگ `h-9 w-9` است (`src/components/notifications/NotificationBell.tsx:155`) و نشانگر تعداد با `text-3xs` نوشته می‌شود (`:160`) — زیر کف ۴۴px که بقیهٔ سامانه رعایت می‌کند.
8. **مؤلفهٔ مرده.** `src/components/MobileTabBar.tsx` دیگر در هیچ‌جا import نمی‌شود (تنها ارجاع، یک کامنت در `src/app/professor/ProfessorNav.tsx:19`). **(استنتاج)** کد مرده در لایهٔ ناوبری، برای بازبین بعدی «منبع گمراه‌کننده» است.

### یافته‌های کلیدی فصل ۲

- ۱۸ از ۲۵ یافتهٔ پیشین حل‌شده، ۷ جزئی حل‌شده، ۰ باز.
- بزرگ‌ترین قوت: هر ادعا با تست خودکار قابل ابطال است (`tests/ui-ux-guards.test.ts`).
- بزرگ‌ترین ریسک تازه: **رشته‌های مخدوش فارسی** که از دید تست‌های فعلی پنهان است (تست‌ها ساختار را می‌سنجند، نه صحت متن).
- شکاف دوم: مرکز اعلان روی موبایل نقطهٔ ورود ندارد؛ شکاف سوم: کنترل‌های نظارت آزمون در لایهٔ z-index اشتباه‌اند.

---

<a id="ch-3"></a>
## فصل ۳ — چالش‌های فعلی به تفکیک پرتال

**طرح دعوی (استنتاج):** پس از یکسان‌سازی کروم، تفاوت پرتال‌ها دیگر در «الگوی ناوبری» نیست؛ تفاوت در **چگالی اطلاعات و کف تایپوگرافی** و در چند نقطهٔ اتصال (z-index، محل زنگ اعلان) است. زیر، هر پرتال جداگانه سنجیده شده است.

### ۳-۱ کارتابل دانشجو (۲۵ صفحه)

- **(واقعیت) قوت:** نوار پایین ۴ مقصدی + شیت گروه‌بندی‌شده با همان گروه‌های سایدبار (`src/app/student/StudentNav.tsx:43,89-100`)؛ نوار «وظیفهٔ بعدی» (کلاس زنده ← پیام خوانده‌نشده ← فهرست انتظار) با دکمهٔ ۴۴px (`src/app/student/page.tsx:169-190`)؛ فهرست آزمون‌ها به کارت تبدیل شده (`StudentExamsClient.tsx:153-181`).
- **(واقعیت) چالش ۱ — رشتهٔ مخدوش:** عنوان بخش میان‌برها و زیرعنوان آن در صفحهٔ اول با `؟` مخدوش است (`src/app/student/page.tsx:199,201,203`).
- **(واقعیت) چالش ۲ — چگالی کاشی‌ها:** شبکهٔ ۴ستونی میان‌برها در ۳۶۰px هر کاشی را به حدود ۷۸px می‌رساند و برچسب‌ها `text-3xs` (۱۱px) هستند (`src/app/student/page.tsx:206,218`).
- **(واقعیت) چالش ۳ — سربرگ تک‌ردیفی با نوار چیپ اسکرول‌شونده:** چیپ‌ها با `overflow-x-auto` و `text-3xs` در موبایل رندر می‌شوند (`src/app/student/layout.tsx:203-236`).
- **(واقعیت) چالش ۴ — دکمهٔ اصلی «شروع آزمون» زیر کف ۴۴px:** `px-3 py-1.5 text-sm` بدون `min-h` (ارتفاع محاسبه‌شده ≈۳۲px) — `src/app/student/online-exams/StudentExamsClient.tsx:86,93`؛ و دکمه‌های مودال اعتراض `text-xs py-2` (`:249,253`).
- **(واقعیت) چالش ۵ — ویترین در موبایل پنهان:** `src/components/PanelHero.tsx:90` (شمارندهٔ واحد/پیام در `<640px` دیده نمی‌شود).
- **(واقعیت) چالش ۶ — بافت آزمون:** هم‌پوشانی قرص «منو» با سربرگ چسبان آزمون (`StudentNav.tsx:146` در برابر `AttemptRunner.tsx:511`) و رفتن نوار نظارت زیر نوار پایین (`ExamGuard.tsx:271` در برابر `StudentNav.tsx:155`).

### ۳-۲ کارتابل استاد (۲۱ صفحه)

- **(واقعیت) قوت:** ۱۳ مقصد در سایدبار و شیت، با «آزمون آنلاین» و «اعتراض و بازبینی» که پیش‌تر فقط دسکتاپ بودند (`src/lib/portal-nav.ts:54` به بعد)؛ کارت‌های حضور در موبایل به‌جای جدول (`src/app/professor/attendance/ProfessorAttendanceClient.tsx:1155`)؛ جدول ورود نمره به‌جای `hidden md:block` از اسکرول افقی مدل ۲ استفاده می‌کند (`tests/ui-ux-guards.test.ts:422-424`).
- **(واقعیت) چالش ۱ — آمار ویترین در موبایل غایب:** چهار کاشی «واحد موظفی/امضا/مهلت نمرات/ساعات حضور» در `PanelHero` هستند و در `<640px` رندر نمی‌شوند (`src/app/professor/page.tsx:240-253` + `PanelHero.tsx:90`). «مهلت نمرات» سطح دیگری در موبایل ندارد.
- **(واقعیت) چالش ۲ — کاشی‌های میان‌بر:** ۱۰ کاشی در شبکهٔ ۴ستونی با برچسب ۱۱px (`src/app/professor/page.tsx:292,304`).
- **(واقعیت) چالش ۳ — پیام خطای مخدوش:** پیام حالت خالی حضور استاد (`src/app/professor/attendance/ProfessorAttendanceClient.tsx:1547`) و سه مورد `text-[9px]`/`text-[8px]` در بلوک امضای قرارداد (`src/app/professor/contract/ProfessorContractClient.tsx:386,399,400`).

### ۳-۳ کارتابل مدیریت (۱۳۷ صفحه — بزرگ‌ترین سطح)

- **(واقعیت) قوت:** کشوی راست به شیت پایین تبدیل شده (`src/app/admin/AdminNav.tsx:241,246,267`)، سربرگ دو‌ردیفی با جای‌بین ۵۶px (`src/app/admin/layout.tsx:194-251`)، سوییچرها در شیت (`:257`), کلید تراکم (`:170`) و میان‌برهای قابل خاموش‌کردن (`:171`)؛ پوشش caption/scope روی همهٔ جدول‌ها.
- **(واقعیت) چالش ۱ — مخدوش‌ها:** هفت رشته در خلاصهٔ مالی (`src/app/admin/finance/page.tsx:326-367`) و شش رشته در مدیر کلاس‌ها (`src/app/admin/settings/ClassroomManager.tsx:595-630`).
- **(واقعیت) چالش ۲ — جدول‌های پهن:** جدول مالی `min-w-[1425px]` (`src/app/admin/finance/FinanceTable.tsx:73`) و کارت موبایل ۱۳ فیلد (`:197-230`)؛ لینک اقدام کارت با `text-3xs` و `py-px` (`:225`) که فقط به‌واسطهٔ قاعدهٔ `.mc-card a { min-height:44px }` قابل لمس می‌شود (`src/styles/mobile-tables.css:81-82`).
- **(استنتاج)** در مدیریت، مسئله «نداشتن الگو» نیست؛ مسئله «حجم» است: ۱۳۷ صفحه با کف تایپوگرافی موبایلِ ۱۱/۱۲px یعنی سطوح فشرده در موبایل فقط با بزرگ‌نمایی قابل خواندن‌اند.

### ۳-۴ کارتابل مدیر گروه (۱۰ صفحه)

- **(واقعیت) قوت:** نوار قرصی ۹ مقصدی و اسکرول‌بار پنهان حذف شد؛ حالا `MobilePortalNav` با ۴ تب + شیت و سوییچر گروه داخل شیت (`src/app/group-manager/GroupManagerNav.tsx:79-96`).
- **(واقعیت) باقی‌مانده:** سوییچر گروه در شیت یک ردیف کامل می‌گیرد (`basis-full` در `:79`) و در هدر فقط `lg` می‌ماند (`src/app/group-manager/layout.tsx:114-118`) — یعنی کاربر موبایل برای دیدن گروه فعال باید شیت را باز کند.

### ۳-۵ کارتابل مراقب (۱ صفحه، پرریسک‌ترین)

- **(واقعیت) قوت:** هدر چسبان با `flex-wrap` (`src/app/proctor/layout.tsx:56-57`)، ناوبری مشترک (`:117-125`)، چک‌باکس‌ها با ناحیهٔ لمسی ۴۴×۴۴ و خودِ چک‌باکس ۲۴px (`src/app/proctor/ProctorExamAttendanceClient.tsx:343-360`).
- **(واقعیت) چالش:** جدول ۹ ستونهٔ حضور با `rt` در موبایل کارت می‌شود (`:298-360`)؛ یعنی هر داوطلب یک کارت ۹فیلدی است. **(استنتاج)** در سالن شلوغ، پیمایش ۹ فیلد برای یافتن یک «تیک حاضر» کند است؛ الگوی پیشنهادی، برجسته‌سازی صندلی+نام و انتقال پنج فیلد کم‌اهمیت به «جزئیات».

### ۳-۶ کارتابل دانش‌آموخته (۱ صفحه)

- **(واقعیت) قوت:** پوستهٔ مشترک + سایدبار (`src/app/alumni/layout.tsx:67-88`)؛ دکمه‌ها ۴۴px (`src/app/alumni/AlumniClient.tsx:105,144,147,183,189`).
- **(واقعیت) چالش:** سریال مدرک، کد صحت وزارت، تاریخ صدور و برچسب وضعیت همه `text-3xs` (۱۱px) هستند (`:101-105,171-176`).

### ۳-۷ داوطلب و ورود (۴ صفحه)

- **(واقعیت) قوت:** همهٔ ورودی‌ها `min-h-[44px]` (`src/app/applicant/page.tsx:43,158`)؛ کد ملی در دو فرم مشترک شده (کامیت `645036bd`)؛ صفحهٔ ورود در موبایل بدون اسلایدر و با نوار هویت کوچک (`src/app/login/page.tsx:100,136`) و ارسال مجدد کد ورود با یک تلاش خودکار و مکث ۲.۵ ثانیه‌ای (`src/app/login/LoginCard.tsx:188,194`).
- **(واقعیت) چالش:** برچسب پنج مرحلهٔ ثبت‌نام در یک ردیف `flex-1` با `text-2xs` (۱۲px) (`src/app/applicant/page.tsx:96-105`) — در ۳۶۰px هر برچسب حدود ۶۰px عرض دارد.

### ۳-۸ سطوح عمومی

- **(واقعیت) `/p/[code]` (ثبت حضور با QR):** هیچ متن ۹px یا ۱۱px باقی نمانده، کف متن ۱۲px است و دکمه‌ها/سربرگ‌های بازشو ۴۴px (`src/app/p/[code]/page.tsx:162,288,354,477,575`) — رفع‌شدهٔ کامل.
- **(واقعیت) `/verify/*`:** برچسب‌ها در موبایل ۱۲px و در دسکتاپ ۱۱px (`tests/ui-ux-guards.test.ts:413-414`)؛ صفحهٔ تأیید سند از `dl` به‌جای جدول بدون `thead` استفاده می‌کند (`:425-427`).
- **(واقعیت) `/exam-ticket/[token]`:** صفحه‌ای که دانشجو دم در سالن روی موبایل باز می‌کند، «شمارهٔ صندلی/سالن/ساعت/استاد» را با `text-2xs` (۱۲px) و نشان «صندلی» را در همان پله نشان می‌دهد (`src/app/exam-ticket/[token]/page.tsx:137,141`)؛ فقط کنترل‌های تأیید کد ملی ۴۴px هستند (`src/components/NationalIdCheck.tsx:52-53,81`).
- **(واقعیت) `/help`:** نوار بالای راهنما با دکمهٔ بازگشت به کارتابل و هدف ۴۴px اضافه شده (`src/components/help/HelpNav.tsx:19-44`).

### چکیدهٔ داده‌های فصل ۳

| پرتال | صفحه | ریسک اصلی باقی‌مانده | شدت | شاهد |
| --- | --- | --- | --- | --- |
| دانشجو | ۲۵ | متن مخدوش + دکمهٔ «شروع آزمون» ۳۲px + نبود ویترین در موبایل | بالا | `student/page.tsx:199`, `StudentExamsClient.tsx:86,93`, `PanelHero.tsx:90` |
| استاد | ۲۱ | آمار ویترین (مهلت نمرات) در موبایل غایب | بالا | `professor/page.tsx:240-253` |
| مدیریت | ۱۳۷ | حجم + کف ۱۱/۱۲px + متن مخدوش مالی | بالا | `admin/finance/page.tsx:326-367`, `globals.css:2236-2239` |
| مدیر گروه | ۱۰ | گروه فعال فقط داخل شیت | کم | `GroupManagerNav.tsx:79` |
| مراقب | ۱ | کارت ۹فیلدی حضور در سالن | متوسط | `ProctorExamAttendanceClient.tsx:298-360` |
| دانش‌آموخته | ۱ | سریال/وضعیت با ۱۱px | کم | `AlumniClient.tsx:101-105` |
| داوطلب/ورود | ۴ | برچسب پنج مرحله در ۶۰px | کم | `applicant/page.tsx:96-105` |
| عمومی `/exam-ticket` | ۱ | صندلی/سالن با ۱۲px دم در سالن | متوسط | `exam-ticket/[token]/page.tsx:137,141` |

---

<a id="ch-4"></a>
## فصل ۴ — مقایسهٔ الگوهای جهانی و نقشهٔ اصلاح P0/P1/P2

<a id="ch-4-1"></a>
### ۴-۱ مقایسهٔ چندبُعدی

| بُعد | الگوی جهانی (منبع) | وضعیت آفاق امروز | داوری |
| --- | --- | --- | --- |
| هدف لمسی | کف AA: ۲۴×۲۴ CSS px ([WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html))؛ پیشرو: ۴۴×۴۴ ([WCAG 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html))؛ توصیهٔ تجربی ۱cm×۱cm ([NN/g](https://www.nngroup.com/articles/touch-target-size/)) | ۴۴px در نوار، شیت، کارت جدول، پالت آزمون و QR؛ استثناها: زنگ اعلان ۳۶px، دکمهٔ «تمام‌صفحه» ~۳۲px، «شروع آزمون» ~۳۲px | **ناهمگون در حاشیه (استنتاج)** |
| ناوبری پایین | ۳–۵ مقصد با اهمیت برابر ([Material 3](https://m3.material.io/components/navigation-bar/overview)) | ۴ مقصد + «بیشتر» در هر پنج کارتابل | **منطبق (واقعیت)** |
| ناوبری دسکتاپ | ریل/سایدبار پایدار ([M3 Navigation rail](https://m3.material.io/components/navigation-rail/overview)) | `PortalNav` مشترک + سایدبار مدیریت، هر دو `sticky` | **منطبق (واقعیت)** |
| جدول داده | جدول معنایی با `caption`/`scope` و مرتب‌سازی اعلام‌شده ([GOV.UK](https://design-system.service.gov.uk/components/table/)، [Atlassian](https://atlassian.design/components/table/examples)، [ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/)) | ۲۷۲/۲۷۲ جدول `caption`، همهٔ `th` دارای `scope`، `aria-sort` در `DataTable` | **منطبق (واقعیت)** |
| جریان مجدد ۳۲۰px | بدون اسکرول دوبعدی ([WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)) | جدول‌ها کارت می‌شوند؛ اما جدول مالی دسکتاپ به `1425px` رسیده و کارت ۱۳فیلدی جایگزین آن است | **قابل قبول با ریسک (استنتاج)** |
| بزرگ‌نمایی متن | تا ۲۰۰٪ بدون افت محتوا ([WCAG 1.4.4](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html)) | ساختار کارتی سازگار است؛ اما کف ۱۱/۱۲px در موبایل یعنی بزرگ‌نمایی «اجباری» است | **نیازمند اصلاح (استنتاج)** |
| فوکوس مرئی و پوشیده‌نشدن | حلقهٔ ۲px با کنتراست ≥۳:۱ ([WCAG 2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)، [WCAG 2.4.7](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)، [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible)) و پوشیده‌نشدن عنصر فوکوس‌دار ([WCAG 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)) | حلقهٔ سراسری + `:focus-visible` + گارد تست؛ اما در جریان آزمون نوار نظارت زیر نوار پایین می‌رود (P0-2) | **منطبق با یک استثنا (استنتاج)** |
| احراز هویت بدون بار حافظه | بدون آزمون شناختی و بدون ورود مجدد داده ([WCAG 3.3.8](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html)، [WCAG 3.3.7](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html)) | کد ملی مشترک بین دو فرم داوطلب؛ OTP با تلاش مجدد خودکار | **منطبق (واقعیت)** |
| جهت و زبان | `dir`/`lang` صحیح و `dir="auto"` برای دادهٔ کاربر ([W3C i18n](https://www.w3.org/International/questions/qa-html-dir)) | `dir="rtl"` ریشه + ۷۳ مورد `dir="auto"` در نام‌ها | **منطبق (واقعیت)** |
| حالت شب | پرهیز از سفیدِ خیره‌کننده و حفظ کنتراست ([NN/g](https://www.nngroup.com/articles/dark-mode/)) | اسکریپت ضدفلش + نگاشت سراسری توکن‌ها در `globals.css:2252-2271` | **منطبق (واقعیت)** |
| طول سطر | سقف ~۷۰–۸۰ نویسه ([Baymard](https://baymard.com/blog/line-length-readability)) | `max-w-[70ch]` روی بلوک‌های متنی داشبورد (`student/page.tsx:173`) | **منطبق (واقعیت)** |
| سیستم طراحی سازمانی | الگوی «الگوهای مستند + توکن» ([SAP Fiori](https://www.sap.com/design-system/fiori-design-web)، [Fluent 2](https://fluent2.microsoft.design/)) | `docs/DESIGN-SYSTEM.md` + توکن‌های `globals.css` + گاردهای تست | **منطبق (استنتاج)** |
| داشبورد شخصی نقش‌محور | داشبورد + اعلان + لینک عمیق ([Ellucian](https://www.ellucian.com/solutions/ellucian-experience)، [Workday](https://www.workday.com/en-us/products/student/student-experience.html)) | «وظیفهٔ بعدی» + ویترین (پنهان در موبایل) + مرکز اعلان (پنهان در موبایل) | **نیمه‌راه (استنتاج)** |
| منوی چندسطحی | گروه‌بندی با برچسب روشن ([NN/g](https://www.nngroup.com/articles/mega-menus-work-well/)) | شیت گروه‌بندی‌شده با همان گروه‌های سایدبار | **منطبق (واقعیت)** |

<a id="ch-4-2"></a>
### ۴-۲ مقایسهٔ آزمون آنلاین با Moodle/LMS

| بُعد | Moodle/LMS (منبع) | آفاق امروز | داوری |
| --- | --- | --- | --- |
| تلاش آفلاین | مشروط و پیش‌فرض خاموش، با شرط‌های صریح ([Moodle offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)) | بافر محلی فقط `level=NONE` (`AttemptRunner.tsx:164-169`) | **هم‌راستا (واقعیت)** |
| شفافیت وضعیت | نمایش صریح «ذخیره‌نشده/در صف» ([Moodle offline features](https://docs.moodle.org/en/Moodle_app_offline_features)) | «در صف: n» + بنر پایدار ارسال ناموفق (`AttemptRunner.tsx:525,549-564`) | **هم‌راستا (واقعیت)** |
| حل تعارض | قاعدهٔ سؤال‌به‌سؤال با زمان اقدام ([Moodle offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)) | `seq`/`actionAt` + `STALE_ANSWER` (`online-exam-attempt-engine.ts:523-559`) | **هم‌راستا (واقعیت)** |
| قفل مرورگر | SEB پشتیبانی می‌شود ولی در اپ موبایل نه ([Moodle Mobile quiz](https://docs.moodle.org/en/Moodle_Mobile_quiz)) | SEB با فایل کانفیگ و صفحهٔ پیش‌پرواز (`AttemptRunner.tsx:404-434`) | **هم‌راستا (استنتاج)** |
| اعلان | اعلان فشاری با رمزنگاری و ترجیح کاربر ([Moodle notifications](https://docs.moodle.org/en/Mobile_app_notifications)) | emit + جدول ترجیح؛ اما ورودی موبایل ندارد | **ناقص (واقعیت)** |
| تراکم صفحهٔ آزمون | ≤۵ سؤال در صفحهٔ باریک ([Moodle app-friendly courses](https://docs.moodle.org/en/Creating_Moodle-app-friendly_courses)) | یک سؤال در هر نما + پالت ناوبری | **بهتر از مبنا (استنتاج)** |
| امنیت اپ | محدودیت‌های اپ رسمی ([Moodle app security](https://docs.moodle.org/en/Moodle_app_security)) | PWA + SEB؛ بدون اپ بومی | **هم‌راستا (استنتاج)** |
| عدالت دسترسی | آفلاین به‌عنوان ابزار عدالت ([Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)) | اسنپ‌شات فقط‌خواندنی دانشجو | **نیمه‌راه (استنتاج)** |

**بومی در برابر وب (استنتاج):** تجربهٔ دانشگاه‌ها دوگانه است: برخی وظایف حساس را به مرورگر می‌سپارند و اپ را مکمل می‌دانند ([Rutgers](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/)، [Fresno State](https://academics.fresnostate.edu/canvas/students/student-app.html)) و برخی حتی اپ رسمی را کنار گذاشته‌اند ([University of Glasgow](https://www.gla.ac.uk/myglasgow/moodle/app/)). با این شاهد، تصمیم آفاق به ماندن روی PWA و سرمایه‌گذاری روی «برابری موبایلِ وب» با الگوی مسلط هم‌راستاست، مشروط بر آنکه شکاف‌های P0 این گزارش بسته شود.

**نکتهٔ «کپی نکنید» (استنتاج):** تعمیم بافر آفلاین به آزمون‌های نظارت‌شده یا زمان‌دار، هم با محدودیت‌های SEB در اپ ناسازگار است و هم زنجیرهٔ اعتبار زمانی رخداد را می‌شکند؛ سند تصمیم آفاق (§۵ و §۶) همین را با استدلال ثبت کرده و این بازبینی آن را تأیید می‌کند.

<a id="ch-4-3"></a>
### ۴-۳ نقشهٔ اصلاح اولویت‌بندی‌شده

| اولویت | اقدام | شاهد مسئله | تلاش | معیار پذیرش |
| --- | --- | --- | --- | --- |
| **P0-1** | پاک‌سازی ۲۵ رشتهٔ مخدوش فارسی در ۸ فایل | `student/page.tsx:199-203`, `admin/finance/page.tsx:326-367`, `ClassroomManager.tsx:595-630`, `graduation/actions.ts:66-120` | **S** | جست‌وجوی `???` در `src/**/*.tsx` صفر شود؛ یک تست گارد جدید این الگو را ممنوع کند |
| **P0-2** | رفع هم‌پوشانی در جریان آزمون: نوار نظارت بالای نوار پایین (یا پنهان‌کردن ناوبری در مسیر `attempt`) و جای‌گیری قرص «منو» بیرون از سربرگ آزمون | `ExamGuard.tsx:271` (z-30) vs `StudentNav.tsx:155` (z-50)؛ `StudentNav.tsx:146` vs `AttemptRunner.tsx:511` | **S** | در ۳۶۰px، دکمهٔ «تمام‌صفحه» بدون اسکرول و بدون پوشیدگی قابل لمس باشد؛ تست گارد برای z-index/مسیر |
| **P0-3** | کف ۴۴px برای دکمهٔ «شروع آزمون» و کنترل‌های مودال اعتراض | `StudentExamsClient.tsx:86,93,249,253` | **S** | `min-h-[44px]` روی هر دو دکمه؛ اندازه‌گیری در ۳۶۰px |
| **P0-4** | ورودی موبایل برای مرکز اعلان: ردیف زنگ در شیت + هدف ۴۴px | `student/layout.tsx:238-239`, `NotificationBell.tsx:155` | **S** | زنگ در شیت هر دو کارتابل دیده شود؛ دکمه `min-h-[44px]` |
| **P1-1** | کف تایپوگرافی موبایل: ۱۱/۱۲px → ۱۳px در کارت‌ها، کاشی‌های میان‌بر و فهرست‌های موبایل (با حفظ چگالی جدول) | `globals.css:2236-2239` (فقط `lg+`)؛ ۱۰۹۴+۲۰۲۸ مورد | **M** | هیچ `text-3xs` در سطح موبایل زیر ۱۳px رندر نشود؛ آزمون چشمی ۳۶۰px روی ۵ پرتال |
| **P1-2** | نمایش آمار ویترین در موبایل (ردیف آمار جدا از پوستهٔ `hidden sm:block`) | `PanelHero.tsx:90` | **M** | «مهلت نمرات» و «واحد» در ۳۶۰px دیده شوند؛ بدون افزودن ردیف جدید به سربرگ |
| **P1-3** | یکی‌سازی دو زنگ اعلان و دو API (`/api/notifications` و `/api/student/notifications`) | `components/notifications/NotificationBell.tsx` vs `student/online-exams/NotificationsBell.tsx` | **M** | یک مؤلفه و یک API؛ حذف API دوم با مهاجرت تدریجی |
| **P1-4** | صفحهٔ «کارت ورود به جلسه»: صندلی/سالن/ساعت ≥۲۰px | `exam-ticket/[token]/page.tsx:137,141` | **S** | در ۳۶۰px، صندلی و سالن در یک نگاه خوانده شود |
| **P1-5** | بازچینش کارت حضور مراقب: صندلی+نام برجسته، ۵ فیلد کم‌اهمیت در «جزئیات» | `ProctorExamAttendanceClient.tsx:298-360` | **M** | زمان یافتن یک داوطلب در فهرست ۴۰ نفره کاهش یابد (آزمون کاربردپذیری کیفی) |
| **P1-6** | حذف کد مردهٔ `MobileTabBar` و افزودن گارد «مؤلفهٔ بی‌استفاده» | `src/components/MobileTabBar.tsx` (بدون import) | **S** | فایل حذف شود؛ تست از import نشدنش مطمئن شود |
| **P2-1** | بازطراحی کارت مالی ۱۳فیلدی به سه خوشهٔ «بدهی/پرداخت/مانده» با بازشوی تدریجی | `FinanceTable.tsx:197-230` | **L** | کارت موبایل حداکثر ۶ فیلد در نمای اول |
| **P2-2** | برچسب پنج مرحلهٔ داوطلب در عرض‌های زیر ۳۸۰px به نقطه‌چین/شماره تبدیل شود | `applicant/page.tsx:96-105` | **S** | هیچ برچسبی در ۳۶۰px به دو خط نشکند |
| **P2-3** | همگام‌سازی آفلاین فقط‌خواندنی برای استاد (برابری با دانشجو) | `PwaOfflineSync.tsx` فقط در `student/layout.tsx:287` | **M** | برنامهٔ هفتگی و فهرست جلسات استاد بدون اتصال دیده شود |
| **P2-4** | گسترش `dir="auto"` به همهٔ نام‌ها/عناوین ورودی کاربر در کارت‌های موبایل | ۷۳ مورد فعلی `dir="auto"` | **M** | هیچ نام لاتین در کارت RTL نشکند |

### یافته‌های کلیدی فصل ۴

- آفاق در «الگوهای ساختاری» (ناوبری، جدول معنایی، فوکوس، جهت) با مراجع جهانی هم‌راستاست؛ فاصلهٔ باقی‌مانده در «کف اندازه و نقطهٔ اتصال» است.
- در آزمون آنلاین، آفاق با مودل هم‌راستا و در «تراکم صفحهٔ آزمون» جلوتر است؛ تنها شکاف، ورودی موبایلِ اعلان است.
- نقشهٔ اصلاح این بازبینی ۴ اقدام P0، ۶ اقدام P1 و ۴ اقدام P2 دارد که هیچ‌کدام بازنویسی معماری نیستند.

### چکیدهٔ داده‌های فصل ۴

| شاخص | مقدار | منبع |
| --- | --- | --- |
| کف هدف لمسی AA / پیشرو | ۲۴px / ۴۴px | [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)، [WCAG 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) |
| مقصد ناوبری پایین | ۳–۵ | [Material 3](https://m3.material.io/components/navigation-bar/overview) |
| عرض جریان مجدد | ۳۲۰ CSS px | [WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) |
| سقف طول سطر | ~۷۰–۸۰ نویسه | [Baymard](https://baymard.com/blog/line-length-readability) |
| اقدام‌های نقشهٔ اصلاح | ۴ × P0، ۶ × P1، ۴ × P2 | این گزارش |
| برآورد تلاش | S: ۷، M: ۶، L: ۱ | این گزارش |

---

<a id="conclusion"></a>
## نتیجه‌گیری

**(واقعیت)** در `c6aa6add`، تجربهٔ موبایل آفاق یک معماری متمرکز دارد: کروم مشترک پنج کارتابل، ناوبری ۴+«بیشتر» با دادهٔ واحد، سیستم چهارلایهٔ جدول با کف لمسی ۴۴px، پوشش کامل `caption`/`scope` روی ۲۷۲ جدول، و جریان آزمون آنلاینی که با مودل در «بافر محدود، حل تعارض سؤال‌به‌سؤال و شفافیت وضعیت» هم‌راستاست. ۲۰۶ سنجهٔ خودکار این دستاوردها را قفل کرده‌اند و ۱۸ یافته از ۲۵ یافتهٔ گزارش پیشین بسته شده است.

**(استنتاج)** اما دو نوع بدهی باقی است. نوع اول، **بدهی لایه‌ای** است: کنترل‌هایی که با `hidden lg:*`، `hidden sm:block` یا `z-index` از دید کاربر موبایل پنهان می‌شوند — مرکز اعلان، آمار ویترین، و نوار نظارت آزمون. این‌ها باگ الگویی نیستند؛ «تصمیم‌های درست در جای غلط» هستند و به همین دلیل در تست‌های ساختاری دیده نشدند. نوع دوم، **بدهی اندازه** است: کف ۱۱/۱۲px که فقط روی دسکتاپ بالا رفته، و ۲۵ رشتهٔ مخدوش فارسی که هیچ گاردی آن‌ها را نمی‌بیند.

**(استنتاج)** اولویت درست، اجرای چهار اقدام P0 این گزارش است؛ هر چهار مورد «تلاش کوچک» هستند و سه‌تای آن‌ها به یک ناحیهٔ حساس (آزمون آنلاین و اعلان) مربوط می‌شود. پس از آن، افزودن دو گارد تازه به `tests/ui-ux-guards.test.ts` — «ممنوعیت رشتهٔ مخدوش» و «کف اندازه/لایهٔ کنترل‌های آزمون» — همان کاری را می‌کند که گاردهای فعلی برای ناوبری و جدول کردند: تبدیل یک اصلاح موضعی به یک قاعدهٔ نسخه‌پذیر.

---

<a id="refs"></a>
## منابع

**استانداردها و راهنمای دسترس‌پذیری**

- W3C. (2023). *Understanding SC 2.5.8: Target Size (Minimum)*. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- W3C. (2023). *Understanding SC 2.5.5: Target Size (Enhanced)*. https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html
- W3C. (2023). *Understanding SC 1.4.10: Reflow*. https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
- W3C. (2023). *Understanding SC 1.4.4: Resize Text*. https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html
- W3C. (2023). *Understanding SC 2.4.7: Focus Visible*. https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html
- W3C. (2023). *Understanding SC 2.4.11: Focus Not Obscured (Minimum)*. https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
- W3C. (2023). *Understanding SC 2.4.13: Focus Appearance*. https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
- W3C. (2023). *Understanding SC 3.3.7: Redundant Entry*. https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html
- W3C. (2023). *Understanding SC 3.3.8: Accessible Authentication (Minimum)*. https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html
- W3C WAI-ARIA APG. (2024). *Table Pattern — Sortable Table Example*. https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/
- W3C Internationalization. (2021). *Structural markup and right-to-left text in HTML*. https://www.w3.org/International/questions/qa-html-dir
- MDN Web Docs. (2024). *`:focus-visible`*. https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible

**سیستم‌های طراحی و الگوهای سازمانی**

- Material Design. (2024). *Navigation bar*. https://m3.material.io/components/navigation-bar/overview
- Material Design. (2024). *Navigation rail*. https://m3.material.io/components/navigation-rail/overview
- SAP. (2024). *SAP Fiori Design Guidelines*. https://www.sap.com/design-system/fiori-design-web
- Microsoft. (2024). *Fluent 2 Design System*. https://fluent2.microsoft.design/
- GOV.UK Design System. (2024). *Table component*. https://design-system.service.gov.uk/components/table/
- Atlassian Design System. (2024). *Table — Examples*. https://atlassian.design/components/table/examples

**پژوهش تجربهٔ کاربری**

- Nielsen Norman Group. (2023). *Touch Target Size*. https://www.nngroup.com/articles/touch-target-size/
- Nielsen Norman Group. (2024). *Dark Mode Best Practices*. https://www.nngroup.com/articles/dark-mode/
- Nielsen Norman Group. (2022). *Mega Menus Work Well*. https://www.nngroup.com/articles/mega-menus-work-well/
- Baymard Institute. (2023). *Line Length Readability*. https://baymard.com/blog/line-length-readability

**سامانه‌های اطلاعات دانشجویی و LMS**

- Ellucian. (2024). *Ellucian Experience*. https://www.ellucian.com/solutions/ellucian-experience
- Workday. (2024). *Workday Student Experience*. https://www.workday.com/en-us/products/student/student-experience.html
- Instructure. (2023). *Instructure launches offline feature for Canvas Student app*. https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access
- Rutgers. (2024). *Access Canvas on a Mobile Device*. https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/
- Fresno State. (2024). *Canvas Student App*. https://academics.fresnostate.edu/canvas/students/student-app.html
- University of Glasgow. (2025). *Moodle app*. https://www.gla.ac.uk/myglasgow/moodle/app/

**مستندات Moodle**

- MoodleDocs. (2024). *Moodle Mobile quiz — Offline attempts*. https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts
- MoodleDocs. (2024). *Moodle Mobile quiz*. https://docs.moodle.org/en/Moodle_Mobile_quiz
- MoodleDocs. (2024). *Moodle app offline features*. https://docs.moodle.org/en/Moodle_app_offline_features
- MoodleDocs. (2024). *Mobile app notifications*. https://docs.moodle.org/en/Mobile_app_notifications
- MoodleDocs. (2024). *Creating Moodle-app-friendly courses*. https://docs.moodle.org/en/Creating_Moodle-app-friendly_courses
- MoodleDocs. (2024). *Moodle app security*. https://docs.moodle.org/en/Moodle_app_security

**شاهدهای داخلی (کد مخزن، HEAD `c6aa6add`)**

- `afagh-next/src/app/layout.tsx`, `afagh-next/src/app/globals.css`, `afagh-next/src/styles/mobile-tables.css`
- `afagh-next/src/components/portal/MobilePortalNav.tsx`, `afagh-next/src/components/portal/PortalNav.tsx`, `afagh-next/src/components/ui/useFocusTrap.ts`
- `afagh-next/src/app/{student,professor,group-manager,proctor,alumni,admin}/layout.tsx` و فایل‌های ناوبری همان شاخه‌ها
- `afagh-next/src/lib/portal-nav.ts`, `afagh-next/src/lib/online-exam-attempt-engine.ts`
- `afagh-next/src/app/student/online-exams/attempt/[attemptId]/{AttemptRunner,ExamGuard}.tsx`, `afagh-next/src/app/student/online-exams/StudentExamsClient.tsx`
- `afagh-next/src/components/notifications/NotificationBell.tsx`, `afagh-next/src/app/api/notifications/route.ts`, `afagh-next/drizzle/0184_user_notification_prefs.sql`
- `afagh-next/src/components/PwaOfflineSync.tsx`, `afagh-next/public/manifest.webmanifest`, `afagh-next/public/sw.js`
- `afagh-next/tests/ui-ux-guards.test.ts` (اجرا: ۲۰۶ قبول / ۰ رد)
- `docs/afagh-ux-audit-decisions.md` (سند تصمیم‌های ممیزی UX، ۱۴۰۵/۰۹/۳۰)

---

<a id="release"></a>
## یادداشت انتشار

**وضعیت بازبینی:** این گزارش یک دور بازبینی درون‌فرایندی را طی کرده است (نقش‌های «برنامه‌ریز»، «پژوهشگر»، «داور»، «ویراستار» و «ناشر» به‌صورت متوالی و در یک فرایند اجرا شدند). **هیچ عامل مستقلِ هم‌تیمی در تولید این نسخه دخیل نبود**؛ بنابراین «داوری همتا» به معنای داور انسانیِ جداگانه انجام نشده است. تنها داوری خودکار، اجرای `tests/ui-ux-guards.test.ts` بود (۲۰۶ قبول / ۰ رد) که شاهدهای ساختاری گزارش را تأیید می‌کند، نه داوریِ تفسیری آن را.

**شمارش منابع:** ۳۴ نشانی یکتای بیرونی (همه از فهرست تأییدشدهٔ گزارش‌های پیشین همین مخزن؛ بدون ساخت نشانی جدید) + بیش از ۲۸۰ ارجاع `مسیر:خط` به کد `afagh-next` در HEAD `c6aa6add`.

**آنچه با کد تأیید شد (نمونه‌ها):** پالت ۴۴px آزمون، متن ≥۱۴px در جریان آزمون، حذف `backdrop-blur`، کارت موبایل فهرست آزمون‌ها، بنر صادقانهٔ ارسال ناموفق، `conditionBadges`، حل تعارض `seq`/`actionAt` با `STALE_ANSWER`، بافر محلی فقط `level=NONE`، زنگ اعلان و جدول ترجیح، صفحهٔ `/p/[code]` با کف ۱۲px و دکمه‌های ۴۴px، ویجت «وظیفهٔ بعدی» در هر دو داشبورد، سیستم چهارلایهٔ جدول و `aria-sort`، و یکسان‌سازی موبایل همهٔ پرتال‌ها.

**آنچه با کد تأیید نشد / نیازمند آزمون میدانی:** ارتفاع‌های محاسبه‌شده (برآورد از کلاس‌ها)، رفتار واقعی صفحه‌خوان، بزرگ‌نمایی ۲۰۰٪، و رفتار ۳۲۰px روی دستگاه واقعی.

**تاریخ اجرا:** 2026-12-22 · **مبنای کد:** `c6aa6add` · **فایل:** `docs/afagh-mobile-ux-research-report.md` (بازنویسی کامل؛ نسخهٔ پیشین ۱۴۰۵/۰۹/۳۰ جایگزین شد)

---

> این گزارش توسط تیم پژوهش آفاق تولید شده است. برای تصمیم‌های مهم، بازبینی انسانی و آزمون روی دستگاه واقعی لازم است. همهٔ ارجاع‌های کد در HEAD `c6aa6add` معتبرند و با تغییر کد باید بازبینی شوند.
