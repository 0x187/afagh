# حسابرسی تجربهٔ موبایل سامانهٔ ERP آموزشی آفاق: ساختار، چالشها و نقشهٔ اصلاح اولویتبندی‌شده

**تاریخ:** 2026-12-21  
**حالت اجرا:** تحقیق سریع (Workflow B) — بدون داوری همتا توسط نقش draft-reviewer

---

## فهرست مطالب

- [مقدمه](#مقدمه)
- [فصل ۱: معماری موبایل آفاق و نقاط قوت آن: پرتالهای ایزوله، ناوبری و زیرساخت چهارلایهٔ جداول](#فصل-۱)
- [فصل ۲: چالشهای تجربهٔ موبایل در پرتالهای آفاق: تراکم، سلسله مراتب، اسکرول، جداول و دسترسپذیری](#فصل-۲)
- [فصل ۳: مقایسهٔ آفاق با سامانههای اطلاعات دانشجویی جهانی (Canvas، Ellucian، Workday) و نقشهٔ اصلاح اولویتبندی‌شده](#فصل-۳)
- [نتیجهگیری](#نتیجهگیری)
- [منابع](#منابع)

---

## مقدمه

سامانهٔ ERP آموزشی آفاق بهعنوان ستون فقرات دیجیتال دانشگاه، وظایف حساسی چون ثبت حضور کلاس، نمرهدهی، تسویهٔ مالی و پذیرش داوطلب را بر دوش دارد. با گسترش دسترسی از طریق تلفن همراه، کیفیت تجربهٔ موبایل از دغدغهای زیباییشناختی به عاملی تعیینکننده در تکمیل یا شکست این وظایف بدل شدهاست. اهمیت این موضوع زمانی آشکارتر میشود که بدانیم استانداردهای بینالمللی دسترسیپذیری، موبایل را بستر نخستین خط تماس میانگارند: [SC 2.5.8 از WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) حداقل ۲۴×۲۴ پیکسل CSS را برای اهداف لمسی الزام میکند و [Nielsen Norman Group](https://www.nngroup.com/articles/touch-target-size/) بر مبنای مطالعات تجربی، حد فیزیکی ۱×۱ سانتیمتر را توصیه مینماید.

برای پاسخ به این پرسش که آفاق در عمل تا چه اندازه از چنین معیارهایی پیروی میکند، این حسابرسی سه محور را پوشش میدهد: نخست، کالبدشکافی معماری موبایل و نقاط قوت آن، شامل ایزولاسیون نقشمحور پرتالها، ناوبری دوگانه و زیرساخت چهارلایهٔ چرخاندن جداول به کارت؛ دوم، بررسی چالشهای تجربهٔ موبایل در پرتالهای گوناگون، از تراکم و ریزنویسی گرفته تا سلسله مراتب سربرگها، بافتهای اسکرول، ناهمگونی جداول و دسترسیپذیری؛ و سوم، مقایسهٔ وضعیت آفاق با سامانههای اطلاعات دانشجویی جهانی Canvas، Ellucian و Workday و تدوین نقشهٔ اصلاح اولویتبندی‌شده. شیوهٔ کار، تمایز میان شواهد کد («واقعیت») و داوریهای مقایسهای («استنتاج») را در تمام فصول حفظ میکند تا خواننده بتواند میان آنچه در مخزن ثبت شده و آنچه برآورد پژوهش است، تمایز قائل شود.

شواهد گردآوری شده سه یافتهٔ محوری را پیش نشان میدهد. نخست آنکه آفاق از «پوستهای» فنی بالغ برخوردار است: نوار ناوبری ۳ تا ۵ مقصد آن دقیقاً با توصیهٔ [Material Design 3](https://m3.material.io/components/navigation-bar/overview) همخوان است و اهداف ۴۴ پیکسلیاش حتی از کف WCAG فراتر میروند. دوم، وجود شکافی درونسامانهای است: همان الگوی موفق در کارتابل دانشجو و استاد، در پرتالهای مراقب، دانشآموخته و صفحات استعلام ناقص مانده و دکمههایی کوچکتر از ۲۴ پیکسل و متنهای ۸ تا ۹ پیکسلی در لحظات بحرانی چون ثبت حضور به چشم میخورند. سوم آنکه پاسخ جهانی، همانگونه که در [الگوی داشبورد شخصی Ellucian](https://www.ellucian.com/solutions/ellucian-experience) بازتاب یافته، بر تلفیق «داشبورد + اعلان + لینک عمیق + برابری بومی/وب» استوار است. آیا آفاق توانسته است از این الگو پیروی کند؟ فصول پیش رو با استناد به کد و منابع خارجی به این پرسش پاسخ میدهند.

---

## <a id="فصل-۱"></a>1. معماری موبایل آفاق و نقاط قوت آن: پرتالهای ایزوله، ناوبری و زیرساخت چهارلایهٔ جداول

### طرح دعوی

تجربهٔ موبایل آفاق برخلاف آنچه در نگاه اول به نظر میرسد، حاصل کار تصادفی یا تکهدوزیهای موردی نیست؛ بلکه نشاندهندهٔ یک معماری عمدی و تکاملپذیر است. سه تصمیم بنیادین — ایزولاسیون نقشمحور پرتالها، ناوبری سازگارشونده (سایدبار مشترک در دسکتاپ / تب و شیت اختصاصی در موبایل)، و زیرساخت چهارلایه برای چرخاندن جداول به کارت — به سامانه اجازه میدهد بدون بازنویسی صدها صفحه، رفتار موبایل را بهطور متمرکز ارتقا دهد. شواهد کد نشان میدهد که تیم حتی هزینهٔ عملکردی لمس و رندر فونت را اندازهگیری و بهینگیزاری کرده است.

### شواهد

**۱. توپولوژی پرتالها و RTL.** ریشهٔ `src/app/layout.tsx` با `<html lang="fa" dir="rtl">` و `viewport` با `width=device-width, initialScale=1` تنظیم شده و `manifest.webmanifest` صریحاً `"lang": "fa"`, `"dir": "rtl"`, `"display": "standalone"`, `"orientation": "portrait"` را اعلام میکند (`public/manifest.webmanifest`). pruning مسیرها بر اساس نقش در لایهها اعمال میشود: `src/app/student/layout.tsx` با `requireRole(['STUDENT'])` و `src/app/professor/layout.tsx` با `requireRole(['PROFESSOR'])` کاربر را محدود میکنند، در حالی که `src/app/admin/layout.tsx` علاوهبر نقشهای ستادی، مجوزهای ماتریزی را هم بررسی میکند و در صورت عدم اتصال به دانشگاه (id=0) ورود را میبندد. وجود پرتالهای `/group-manager`, `/proctor`, `/alumni` و مسیرهای عمومی `/verify-*`, `/p/[code]`, `/help` در کنار هم، نشاندهندهٔ جداسازی وظیفهها بدون پراکنده کردن تجربهٔ کاربر است (`src/app/` tree).

**۲. ناوبری دوگانه.** `src/components/portal/PortalNav.tsx` یک سایدبار مشترک `hidden lg:flex lg:w-64 xl:w-72 lg:sticky lg:top-[6.5rem]` است که سه کارتابل را به یک زبان بصری واحد میرساند؛ مقصد.active با بلندترین پیشوند تعیین میشود تا در `/professor/grades/123` برچسب «نمرات» نه «داشبورد» روشن بماند. در موبایل همان سایدبار پنهان است و `src/app/student/StudentNav.tsx` پنج تب (داشبورد، انتخاب واحد، میز خدمات، کارنامه، امور مالی) و `src/app/professor/ProfessorNav.tsx` چهار تب (داشبورد، برنامه، حضور، نمرات) بهعلاوهٔ دکمهٔ «منو» قرار میدهند. این دقیقاً همان الگویی است که Material Design 3 توصیه میکند: نوار پایین ۳ تا ۵ مقصد با اهمیت برابر و مقاصد ثابت در سراسر صفحات ([Material Design 3 – Navigation bar](https://m3.material.io/components/navigation-bar/overview)). مابقی مقاصد در یک bottom sheet با `aria-modal="true"` و دستگیرهٔ کشیدن قرار میگیرند (`ProfessorNav.tsx:84-99`).

**۳. جزئیات لمسی.** `src/components/MobileTabBar.tsx` الگوی ۳–۵ مقصد را مستند میکند و در پیادهسازیهای اختصاصی (`StudentNav.tsx:58-88`, `ProfessorNav.tsx:47-81`) ارتفاع لمس ۴۴px، `touch-action: manipulation`, `WebkitTapHighlightColor: transparent`, حذف عمدی `backdrop-blur` (با استناد به تأخیر لمس ناشی از بلور روی عنصر `fixed`), بازخورد `active:scale-95` و `env(safe-area-inset-bottom,0px)` بهکار رفته است. در حالی که WCAG 2.2 حداقل ۲۴×۲۴ CSS پیکسل را الزام میکند ([W3C – Target Size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)) و NN/g حد فیزیکی ۱cm×۱cm را پیشنهاد میدهد ([NN/g – Touch Targets](https://www.nngroup.com/articles/touch-target-size/)), آفاق با ۴۴px از هر دو معیار فراتر رفته است.

**۴. زیرساخت چهارلایهٔ جداول.** `src/styles/mobile-tables.css` صریحاً «طرح چهارلایه» را شرح میدهد: (الف) جدولهای `rt` در عرض ≤۷۶۸px به «کارت به ازای سطر» تبدیل میشوند؛ (ب) `MobileCardList` کارت واقعی با سربرگ/فیلد/عملیات است؛ (ج) حالت `rt--scroll` اسکرول افقی با ستون اول چسبان (`position: sticky; right: 0`) را میدهد؛ (د) `action-bar` و `tabstrip` با CSS فراهماند. قواعد drawer مبتنی بر `.app-nav` / `.app-nav__scrim` / `data-open` در `src/styles/mobile-tables.css:242-273` تعریف شدهاند، ولی جستوجو در سراسر `src` نشان میدهد که هیچ کامپوننتی از آنها استفاده نمیکند (کد مرده). drawer واقعی پنل مدیریت کاملاً خطی است: `src/app/admin/AdminNav.tsx:133` با `fixed inset-0 z-50` و خط ۱۳۹ با `w-80 max-w-[85vw]`. تزریق برچسب ستونها توسط `src/components/MobileTableEnhancer.tsx` انجام میشود: این کامپوننت فقط در `matchMedia('(max-width: 768px)')` اجرا میشود، از `requestIdleCallback` با timeout ۶۰۰ms بهرهمیگیرد و تنها `setAttribute` مینویسد — یعنی بدون بازنویسی صفحهها، تجربهٔ کارتی حاصل میشود. نکتهٔ ظریف دیگری: تمام قواعد با `@media screen` محدود شدهاند تا هنگام چاپ A4 (عرض مؤثر ۷۴۱px) جداول به کارت نشکنند.

**۵. دسترسپذیری و عملکرد.** `src/app/layout.tsx` لینک «پرش به محتوای اصلی»، `ToastProvider`/`ConfirmProvider` و سنجهٔ RUM را در سطح ریشه mount میکند. `src/app/globals.css:480-503` حلقهٔ فوکوس ۲px را برای تمام عناصر تعاملپذیر برمیگرداند و skip-link را تعریف میکند؛  خط ۱۵۱۷ `prefers-reduced-motion` را رعایت میکند. همچنین معیار [SC 1.4.4 Resize Text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) (سطح AA) الزام میکند متن تا ۲۰۰٪ بدون از دست رفتن محتوا یا عملکرد بزرگ شود (بهجز caption و تصویر متن)؛ معماری موبایل آفاق — از جمله تبدیل جداول `rt` به کارتهای تکستونی — از حیث ساختار با این معیار سازگار است، هرچند ریزنویسیهای موضعی در برخی صفحات نیازمند بررسی فصل ۲اند. `src/components/PageSkeleton.tsx` با `role="status"`, `aria-live="polite"` و `aria-busy` بارگذاری را به screen reader اعلام میکند. `src/components/TermSwitcher.tsx` عمداً از `<details>/<summary>` بومی استفاده میکند تا حتی بدون اجرای JavaScript، سوییچر نیمسال باز شود — یک تصمیم تابآوری در شبکهٔ کند موبایل. در سمت عملکرد، `layout.tsx` پنج وزن فونت Vazirmatn را preload میکند و اسکریپت پیش از paint از فلش سفید حالت شب جلوگیری میکند؛ این مطابق با توصیهٔ web.dev مبنی بر پیش بارگذاری فونت مورد نیاز متن و جلوگیری از مسدودسازی رندر است ([web.dev – Optimize LCP](https://web.dev/articles/optimize-lcp)). `src/lib/rum/collector.ts` سنجههای LCP/INP/CLS را بهصورت ناشناس و پیشفرض خاموش (تا `NEXT_PUBLIC_RUM_ENABLED=1`) جمعآوری میکند.

**۶. تکامل اخیر: اولویت دادن به میانبرها در استاد.** `src/app/professor/page.tsx` بهترین شاهد تکامل است: بخش «دسترسی سریع» با `order-1 lg:order-4` در موبایل به بالای صفحه منتقل شده و در دسکتاپ به جای چهارم رسیده است (خط ۲۴۵)، بنرها و ویجت Class با `order-6/7` عقب رانده شدهاند (خطوط ۲۰۷–۲۲۱)، و چهار کاشی آمار که پیشتر دو ردیف کامل از هدر استاد را میبلعیدند به ویترین داشبورد منتقل شدند (`src/app/professor/layout.tsx:177-180`، `src/app/professor/page.tsx:153-201`). عنوان «دسترسی سریع» نیز دقیقاً به این دلیل اضافه شد که در موبایل معلوم نبود کاشیها میانبراند یا محتوا (خط ۲۴۳–۲۴۹).

### تحلیل

نقطهٔ قوت واقعی، «متمرکزسازی» است: تقریباً تمام رفتار موبایل در چهار فایل (`mobile-tables.css`, `MobileTableEnhancer.tsx`, `MobileTabBar.tsx`, `PortalNav.tsx`) تعریف شده، بنابراین اصلاح یکبار در همهٔ پرتالها اثر میگذارد. علاوهبر این، کدها حاوی توجیه تصمیماند (چرا blur حذف شد، چرا `@media screen`, چرا `<details>`) که نشاندهندهٔ فرهنگ یادداشتبندی و اندازهگیری است. بااینهم دو محدودیت در همان شواهد دیده میشود: `MobileCardList` در مسیرهای `src/app/student` و `src/app/professor` فراخوانی نشده (استفادهٔ آن عمدتاً در کلاینتهای `/admin` است)، و `PanelHero` خود `hidden sm:block` است (`src/components/PanelHero.tsx:90`) یعنی نوار آمار مذکور در موبایل کوچک نمایشی ندارد. این موارد نقطهٔ پیوند به فصل دوماند، نه نقض ادعای این فصل.

### جمع بندی

آفاق از نظر معماری موبایل، یک سامانهٔ بالغ با لایههای جداشده، استانداردهای لمسی فراتر از WCAG، و چرخهٔ بازخورد مستند است. ناوبری/rtl و جدولهای آن را قابل مقایسه با الگوهای جهانی میکند؛ شکاف باقیمانده نه در «نداشتن زیرساخت» بلکه در «تکمیل پوشش آن در صفحات کاربرنهایی» است.


### یافتههای کلیدی

- سایدبار مشترک دسکتاپ و تب/شیت موبایل بر اساس همان الگوی M3 (۳–۵ مقصد) طراحی شدهاند ([M3](https://m3.material.io/components/navigation-bar/overview))؛ مسیر: `src/components/portal/PortalNav.tsx`, `src/app/student/StudentNav.tsx`.
- حذف `backdrop-blur` و `touch-action: manipulation` با هدف کاهش تأخیر لمس، فراتر از الزام ۲۴px WCAG است ([WCAG](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html))؛ مسیر: `src/components/MobileTabBar.tsx:13-18`.
- تبدیل جدول به کارت بدون بازنویسی صفحه، با گارد ≤۷۶۸px و idle callback: مسیر `src/components/MobileTableEnhancer.tsx:18-63`.
- رعایت چاپ A4 با `@media screen` در `src/styles/mobile-tables.css:9-15`.
- سنجش میدانی ناشناس LCP/INP/CLS: مسیر `src/lib/rum/collector.ts:1-18`.

### جدول خلاصهٔ شواهد

| مؤلفه            | شاهد کد                                                                | اثر موبایل                                                  |
| ---------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| RTL و App Router | `src/app/layout.tsx`, `public/manifest.webmanifest`                    | چیدمان راستچین، standalone portrait                         |
| سایدبار مشترک    | `src/components/portal/PortalNav.tsx`                                  | `hidden lg:flex`، مقصد فعال با بلندترین پیشوند              |
| تبهای پایین      | `src/app/student/StudentNav.tsx`, `src/app/professor/ProfessorNav.tsx` | ۵/۴ تب + bottom sheet                                       |
| جداول چهارلایه   | `src/styles/mobile-tables.css`                                         | کارت، scroll+sticky، action-bar؛ قواعد drawer بلااستفادهاند |
| تزریق برچسب      | `src/components/MobileTableEnhancer.tsx`                               | فقط ≤۷۶۸px، idle callback                                   |
| فوکوس/پرش        | `src/app/globals.css:480-503`                                          | حلقهٔ فوکوس و skip-link                                     |
| بارگذاری         | `src/components/PageSkeleton.tsx`                                      | `aria-live` هنگام ناوبری                                    |
| سوییچر بدون JS   | `src/components/TermSwitcher.tsx`                                      | `<details>` بومی                                            |
| تکامل اخیر       | `src/app/professor/page.tsx:245`                                       | `order-1 lg:order-4`                                        |

### منابع جدید کشفشده

1. `src/app/professor/page.tsx` — شاهد «shortcut-first» با `order-1 lg:order-4` و جابجایی چهار کاشی آمار به ویترین.
2. `src/lib/rum/collector.ts` — سنجش ناشناس LCP/INP/CLS، پیشفرض خاموش و آستانهٔ ۷۶۸px برای تشخیص موبایل.
3. `src/components/PanelHero.tsx` — ویترین مشترک چهار کارتابل؛ `HeroStatsRow` با گرید دوتایی موبایل و `hidden sm:block` در پوسته.
4. `src/components/PageSkeleton.tsx` — اسکلتون با `role="status"` و `aria-live`.
5. `src/components/TermSwitcher.tsx` — سوییچر نیمسال مبتنی بر `<details>` مقاوم به عدم هیدریشن.
6. `public/manifest.webmanifest` — اعلان رسمی `dir: rtl`, `display: standalone`, `orientation: portrait`.
7. [W3C – Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
8. [Material Design 3 – Navigation bar](https://m3.material.io/components/navigation-bar/overview)
9. [NN/g – Touch Targets](https://www.nngroup.com/articles/touch-target-size/)
10. [web.dev – Optimize LCP](https://web.dev/articles/optimize-lcp)
11. [W3C – SC 1.4.4 Resize Text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) — متن تا ۲۰۰٪ بدون loss؛ ارجاع مشترک (tan-admin آن را در فصل ۲ تکرار نخواهد کرد).

---

## <a id="فصل-۲"></a>2. چالشهای تجربهٔ موبایل در پرتالهای آفاق: تراکم، سلسله مراتب، اسکرول، جداول و دسترسیپذیری

### ۲-۱. استدلال: پوشش عملکردی، کیفیت اجرای نابرابر

فصل نخست نشان داد کارتابلهای دانشجو و استاد از الگوی موبایلِ نسبتاً بالغی برخوردارند. بررسی شاخههای `/admin`، `/group-manager`، `/proctor`، `/alumni`، `/applicant`، `/login`، `/help` و درگاههای استعلام عمومی، استدلال مرکزی این فصل را تأیید میکند: **همان زیرساختی که در دو کارتابل اصلی پیاده شده، در بقیهٔ پرتالها یا دیر رسیده یا ناقص مانده است**؛ نتیجه آنکه حساسترین وظایف (تأیید حضور امتحان، ثبت مالی، پذیرش داوطلب) روی موبایل با اصطکاک بیشتری انجام میشوند. شاهد این ناهماهنگی، خودِ کد است: هدر مدیریت با دو ردیف صریح بازطراحی شده (`src/app/admin/layout.tsx:174-243`)، در حالی که هدر مراقب امتحان هنوز `flex` ساده و بدون `flex-wrap` است (`src/app/proctor/layout.tsx:38`).

### ۲-۲. تراکم: ریزنویسی بهعنوان راهحل پیشفرض

مقیاس تایپوگرافی سامانه دو پلهٔ سفارشی دارد: `text-2xs` برابر ۱۲px و `text-3xs` برابر ۱۱px (`tailwind.config.ts:45-48`). این پلهها در تمام پرتالهای مذکور بهصورت پیشفرض ظاهر میشوند، نه استثناء. در منوی مدیریت، سرستونها و زیرنویس نتایج جستوجو `text-3xs`اند (`src/app/admin/AdminNav.tsx:44,225`)؛ در کارتابل دانشآموختگان، شمارهٔ سریال مدارک، هزینهٔ خدمات، وضعیت درخواستها و برچسبهای وضعیت همگی ۱۱pxاند (`src/app/alumni/AlumniClient.tsx:101-105,119,162-167,194-205`)؛ در پنل مراقب، دکمههای «ثبت ورود مراقب» و «QR تحویل اوراق» `text-2xs` و نشان «حاضر/در انتظار» `text-3xs`اند (`src/app/proctor/ProctorExamAttendanceClient.tsx:215-223,242-250`).

جریان داوطلب الگوی مشابهی دارد: تمام برچسبهای فیلدها `text-2xs`، نوار پیشرفت پنجمرحلهای در عرض کامل با برچسبهای ریز (`src/app/applicant/page.tsx:98-107`)، و دکمهٔ اصلی `py-2.5 text-xs` (همان:50). صفحات استعلام، اطلاعات هویتی را در شبکهٔ دوستونی فشرده و برچسبها را `text-3xs` مینویسند (`src/app/verify/[code]/page.tsx:123-160`).

**نکتهٔ قابلتوجه:** کف ۱۱px در صفحات قدیمی دور زده میشود: سند گواهینامه از `text-[8px]` و `text-[9px]` برای اثر انگشت SHA-256 و برچسب تأیید استفاده میکند (`src/app/verify-certificate/VerifyCertificateClient.tsx:256,259`). تحلیل: این مقادیر برای وفاداری چاپی منطقاند، اما روی نمایشگر موبایل زیر ۱۱px عملاً غیرقابلخواندناند و نشان میدهد «کف خوانایی» پلهبندی نشده است.

### ۲-۳. سلسله مراتب: سربرگهای چندردیفه و مسیر گمشدۀ کاربر

چهار الگوی متفاوت سربرگ در چهار پرتال وجود دارد. هدر **مدیریت** صریحاً دو ردیفه است و کد علت را ثبت میکند: «پیشتر … سوییچرها زیر دکمهٔ شناور میافتادند و چیپ دانشگاه از لبهٔ صفحه بیرون میزد» (`src/app/admin/layout.tsx:180-185`)؛ راهحل، رزرو فضای ۵۶px (`w-14`, خط ۱۹۲) و دکمهٔ `fixed top-3 right-3` (`src/app/admin/AdminNav.tsx:119`) است. کشو تمامصفحه (`fixed inset-0 z-50`, خط ۱۳۳) با عرض `w-80 max-w-[85vw]` (خط ۱۳۹) و قفل اسکرول بدنه (خط ۸۲) لایهٔ سومی ایجاد میکند. در عملیات سریع، سه لایه (هدر چسبان + دکمهٔ شناور + دیالوگ) روی عرض ۳۶۰px رقابت میکنند.

**مدیر گروه** هدر `flex-wrap` (سطر ۶۶) دارد و سوییچر گروه (`src/app/group-manager/layout.tsx:104`) آن را عملاً سهردیفه میکند — حال آنکه نوار قرصی موبایل دقیقاً برای «جلوگیری از سهردیفه شدن سربرگ» طراحی شده (`src/app/group-manager/GroupManagerNav.tsx:13-14`). تناقض آشکار است: هدف در نوار ناوبری محقق شده ولی در هدر نقض شده است.

**پرتال مراقب** بدترین حالت را دارد: عنوان بلند «سامانه هوشمند مراقبین آزمون دانشگاه آفاق» (`src/app/proctor/layout.tsx:50`) در کنار سوییچر نقش، دکمهٔ «مدیریت امتحانات» و «خروج» (خطوط ۵۸-۷۷) قرار گرفته، بدون `flex-wrap` و بدون `sticky` (خط ۳۷). **دانشآموختگان** برعکس، هدر چسبان دارد (`src/app/alumni/layout.tsx:20`) ولی هیچ ناوبری داخلی ندارد — تنها «خروج از حساب» (خط ۴۶). **راهنما** اساساً فاقد هدر سامانه است و هر بار نوار شخصی میسازد (`src/components/help/HelpNav.tsx:16-19`).

### ۲-۴. اسکرول: زمینههای متعدد و ناپیدا

کد پر از کانتینرهای اسکرول تو در تو است: بدنهٔ دیالوگ با `overflow-y-auto` (`src/app/admin/AdminNav.tsx:190`) در حالی که بدنه قفل شده (خط ۸۲)، `<main>` با `overflow-y-auto` (`src/app/admin/layout.tsx:250`)، نوار نهگانهٔ مدیر گروه با `overflow-x-auto` و **اسکرولبار پنهان** (`src/app/group-manager/GroupManagerNav.tsx:38`)، نوار جلسات مراقب (`src/app/proctor/ProctorExamAttendanceClient.tsx:192`)، جدول حضور (خط ۲۹۵)، جدول درخواستهای دانشآموخته (`src/app/alumni/AlumniClient.tsx:148`) و جدول راهنما (`src/app/help/[role]/[slug]/page.tsx:78`).

معیار [WCAG 1.4.10 Reflow (AA)](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) میگوید محتوا باید در عرض ۳۲۰CSS px بدون اسکرول دوبعدی قابلاستفاده باشد؛ استثناء جدولها فقط خودِ جدول را میپوشاند، نه سربرگ، جستوجو یا صفحهبندی اطراف آن. پنهان کردن اسکرولبار در نوار مدیر گروه (۹ مقصد با برچسبهای بلند مانند «درخواستهای بدون پیشنیاز») یعنی کاربر نمیداند چند گزینهٔ دیگر وجود دارد.

**مهمترین یافتهٔ این بخش:** در صفحهٔ ورود، پنل معرفی `order-1` و کارت ورود `order-2`اند (`src/app/login/page.tsx:74,106`) و `ShowcaseSlider` قبل از فرم قرار دارد (خط ۹۴). در موبایل (جایی که `lg:grid-cols-5` اعمال نمیشود) اسلایدر و اعلانها بالای فرم میآیند و **فرم ورود به زیر خط تاپ میرود**؛ علاوه بر آن `items-start` روی موبایل (خط ۷۰) جلوهٔ عمودی را تشدید میکند.

### ۲-۵. جداول: چهار لایهٔ ناهمگون

سامانه رسماً چهار لایه دارد: مدل کارت (`table.rt → data-label`, `src/styles/mobile-tables.css:19-68`)، مدل اسکرول با ستون چسبان (`rt--scroll`, خطوط ۷۰-۹۱)، کامپوننت `MobileCardList` (خطوط ۹۳-۱۸۶) و نوار عملیات (خطوط ۲۹۷-۳۲۱)؛ تزریق برچسبها سراسری است (`src/app/layout.tsx:60`). ولی پذیرش آن نابرابر است:

- **مالی** بهترین الگوست: جدول دسکتاپ `hidden md:block` با `min-w-[1180px]` (`src/app/admin/finance/FinanceTable.tsx:71-72`) و ۱۳ ستون در `MobileCardList` (خطوط ۱۹۳-۲۲۱) — حتی کارت موبایل ۱۳ فیلد دارد و هنوز تراکم بالاست.
- **پروندهٔ دانشجو** از `rt--scroll` با `text-2xs` و سلولهای `p-1.5` و دکمههای `px-2 py-0.5 text-2xs` بهره میبرد (`src/app/admin/students/StudentsManagerClient.tsx:1215-1245,1147,1166`).
- **مراقب امتحان**: جدول ۹ستونه با `rt` (`src/app/proctor/ProctorExamAttendanceClient.tsx:295-350`) به کارت تبدیل میشود، اما چکباکسها `w-4 h-4` (۱۶px, خطوط ۳۲۷ و ۳۳۰) و متن روش ثبت `text-[9px]` (خط ۳۴۱)اند.
- **استعلام مالی عمومی**: جدول `rt` داخل `overflow-x-auto` (`src/app/verify-finance/[token]/page.tsx:139-165`).
- **راهنما**: جدول `min-w-96` معادل ۳۸۴px (`src/app/help/[role]/[slug]/page.tsx:80`) — از کف ۳۲۰px فراتر میرود.

تحلیل: «کارت در برابر اسکرول» تصمیمی است که فعلاً در هر صفحه بهصورت جداگانه گرفته میشود. قاعدهٔ واحدی لازم است: ≤۵ ستون → کارت؛ >۵ ستون با نیاز به مقایسهٔ عرضی → `rt--scroll` + ستون چسبان + نوار عملیات.


### ۲-۶. دسترسیپذیری: هدفهای کوچک، ARIA خوب

[WCAG 2.5.8 (AA)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) حداقل ۲۴×۲۴CSS px را الزام میکند (معایب: فاصلهگذاری، معادل، درونخطی، عامل مرورگر، ضروری)؛ [SC 2.5.5 (AAA)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) ۴۴×۴۴px است و [NN/g](https://www.nngroup.com/articles/touch-target-size/) بر اساس مطالعهٔ Parhi و همکاران حد ۱cm×۱cm را توصیه میکند.

در مقابل، قرصهای ناوبری مدیر گروه `h-8` (۳۲px)اند (`src/app/group-manager/GroupManagerNav.tsx:48`)، چکباکسهای مراقب ۱۶pxاند، دکمهٔ «✕» بستن پیام در پرتال دانشآموخته بدون اندازه و بدون `aria-label` است (`src/app/alumni/AlumniClient.tsx:89`)، و لینکهای نانوای مسیر راهنما `px-1 py-0.5`اند (`src/components/help/HelpNav.tsx:56`). جستوجوی منوی مدیریت در موبایل `min-h-[44px]` دارد ولی در `sm:` به `min-h-0 py-1.5` تقلیل مییابد (`src/app/admin/AdminNav.tsx:168`).

سایر اجزا الگوی درستاند: منوی مدیریت `role="dialog"`, `aria-modal`, دکمهٔ Escape و حلقهٔ فوکوس دارد (`src/app/admin/AdminNav.tsx:32,72-77,134`) و آیکونهای تزئینیاش `aria-hidden`اند (خطوط ۵۱،۱۹۸،۲۲۲)؛ کارت ورود از `role="tablist"`/`aria-selected` و `aria-label` برای تمام ورودیها بهره میبرد (`src/app/login/LoginCard.tsx:289-296,311,334,349,363`). ضعف اصلی بنابراین «نبود ARIA» نیست، بلکه **کوچکی هدف لمس و ایکونهای ایموجی بدون `aria-hidden`** در صفحات قدیمیتر است (مثال: `src/app/proctor/layout.tsx:82` و `src/app/proctor/ProctorExamAttendanceClient.tsx:218-222,358`).

### ۲-۷. خلاصه

| چالش                                | شاهد کدی                                                            | اثر موبایل             | شدت   |
| ----------------------------------- | ------------------------------------------------------------------- | ---------------------- | ----- |
| ریزنویسی ۱۱/۱۲px و مقادیر ۸-۹px     | `tailwind.config.ts:45-48`؛ `VerifyCertificateClient.tsx:256,259`   | خوانایی پایین          | بالا  |
| هدر بدون `flex-wrap` در پرتال مراقب | `proctor/layout.tsx:38-77`                                          | فشردگی/بریدگی عناصر    | بالا  |
| فرم ورود زیر اسلایدر                | `login/page.tsx:74,94,106`                                          | افزایش گام تا ورود     | بالا  |
| اسکرولبار پنهان ۹ مقصد              | `GroupManagerNav.tsx:38`                                            | کشفپذیری پایین         | متوسط |
| جدول ۱۱۸۰px و کارت ۱۳فیلدی          | `FinanceTable.tsx:71-72,193-221`                                    | تراکم حتی در حالت کارت | متوسط |
| هدف لمس ۱۶-۳۲px                     | `ProctorExamAttendanceClient.tsx:327,330`؛ `GroupManagerNav.tsx:48` | خطای لمس               | بالا  |
| الگوهای ناهمگون هدر                 | چهار فایل layout                                                    | بار شناختی بین پرتالها | متوسط |

نتیجهٔ میانی: چالشهای آفاق در این پرتالها کمتر «نبود قابلیت» و بیشتر «عدم تعمیم الگوی خوب»اند. فصل سوم با مقایسهٔ Canvas، Ellucian و Workday نشان خواهد داد کدامیک از این الگوها باید بهعنوان استاندارد سراسری پذیرفته شود.

### یافتههای کلیدی

- الگوی موبایل در `/admin` و `/group-manager` پیشرفتهتر از `/proctor` و `/alumni` است؛ شکاف درونسامانهای، نه کمبود طراحی کلی [`admin/layout.tsx:174-243` در برابر `proctor/layout.tsx:38`].
- صفحهٔ ورود در موبایل فرم را بعد از اسلایدر معرفی قرار میدهد [`login/page.tsx:74,94,106`].
- چکباکسهای حضور و غیاب امتحان ۱۶pxاند، کمتر از کف ۲۴px طبق WCAG 2.5.8 [`ProctorExamAttendanceClient.tsx:327,330`].
- کف ۱۱px تایپوگرافی در سند گواهینامه با `text-[8px]`/`text-[9px]` دور زده شده [`VerifyCertificateClient.tsx:256,259`].
- چهار لایهٔ جدول موبایل وجود دارد ولی پذیرش آن در هر صفحه متفاوت است [`mobile-tables.css:19-321`].

### چکیدهٔ دادهها

| شاخص                         | مقدار              | منبع                                                                        |
| ---------------------------- | ------------------ | --------------------------------------------------------------------------- |
| `text-3xs` / `text-2xs`      | ۱۱px / ۱۲px        | `tailwind.config.ts:45-48`                                                  |
| ارتفاع قرص ناوبری مدیر گروه  | ۳۲px (`h-8`)       | `group-manager/GroupManagerNav.tsx:48`                                      |
| اندازه چکباکس مراقب          | ۱۶×۱۶px            | `proctor/ProctorExamAttendanceClient.tsx:327`                               |
| حداقل کف WCAG 2.5.8 / 2.5.5  | ۲۴px / ۴۴px        | [W3C](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |
| کف Reflow                    | ۳۲۰CSS px          | [W3C](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)              |
| توصیه NN/g                   | ۱cm×۱cm            | [NN/g](https://www.nngroup.com/articles/touch-target-size/)                 |
| عرض جدول مالی دسکتاپ         | ۱۱۸۰px             | `admin/finance/FinanceTable.tsx:72`                                         |
| عرض جدول راهنما              | ۳۸۴px (`min-w-96`) | `help/[role]/[slug]/page.tsx:80`                                            |
| تعداد مقصدهای نوار مدیر گروه | ۹                  | `group-manager/GroupManagerNav.tsx:17-27`                                   |

### منابع تازهٔ کشفشده

1. [WCAG 2.2 — Understanding SC 2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
2. [WCAG 2.2 — Understanding SC 1.4.10 Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
3. [NN/g — Touch Targets on Touchscreens](https://www.nngroup.com/articles/touch-target-size/)
4. `src/app/admin/layout.tsx:174-250`
5. `src/app/admin/AdminNav.tsx:30-44,119-168,190-225`
6. `src/app/group-manager/layout.tsx:63-121`
7. `src/app/group-manager/GroupManagerNav.tsx:13-59`
8. `src/app/proctor/layout.tsx:35-88`
9. `src/app/proctor/ProctorExamAttendanceClient.tsx:191-359`
10. `src/app/alumni/layout.tsx:18-60`
11. `src/app/alumni/AlumniClient.tsx:77-215`
12. `src/app/applicant/page.tsx:37-54,80-268`
13. `src/app/login/page.tsx:53-125`
14. `src/app/login/LoginCard.tsx:270-460`
15. `src/app/help/page.tsx:35-114`
16. `src/app/help/[role]/[slug]/page.tsx:36-143`
17. `src/components/help/HelpNav.tsx:16-103`
18. `src/app/verify/[code]/page.tsx:57-177`
19. `src/app/verify-certificate/VerifyCertificateClient.tsx:99-281`
20. `src/app/verify-finance/[token]/page.tsx:25-181`
21. `src/app/admin/finance/FinanceTable.tsx:33-224`
22. `src/app/admin/students/StudentsManagerClient.tsx:1030-1245`
23. `src/app/admin/c/[group]/page.tsx:31-174`
24. `tailwind.config.ts:43-48`

### تکمیل ۲-۲/الف: بدترین مورد خوانایی در لحظهٔ بحرانی

صفحهٔ ثبت حضور استاد از طریق QR سردر کلاس (`src/app/p/[code]/page.tsx`) دقیقاً در لحظهٔ ورود به کلاس و روی موبایل باز میشود و از پرشمارترین مقادیر `text-[9px]` سامانه استفاده میکند: خطوط ۳۲۷، ۳۳۷، ۳۴۴، ۳۵۳، ۳۵۹، ۳۶۱، ۳۶۶، ۵۱۸، ۵۶۵، ۵۷۴، ۵۸۰، ۵۸۲، ۵۸۶، ۵۸۹. برچسبهای `text-3xs` نیز در خطوط ۱۴۱، ۱۴۸، ۳۱۶، ۳۳۳، ۴۷۸، ۴۸۸، ۵۰۰، ۵۲۶، ۵۵۱، ۵۵۸، ۶۲۴، ۶۶۴، ۶۸۰، ۷۰۱ دیده میشوند. دکمهٔ «ثبت حضور» در شیوهٔ control (خط ۳۵۳) تنها `px-2.5 py-1.5 text-[9px]` است — تقریباً ۲۶×۱۳px؛ در حالی که دکمهٔ اصلی همان صفحه (خط ۶۷۵) `w-full py-4 text-sm` دارد. این صفحه «بالاترین ضرورت زمانی + کمترین خوانایی» را دارد و باید در ردیف نخست نقشهٔ اصلاح قرار گیرد.

### تکمیل ۲-۴/ب: drawer بلااستفاده — دو پیادهسازی موازی

قواعد CSS مربوط به drawer در `src/styles/mobile-tables.css:242-273` (`.app-nav`, `.app-nav__scrim`, `.app-nav__toggle`, `data-open`) کد مردهاند: جستوجو در `src/app/admin/AdminNav.tsx` هیچیک از کلاسهای `app-nav` / `app-shell` / `data-open` را ندارد. پیادهسازی واقعی تماماً با کلاسهای خطی Tailwind است (`fixed inset-0 z-50` خط ۱۳۳، `w-80 max-w-[85vw]` خط ۱۳۹، `aria-expanded` خط ۱۱۸). بنابراین نباید به آن قواعد CSS بهعنوان «مکانیسم drawer» استناد کرد؛ خودِ وجود دو پیادهسازی موازی یکی بلااستفاده، یافتهٔ نگهداریپذیری است.

### تکمیل ۲-۵: پوشش `MobileCardList` در پرتالها

`MobileCardList` تنها در FinanceTable نیست؛ در ۸ کلاینت `/admin` استفاده شده: `class-sessions/ClassSessionsClient.tsx`, `edu-expert-assign/EduExpertAssignClient.tsx`, `finance/FinanceTable.tsx`, `students/StudentsManagerClient.tsx`, `exams/ExamPlanningClient.tsx`, `terms/TermsClient.tsx`, `schedule-conflicts/ScheduleConflictsClient.tsx`, `staff/StaffTable.tsx`. مقایسه با فصل ۱ (عدم استفاده در `/student` و `/professor`) تأیید میکند که **پنل مدیریت از حیث پوشش الگوی موبایل جلوتر است**، نه عقبتر.

### تکمیل ۲-۴/ج: مسیرهای عمومی بدون هدر چسبان

مسیرهای `/exam-ticket/[token]` و `/verify-*` فاقد ناوبری پرتالاند و صرفاً `PrintButton` / `VerifyQrBlock` مشترک دارند. تنها `verify-certificate/VerifyCertificateClient.tsx:102` هدر چسبان با `backdrop-blur-md` دارد — استثنایی بر اصل «حذف backdrop-blur در موبایل» که فصل ۱ ثبت کرد. سایر صفحات استعلام (`verify-finance/[token]`, `exam-ticket/[token]`, `verify/[code]`) هدر چسبان ندارند؛ کاربری که QR را اسکن کرده و اسکرول میکند، نمیداند کجاست. `exam-ticket/[token]/page.tsx:138` اطلاعات ثبتنامی را در شبکهٔ دوستونی فشرده میکند (خط ۹۶: `text-[9px]`).

### منابع اضافهشده

1. `src/app/p/[code]/page.tsx:51-710` — صفحهٔ QR حضور استاد، ۱۴ مورد `text-[9px]`، دو استاندارد دکمه در یک صفحه.
2. `src/app/exam-ticket/[token]/page.tsx:20-161` — گیت امتحان، بدون هدر چسبان، شبکهٔ دوستونی.
3. `src/styles/mobile-tables.css:240-273` — قواعد drawer بلااستفاده (کد مرده).

---

## <a id="فصل-۳"></a>3. مقایسهٔ آفاق با سامانههای اطلاعات دانشجویی جهانی (Canvas، Ellucian، Workday) و نقشهٔ اصلاح اولویتبندی‌شده

### ۳٫۱ چارچوب مقایسه و یادداشت روشی

(واقعیت) معیارهای فنی این مقایسه از سه دسته منبع معتبر استخراج شدند: استانداردها — [SC 2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) در سطح AA با حداقل ۲۴×۲۴ پیکسل CSS (و ۴۴×۴۴ پیکسل در معیار سختگیرانهٔ 2.5.5)، و [SC 1.4.10 Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) با عرض ۳۲۰ پیکسل CSS معادل زوم ۴۰۰٪؛ الگوی طراحی — [ناوبری پایین Material Design 3](https://m3.material.io/components/navigation-bar/overview) با ۳ تا ۵ مقصد هموزن و ثابت در سراسر صفحات؛ و پژوهش تجربهٔ کاربر — [Nielsen Norman Group](https://www.nngroup.com/articles/touch-target-size/) با حداقل ۱×۱ سانتیمتر و هشدار دربارهٔ «عدم تقارن دید–لمس» (۲۰۱۹).

(واقعیت) یافتههای داخلی آفاق از پروندههای مخزن مندرج در کارت پارامترهای پژوهش (از جمله `src/components/MobileTabBar.tsx`، `src/components/MobileCardList.tsx`، `src/app/student/StudentNav.tsx`) بهدست آمدهاند؛ چون این منابع داخلیاند، در متن با مسیر پرونده مشخص میشوند نه با پیوند HTTP. (استنتاج) بنابراین «شکاف» در این فصل به معنای ناهماهنگی آفاق با الگوهای جهانی است، نه حکم قطعی دربارهٔ کیفیت کلی سامانه.


### ۳٫۲ اپلیکیشن بومی در برابر مرورگر موبایل

(واقعیت) دانشگاه Rutgers صراحتاً اعلام میکند که مرورگرهای موبایل توسط Canvas پشتیبانی نمیشوند و بهترین تجربه از طریق اپلیکیشن بهدست میآید ([Rutgers Canvas](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/)). (واقعیت) با این حال، حتی اپلیکیشن بومی Canvas هم جامع نیست: صفحهٔ Fresno State میگوید اپلیکیشن نمایه، تقویم، کارهای انجامدادنی، اعلانها و پیامها را نمایش میدهد، ولی آزمونها و ارسال تکالیف باید در مرورگر لپتاپ انجام شوند ([Fresno State](https://academics.fresnostate.edu/canvas/students/student-app.html)). (واقعیت) دانشگاه Griffith نیزم خاطرنشان میکند که اپلیکیشن Canvas Student از تکالیف، بحثها، نمرات، تقویم، کارهای انجامدادنی و پیامها پشتیبانی میکند ([Griffith University](https://www.griffith.edu.au/mobile)). (واقعیت) Rider University نیز اذعان میکند که نمرات غیراعتباری در اپلیکیشن موجود نیستند و برای نمایش جامعتر باید از درگاه وب استفاده شود ([Rider University](https://www.rider.edu/about/offices-services/technology/mobile-app)).

(استنتاج) الگوی غالب در جهان «دو لایهٔ مکمل» است: لایهٔ موبایلی سبک برای مشاهده و اقدامات سریع، و لایهٔ وب کامل برای وظایف حساس یا پرحجم. (واقعیت) آفاق یک وباپلیکیشن Next.js App Router با قابلیت PWA است (کارت پارامترها). (استنتاج) آفاق نمیتواند به توزیع فروشگاه اپلیکیشن تکیه کند، بنابراین باید «برابری عملکردی» را دقیقاً همانجهای که کاربر هست — در مرورگر موبایلی نصبشده — فراهم آورد؛ این موضوع بار مسئولیت طراحی واکنشگرا را در آفاق نسبت به همتایان بومی بیشتر میکند.

### ۳٫۳ آفلاین و عدالت دسترسی

(واقعیت) Instructure در ژوئن ۲۰۲۴ قابلیت آفلاین اپلیکیشن Canvas Student را برای iOS و Android عرضه کرد: دانشجو دروس و مواد منتخب را دانلود میکند، تغییرات بهصورت خودکار همگامسازی میشوند، چند کاربر میتوانند از یک دستگاه مشترک استفاده کنند و قابلیت در سطح مؤسسه فعال یا غیرفعال میشود. همان منبع به پژوهش Hanover Research برای Instructure استناد میکند که ۸۲٪ از دانشجویان تحصیلات عالی، دسترسی به فناوری را مانع اجتماعی–اقتصادی یاد کردهاند ([Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)). (واقعیت) در پروندههای آفاق تنها به PWA اشاره شده و هیچ شاهدی بر ذخیرهٔ آفلاین محتوا یافت نشد. (استنتاج) عدالت دسترسی، بزرگترین شکاف «استراتژیک» آفاق در برابر Canvas است؛ البته این یک شکاف عملکردی فوری نیست و در اولویت P2 قرار میگیرد.

### ۳٫۴ داشبورد شخصی و مرکز اعلانها

(واقعیت) Ellucian تحت نام Central Workspace (که جایگزین Ellucian Experience شده) وعدهٔ «تجربهٔ دیجیتال یکپارچه و شخصیسازیشده» را میدهد: داشبوردهای نقشمحور برای دانشجو، استاد و مشاور، کاهش تعداد ورودها، و گردآوری اطلاعات و کارها از سامانههای student، مالی و HCM در یک نقطه ([Ellucian](https://www.ellucian.com/solutions/ellucian-experience)). (واقعیت) دانشگاه Southern Connecticut این محصول را «داشبورد شخصی برای دسترسی آسان به دروس، خدمات دانشگاه و اعلانها» توصیف میکند ([SCSU](https://inside.southernct.edu/apps)). (واقعیت) IU Mobile صفحهٔ خانهای ارائه میدهد که شامل دروس پیش رو، میانبرها، نمای تحصیلی (GPA و واحدها)، نمرات Canvas، مسدودیتهای حساب (holds)، موجودیها و تاریخهای کلیدی است؛ اعلانها نیز در بهروزرسانی دسامبر ۲۰۲۵ سادهتر شدند ([Indiana University](https://www.iu.edu/mobile-app/index.html)). (واقعیت) Workday از «بینشها و توصیههای شخصیسازیشده» و اعلانهای SMS سخن میگوید و دو مرکز موضوعمحور به نامهای Academics Hub و Finance Hub معرفی میکند ([Workday](https://www.workday.com/en-us/products/student/student-experience.html)).

(واقعیت) آفاق بر پرتالهای ایزوله (دانشجو، استاد، مدیر، مدیر گروه، عمومی) بنا شده و در پرتال دانشجو/استاد یک برگهٔ ناوبری ۲۱ مقصدی وجود دارد (`src/app/student/StudentNav.tsx`, `src/app/professor/ProfessorNav.tsx`). (استنتاج) ایزولهای قوت آفاق در شفافیت نقشهاست، ولی نبود یک «مرکز وظایف» مشترک، آن ۲۱ مقصد را به مکانیسم جبرانکننده تبدیل کردهاست. نزدیکترین الگوی جهانی یعنی «داشبورد + اعلان + میانبر» در آفاق هنوز بهطور صریح پیادهم نشدهاست.

### ۳٫۵ لینکهای عمیق و یکپارچگی ثبتنام، نمرات و مالی

(واقعیت) Rider از قابلیت «پیوند مستقیم به Canvas» در اپلیکیشن خود یاد میکند ([Rider](https://www.rider.edu/about/offices-services/technology/mobile-app)). (واقعیت) IU Mobile دسترسی «یک کلیکی» به Canvas، Zoom، Kaltura و One.IU فراهم میکند، جستجوی سراسری آن وظایف One.IU را جستجو میکند و علاقهمندیها روی صفحهٔ خانهای قابل قراراند ([Indiana University](https://www.iu.edu/mobile-app/index.html)). (واقعیت) Workday Student در دانشگاه Arkansas at Pine Bluff فرآیندهای پذیرش تا فارغالتحصیلی شامل ثبتنام، نمرهدهی، مشاوره و رونوشت را در یک بستر واحد قرار میدهد و دانشجو از طریق اپلیکیشن موبایل میتواند درس بگیرد، نمره ببیند، کمکمالی بررسی کند، شهریه بپردازد و رونوشت درخواست کند ([UAPB](https://uapb.edu/administration/academic-affairs/center-for-teaching-learning/workday-student-info-hub/)). (واقعیت) نمونهٔ Bentley نشان میدهد یکپارچگی Workday تا سطح add/drop، کمکمالی و پرداخت صورتحساب پیش میرود ([Bentley](https://www.bentley.edu/offices/workday-student/students)). (واقعیت) همان منبع UAPB به اعلانهای فشاری اختیاری (opt-in) در اپلیکیشن موبایل Workday اشاره میکند ([UAPB](https://uapb.edu/administration/academic-affairs/center-for-teaching-learning/workday-student-info-hub/)).

(استنتاج) آفاق از نظر «عمق داده» ضعیف نیست — سامانهٔ چهارلایهٔ جداول (`src/styles/mobile-tables.css`, `src/components/MobileTableEnhancer.tsx`) نشاندهندهٔ بلوغ فنی است — بلکه از نظر «آدرسپذیری» ضعیف است: مقصدها بیشتر از طریق برگهٔ ناوبری قابل دسترساند تا از طریق URLها و میانبرهای قابلاشتراک. محور پیشنهاد P1 در همین نقطه است.

### ۳٫۶ ناوبری ۳–۵ مقصد و ابعاد اهداف لمسی

(واقعیت) Material Design 3 تصریح میکند که ناوبری پایین باید ۳ تا ۵ مقصد هموزن داشتهباشد، مقصدها نباید تغییر کنند و باید در تمام صفحات سازگار بمانند ([M3](https://m3.material.io/components/navigation-bar/overview)). (واقعیت) WCAG 2.2 حداقل ۲۴×۲۴ پیکسل CSS را الزام میکند و استثناء «فاصلهٔ ۲۴ پیکسلی» را تنها زمانی میپذیرد که دایرهٔ ۲۴ پیکسلی اطراف هدف کوچک، هدف دیگری را قطع نکند ([WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)). (واقعیت) NN/g یادآور میشود متوسط نوک انگشت ۱٫۶ تا ۲ سانتیمتر و شست ۲٫۵ سانتیمتر است و «اهداف کوچک، نه انگشتان چاق، مقصرند» ([NN/g](https://www.nngroup.com/articles/touch-target-size/)).

(واقعیت) MobileTabBar آفاق دقیقاً ۳ تا ۵ مقصد و اهداف ۴۴ پیکسلی دارد (`src/components/MobileTabBar.tsx`) — یعنی از الگوی جهانی و از معیار ۴۴×۴۴ پیشرو است. (واقعیت) در عین حال، دکمههای ریز داخل جداول، برگهٔ ۲۱ مقصدی، و آیکونهای ایموجی بدون `aria-hidden` در همان مخزن ثبت شدهاند. (استنتاج) این ناهماهنگی «پوستهٔ منطبق، محتوا و ناوبری ثانویهٔ نامنطبق» الگوی اصلی شکاف آفاق است؛ یعنی مشکل اساسی در کمبود استاندارد نیست، بلکه در اجرای ناهمگون آن در سطح اجزاست.

### ۳٫۷ جریان مجدد در عرض ۳۲۰ پیکسل

(واقعیت) WCAG 1.4.10 عرض ۳۲۰ پیکسل CSS (معادل ۱۲۸۰ پیکسل در زوم ۴۰۰٪) را الزام میکند؛ جداول داده از الزام عدم اسکرول دوبعدی معافاند،اما تک تک سلولهای جدول، و همچنین عنوانها، فیلدهای جستجو و صفحهبندی همراه جدول، معاف نیستند ([WCAG Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)). (واقعیت) در آفاق «چند بافت اسکرول»، جداول پهنای خواندنی و عدم استفاده از `MobileCardList` در پرتال دانشجو و استاد ثبت شدهاست (`src/components/MobileCardList.tsx`, `src/app/student/transcript/TranscriptView.tsx`, `src/app/professor/attendance/AttendanceMatrixSheet.tsx`). (استنتاج) خطر اصلی، اسکرول دوبعدیِ تودرتو است: جدول معاف است، ولی کانتینرها و کنترلهای اطراف آن معاف نیستند، و همینجاست که تجربهٔ «گم شدن در صفحه» رخ میدهد.

### ۳٫۸ جدول مقایسهٔ خلاصه

| بُعد                 | الگوی جهانی (منبع)                                                                                                                                                                                                     | وضعیت آفاق                         | ارزیابی                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------- |
| بومی در برابر مرورگر | اپلیکیشن توصیه میشود، ولی وظایف حساس در وب ([Rutgers](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/), [Fresno](https://academics.fresnostate.edu/canvas/students/student-app.html))    | وباپلیکیشن PWA                     | نیاز به برابری عملکردی (استنتاج) |
| آفلاین/عدالت         | دانلود و همگامسازی خودکار، ۸۲٪ مانع دسترسی ([Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access))                        | PWA، بدون شاهد آفلاین              | شکاف استراتژیک (استنتاج)         |
| داشبورد شخصی         | نقشمحور + اعلانها ([Ellucian](https://www.ellucian.com/solutions/ellucian-experience), [IU](https://www.iu.edu/mobile-app/index.html))                                                                                 | پرتالهای ایزوله، ۲۱ مقصد           | شکاف ساختاری (استنتاج)           |
| اعلان/مرکز           | اعلان فشاری و SMS ([Workday](https://www.workday.com/en-us/products/student/student-experience.html), [UAPB](https://uapb.edu/administration/academic-affairs/center-for-teaching-learning/workday-student-info-hub/)) | شاهدی در کارت پارامترها نیست       | شکاف (استنتاج)                   |
| لینک عمیق            | پیوند مستقیم به Canvas و One.IU ([Rider](https://www.rider.edu/about/offices-services/technology/mobile-app), [IU](https://www.iu.edu/mobile-app/index.html))                                                          | ناوبری عمدتاً از طریق برگه         | شکاف آدرسپذیری (استنتاج)         |
| ثبتنام/نمرات/مالی    | یکپارچه ([UAPB](https://uapb.edu/administration/academic-affairs/center-for-teaching-learning/workday-student-info-hub/), [Workday](https://www.workday.com/en-us/products/student/student-experience.html))           | پرتالهای جدا                       | قوت ایزولاسیون، ضعف پیوستگی      |
| ۳–۵ مقصد             | [M3](https://m3.material.io/components/navigation-bar/overview)                                                                                                                                                        | MobileTabBar ۳–۵ مقصد              | منطبق (واقعیت)                   |
| ۲۴/۴۴ پیکسل          | [WCAG](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [NN/g](https://www.nngroup.com/articles/touch-target-size/)                                                                              | ۴۴px در نوار، دکمههای ریز در جداول | ناهمگون (استنتاج)                |
| ۳۲۰ پیکسل            | [WCAG Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)                                                                                                                                                 | اسکرول تودرتو + جداول پهن          | نیاز به آزمون (استنتاج)          |


### ۳٫۹ نقشهٔ اصلاح اولویتبندی‌شده

(استنتاج) اولویتبندی براساس «تأثیر بر تکمیل وظیفه و انطباق استاندارد» در برابر «هزینه و ریسک» انجام شد. P0 خطاهاییاند که امروز مانع کار یا نقض انطباقاند؛ P1 ساختار ناوبری و یکپارچگیاند؛ P2 قابلیتهای استراتژیکاند.

| اولویت   | اقدام                                                                                                                                                                       | پیوند به یافتهٔ آفاق                                                 | تلاش | ریسک  | معیار پذیرش                                                                                                                                                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P0-1** | رفع باگ `startsWith` در تعیین تب.active → تطابق دقیق مسیر                                                                                                                   | `StudentNav.tsx`, `ProfessorNav.tsx`                                 | XS   | کم    | در تمام مسیرها حداکثر یک تب فعال؛ تست ۳۲۰px در ۵ پرتال                                                                                                                                                                                                 |
| **P0-2** | بزرگ کردن هدف لمسی تمام دکمههای جدول و دکمهٔ QR حضور (`p/[code]`) به حداقل ۲۴×۲۴ و ترجیحاً ۴۴×۴۴ CSS px                                                                     | دکمههای ریز جداول، `p/[code]`                                        | S    | کم    | اسکریپت اندازهایگیری: ۱۰۰٪ دکمهها ≥۲۴px؛ [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)                                                                                                                            |
| **P0-3** | افزودن `aria-hidden="true"` به ایموجیهای تزئینی و تأمین برچسب متنی                                                                                                          | آیکونهای ایموجی                                                      | XS   | کم    | عدم تکرار ایموجی در صفحهخوان؛ تست کیبورد                                                                                                                                                                                                               |
| **P0-4** | فعالسازی `MobileCardList` در نمای رونوشت و حضور–غیاب بهجای جدول پهن                                                                                                         | `MobileCardList.tsx` استفاده نشده                                    | M    | متوسط | در ۳۲۰px بدون اسکرول افقی خارج از سلول؛ [WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)                                                                                                                                         |
| **P0-5** | حذف بافتهای اسکرول تودرتو در پوستهٔ پرتالها                                                                                                                                 | several scroll contexts                                              | M    | متوسط | اسکرول صفحه تک؛ نوار پایین همیشه قابل دسترس                                                                                                                                                                                                            |
| **P1-1** | جایگزینی برگهٔ ۲۱ مقصدی با ۳–۵ مقصد + «بیشتر» ([M3](https://m3.material.io/components/navigation-bar/overview))                                                             | nav sheet                                                            | L    | متوسط | حداکثر ۵ مقصد ثابت؛ دسترسی به تمام ۲۱ مقصد حداکثر ۲ کلیک                                                                                                                                                                                               |
| **P1-2** | ایجاد «داشبورد وظایف» نقشمحور (مانند [Ellucian](https://www.ellucian.com/solutions/ellucian-experience))                                                                    | نبود مرکز                                                            | L    | بالا  | نمرات، ثبتنام، مالی و اعلان در یک صفحهٔ آغازین                                                                                                                                                                                                         |
| **P1-3** | آدرسپذیر کردن مقصدها با URL پایدار و میانبر ([IU](https://www.iu.edu/mobile-app/index.html))                                                                                | ناوبری برگهای                                                        | M    | متوسط | هر مقصد قابل bookmark و اشتراکگذاری و ذخیره                                                                                                                                                                                                            |
| **P1-4** | مرکز اعلان درونبرنامهای ([Workday](https://www.workday.com/en-us/products/student/student-experience.html))                                                                 | نبود اعلان                                                           | M    | متوسط | اعلانها قابل علامتگذاری بهعنوان خواندهشده و قابل فیلتر                                                                                                                                                                                                 |
| **P2-1** | همگامسازی آفلاین محتوا ([Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)) | `PwaRegister.tsx` تنها Service Worker سبک است، نه ذخیرهٔ کامل آفلاین | L    | بالا  | پس از نصب، دروس منتخب بدون اتصال قابل خواندناند؛ تغییرات آفلاین پس از اتصال مجدد همگامسازی میشوند ([Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)) |
| **P2-2** | ارزیابی اپلیکیشن بومی یا PWA نصبپذیر بهعنوان لایهٔ سبک ([Rutgers](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/))                           | وبمحوری                                                              | L    | بالا  | تصمیمنامهٔ مستند براساس تحلیل هزینه–منفعت                                                                                                                                                                                                              |

### ۳٫۱۰ مقایسهٔ عمیقتر با اپ مودل و سامانههای جهانی یادگیری الکترونیکی — بهویژه جریان آزمون آنلاین

#### ۳٫۱۰٫۱ طرح دعوی

(استنتاج) تا اینجای فصل، آفاق با سامانههای اطلاعات دانشجویی (SIS) مقایسه شدهاست؛ حالآنکه نزدیکترین رقیب مفهومی آن نه Workday است و نه Ellucian، بلکه **اپ مودل** است: هر دو آزمون را جزئی از جریان درس میدانند و هر دو کوشیدهاند آن را در همان بستر موبایل اجرا کنند. دعوی این پیوست آن است که آفاق از نظر «موتور آزمون» — تایمر سمت سرور، ذخیرهٔ خودکار، ضربان حضور، نظارت وبکم — از اپ مودل و همتایان جهانی جلوتر است، ولی از نظر «تعیین صریح مرز قابلیتها» عقبتر است. مودل محدودیتهای خود را کدگذاری و مستند میکند؛ آفاق قابلیتهای خود را پیاده میکند، اما شرطهای اعتبارشان را در رابط کاربری آشکار نمیسازد. بنابراین درس قابلانتقال، «کپی کردن ذخیرهٔ آفلاین پاسخها» نیست، بلکه «کپی کردن انضباط اعلام شرطها و نشان دادن وضعیت» است.

#### ۳٫۱۰٫۲ شواهد و مقایسه

**(واقعیت) خط پایهٔ مودل.** اپ رسمی مودل صریحاً «مرور محتوای دروس حتی هنگام آفلاین بودن»، «دریافت اعلان فوری از پیامها و رویدادها» و «تلاش در آزمونها» را در فهرست قابلیتهای خود میآورد ([Moodle app](https://docs.moodle.org/en/Moodle_app)) و صفحهٔ تفصیلی قابلیتها همانها را تکرار میکند ([Moodle app features](https://docs.moodle.org/en/Moodle_app_features)). زبان فارسی (fa) در فهرست زبانهای اپ حضور دارد ([همان منبع](https://docs.moodle.org/en/Moodle_app_features)) — نکتهای که آفاق را از حیث زبانی در برابر الگوی جهانی قرار میدهد.

**(واقعیت) مرزهایی که مودل خود میگذارد.** همان مستندات مرزی قاطع ترسیم میکنند: آزمونهایی که «مرورگر امن» (safe browser) میطلبند **در اپ پشتیبانی نمیشوند**، سؤالهای تشریحی که نیازمند آپلود فایلاند مستثنااند، و انواع سؤال مربوط به پلاگینها بدون پشتیبانی remote-add-on کار نمیکنند ([Moodle Mobile quiz](https://docs.moodle.org/en/Moodle_Mobile_quiz)). از سوی دیگر، رفتار «سؤالهای مسدودشده» (که مستلزم پاسخ به سؤال قبلاند) نیازمند پشتیبانی صریحاند ([همان](https://docs.moodle.org/en/Moodle_Mobile_quiz)).

**(واقعیت) آفلاین فقط وقتی که معنای نمرهدهی اجازه دهد.** آفلاینشدن آزمون در مودل پیشفرض خاموش است و تنها زمانی مجاز است که (۱) محدودیت زمانی وجود نداشتهباشد، (۲) رفتار سؤال «deferred feedback» (با یا بدون CBM) باشد، (۳) محدودیت آدرس شبکهای نباشد و (۴) از نسخهٔ 4.3.1 ناوبری ترتیبی (sequential) بهکار نرود. علاوهبرآن، «سؤالها دانلود میشوند، ولی پاسخهای معتبر خیر» ([Moodle Mobile quiz offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)). همگامسازی «سؤال به سؤال» است و حل تعارض براساس شمارهٔ توالی و آخرین زمان اقدام ([همان](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)). مهمتر آنکه مستند آفلاین هشدار میدهد اقدامات انجامشده در آفلاین «با زمان همگامسازی در سامانه ثبت میشوند، نه با زمان وقوعشان» ([Moodle app offline features](https://docs.moodle.org/en/Moodle_app_offline_features)). (استنتاج) یعنی مودل خود آفلاین را برای آزمونهای حساس بهزمان نامناسب میداند — نکتهای که مستقیماً به تصمیم آفاق دربارهٔ بافر محلی مربوط است.

**(واقعیت) موتور آزمون آفاق.** آفاق سه لایهٔ همزمان دارد: تایمر مبتنی بر `remainingMs` دریافتی از سرور با ارسال خودکار در `TIMEOUT`، صفٔ `dirtyRef` با `flush` سهثانهای و بافر `localStorage` تحت کلید `oea:${attemptId}`، و ضربان ۴۰ثانهای حضور (`src/app/student/online-exams/attempt/[attemptId]/AttemptRunner.tsx:99-120,157-190`)؛ دروازهٔ قفل و نظارت از طریق SEB و وبکم در (`src/app/student/online-exams/attempt/[attemptId]/ExamGuard.tsx`) و صفحهٔ پیشپرواز در (`src/app/student/online-exams/[id]/check/CheckClient.tsx:53-96,166-178`) پیاده شدهاند. (واقعیت) در عینحال سطح موبایل همان انضباط پوستهٔ فصل نخست را ندارد: جدول ۷ستونهٔ فهرست آزمونها داخل `overflow-x-auto` (`src/app/student/online-exams/StudentExamsClient.tsx:129-171`)، دکمههای `text-2xs` (۱۲px) و `text-3xs` (۱۱px)، پالت سؤال `h-9 w-9` یعنی **۳۶px** (`AttemptRunner.tsx:469-479`)، نوار ثابت نظارت با `backdrop-blur` (`ExamGuard.tsx:270`) و متن رضایت ۱۱–۱۲px (`CheckClient.tsx:200-220`).

**(واقعیت) همتایان جهانی مرز را کج میگذارند.** Canvas الگوی معکوس دارد: Rutgers اعلام میکند مرورگر موبایل تنها زمانی پشتیبانی میشود که اپ مستقیماً به آن لینک دهد، «مانند زمانی که دانشجو برخی انواع آزمونها را میگذراند» ([Rutgers Canvas](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/))؛ Fresno State صریحتر است: «آزمونها، امتحانات و ارسال تکالیف باید در لپتاپ و از طریق مرورگر Canvas انجام شوند» ([Fresno State](https://academics.fresnostate.edu/canvas/students/student-app.html)). Brightspace Pulse نمای یکپارچهای از تقویم، مطالعه، تکلیف، ارزیابی، نمره و اعلان است ([Tri-C](https://www.tri-c.edu/online-learning/technology-resources/brightspace/pulse-mobile-app.html)) و همان منبع توصیه میکند «برای امتحانات یا آزمونهای حیاتی صرفاً به اپ تکیه نکنید» ([همان](https://www.tri-c.edu/online-learning/technology-resources/brightspace/pulse-mobile-app.html)). Google Classroom آزمون را به Google Forms واگذار میکند و «حالت قفل» تنها بر Chromebookهای تحت مدیریت مدرسه اعمال میشود ([Google Classroom Help](https://support.google.com/edu/classroom/answer/9095575?hl=en))؛ در حالت قفل، ابزارهای دسترسپذیری چون ChromeVox، کنتراست بالا و ذرهبین کماکان کار میکنند ([Google Help](https://support.google.com/edu/classroom/answer/6084551?hl=en-gb)).

**(واقعیت) اعلان، نقشها و یک نقطهٔ مقابل.** مودل اعلانها را دوگانه میکند: رویدادهای تقویم محلی و اعلانهای push برای پیامها، پستها و تکالیف، با تنظیمات ترجیحی درون اپ ([Moodle app notifications](https://docs.moodle.org/en/Mobile_app_notifications))؛ اعلان رمزشده با X25519 است و محدودیتهایی چون عدم پشتیبانی rich push و تأخیر iOS دارد ([همان](https://docs.moodle.org/en/Mobile_app_notifications)). ادمینها میتوانند «استفادهٔ آفلاین»، تک تک ماژولها و حتی منوی داشبورد را غیرفعال کنند ([Moodle app guide for admins](https://docs.moodle.org/en/Moodle_app_guide_for_admins)). (واقعیت) بااینهم، دانشگاه Glasgow از ۱۵ اکتبر ۲۰۲۵ اتصال مودل خود به اپ رسمی را قطع کرد و علت را «محدودیتهای عملکردی و تجربهٔ کاربری» اعلام نمود و ورود از طریق مرورگر و ذخیره به صفحهٔ خانهای دستگاه را توصیه کرد ([University of Glasgow](https://www.gla.ac.uk/myglasgow/moodle/app/)). (استنتاج) این شاهد نقطهٔ تعادلی است: «اپ بومی» فی نفسه برتر نیست و تصمیم آفاق مبنی بر PWA میتواند همان استدلال مستند Glasgow را داشتهباشد.

#### ۳٫۱۰٫۳ تحلیل

(استنتاج) مقایسه سه الگوی متفاوت از «مرز» را آشکار میسازد. مودل مرز را **شرطی** میکند: آزمون فقط وقتی آفلاین میشود که معنای نمرهدهیاش اساساً آفلاینپذیر باشد. Canvas و Brightspace مرز را **دامنهای** میکنند: آزمون حساس به مرورگر کامل یا لپتاپ سپرده میشود. آفاق مرز را **امنیتی** میکند (SEB)، ولی بافر محلی را برای همهٔ سطوح نظارت یکسان ارائه میدهد.

(استنتاج) نکتهٔ قابلتوجه آن است که الگوریتم ادغام آفاق تنها زمانی پاسخ محلی را میپذیرد که پاسخ سرور خالی باشد (`AttemptRunner.tsx:137-145`)؛ این با «شمارهٔ توالی» مودل متفاوت است و در سناریوی تلاش مجدد یا پاسخ اصلاحشده، میتواند پاسخ کهنهای را دوباره زنده کند. (استنتاج) از سوی دیگر، آفاق نباید قید «زمان ثبت» مودل را نادیده بگیرد: چون مودل اقدامات آفلاین را بهزمان همگامسازی ثبت میکند، کپی کردن ذخیرهٔ آفلاین پاسخها برای آزمونهای SEB/وبکم نهتنها سودی ندارد، بلکه زنجیرهٔ اعتبار زمانی رخدادها را میشکند.

(استنتاج) در بُعد لمسی نمیتوان گفت «اپ مودل استانداردتر است»، زیرا مودل سند رسمی اندازهٔ ۴۴px هدف لمسی منتشر نکردهاست؛ آنچه منتشر کرده، رهنمود تراکم است: «تعداد سؤالها در هر صفحه را محدود کنید تا در صفحهای باریک بیش از ۵ سؤال نمایش داده نشود» ([Creating Moodle-app-friendly courses](https://docs.moodle.org/en/Creating_Moodle-app-friendly_courses)). آفاق با ۳۶px در پالت دقیقاً میان کف ۲۴px ([WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)) و کف ۴۴px ([SC 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)) قرار دارد — نه نقض آشکار، نه پیروی از الگوی پوستهٔ خود. (استنتاج) شفافیت آفاق در `CheckClient.tsx:237-240` («بازدارنده است، نه قفل سیستمی») و شفافیت مودل دربارهٔ نبود تشخیص jailbreak و نبود pinning گواهی ([Moodle app security](https://docs.moodle.org/en/Moodle_app_security)) الگوی قابلتقلیدیاند: اعتماد از طریق صداقت در بیان محدودیت، نه ادعای امنیت مطلق.

#### ۳٫۱۰٫۴ ردیف توصیهٔ بهروزشده برای جریان آزمون آنلاین

(استنتاج) ردیفهای زیر مکمل جدول ۳٫۹اند و فقط به آزمون آنلاین اختصاص دارند.

| اولویت | اقدام | الگوی قابلکپی | نباید کپی شود |
| ------ | ----- | -------------- | ---------------- |
| **P0-E1** | پالت سؤال ۳۶→۴۴px، متن ۱۱/۱۲px→≥۱۴px و حذف `backdrop-blur` از نوار نظارت | پوستهٔ خود آفاق + [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | — |
| **P0-E2** | جدول ۷ستونهٔ فهرست آزمونها → کارت یا `rt--scroll` با ستون چسبان | چهارلایهٔ جداول (`src/styles/mobile-tables.css`) | — |
| **P0-E3** | نمایش صادقانهٔ وضعیت ارسال: در قطع اتصال هنگام submit، پیام «ارسالناموفق + شمارهٔ تلاش» و تاریخچهٔ محلی | الگوی شفافیت مودل در [offline features](https://docs.moodle.org/en/Moodle_app_offline_features) | — |
| **P1-E1** | نشان «شرط اجرا» کنار هر آزمون: بدونمحدودیتزمانی / SEB / وبکم / آفلاینپذیر | شرطهای صریح [Moodle offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts) | — |
| **P1-E2** | افزودن شمارهٔ توالی و `lastActionAt` به `PATCH /answer` و حل تعارض سؤالبهسؤال | [Moodle conflict resolution](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts) | — |
| **P1-E3** | مرکز اعلان: شروع/پایان/اعلام نمره، با ترجیح کاربر | [Moodle notifications](https://docs.moodle.org/en/Mobile_app_notifications) | — |
| **P2-E4** (منع) | بافر محلی فقط برای آزمونهای `level=NONE` و آزمونهای تکوینی | — | **ذخیرهٔ آفلاین پاسخ و حالت «پایانیافته ولی ارسالنشده» را به آزمونهای SEB/وبکم تعمیم ندهید**: مرورگر امن اساساً در اپ پشتیبانی نمیشود، و آزمونهای دارای محدودیتزمانی آفلاینپذیر نیستند ([Moodle Mobile quiz](https://docs.moodle.org/en/Moodle_Mobile_quiz), [offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)) و Google حالت قفل را به Chromebook تحت مدیریت محدود میکند ([Google](https://support.google.com/edu/classroom/answer/9095575?hl=en)). |

#### ۳٫۱۰٫۵ جمع بندی

(استنتاج) آفاق نیازی ندارد آزمون آنلاین خود را «مودلوار» کند؛ برعکس، موتور آزمون آن — تایمر سرور، ذخیرهٔ دورهای، ضربان حضور، پیشپرواز SEB و رضایت وبکم — از الگوی «اپ سبک + وب کامل»ی که Canvas و Brightspace برگزیدهاند، یکپارچهتر است. شکاف در جای دیگری است: آفاق مانند مودل **شرطهای اجرای آزمون را بهصورت قابلخواندن برای دانشجو اعلام نمیکند**، و همانگونه که فصل ۱ و ۲ نشان دادند، الگوی موبایل خود را در لحظهٔ بحرانی آزمون بهکار نگرفتهاست. مسئولیت آفاق در این لحظه سنگینتر از مودل است، چون برخلاف مودل نمیتواند مسئولیت را به «صفحهٔ دسکتاپ» منتقل کند ([Rutgers](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/), [Glasgow](https://www.gla.ac.uk/myglasgow/moodle/app/)). سه اقدام کمهزینه — بهبود لمس پالت، تبدیل جدول فهرست به کارت، و نشان شرط اجرا — بیشتر ارزش اصلاحی این بخش را تأمین میکند؛ و یک اقدام باید صریحاً انجام نشود: تعمیم بافر آفلاین پاسخ به آزمونهای نظارتشده.

#### یافتههای کلیدی بخش ۳٫۱۰

- اپ مودل آزمون را درون اپ اجرا میکند، ولی آزمونهای نیازمند safe browser و انواع سؤال پلاگینمحور را صریحاً پشتیبانی نمیکند ([Moodle Mobile quiz](https://docs.moodle.org/en/Moodle_Mobile_quiz)) (واقعیت).
- آزمون آفلاین مودل پیشفرض خاموش و مشروط به نبود محدودیتزمانی و نبود ناوبری ترتیبی است؛ پاسخها همگامسازی میشوند، ولی اقدامات بهزمان همگامسازی ثبت میگردند ([offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts), [offline features](https://docs.moodle.org/en/Moodle_app_offline_features)) (واقعیت).
- آفاق دارای تایمر سرور + flush سهثانهای + بافر localStorage + ضربان ۴۰ثانهای است، ولی پالت ۳۶px و متن ۱۱–۱۲px دارد (`AttemptRunner.tsx`, `CheckClient.tsx`) (واقعیت).
- Fresno State و Rutgers آزمونها را به مرورگر لپتاپ/کامل سپارند و Brightspace Pulse توصیه میکند برای آزمون حیاتی به اپ تکیه نشود ([Fresno](https://academics.fresnostate.edu/canvas/students/student-app.html), [Rutgers](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/), [Tri-C](https://www.tri-c.edu/online-learning/technology-resources/brightspace/pulse-mobile-app.html)) (واقعیت).
- Glasgow از اکتبر ۲۰۲۵ اپ رسمی مودل را کنار گذاشت و مرورگر ذخیرهشده در صفحهٔ خانه را توصیه کرد ([Glasgow](https://www.gla.ac.uk/myglasgow/moodle/app/)) (واقعیت) — استنتاج: PWA آفاق میتواند انتخابی معتبر باشد.

#### چکیدهٔ دادهها — بخش ۳٫۱۰

| شاخص | مقدار | منبع |
| ---- | ----- | ---- |
| شرطهای آزمون آفلاین مودل | ۴ شرط + پیشفرض خاموش | [MoodleDocs](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts) |
| دورهٔ `flush` آفاق | ۳۰۰۰ms | `AttemptRunner.tsx:171-175` |
| دورهٔ ضربان حضور آفاق | ۴۰۰۰۰ms | `AttemptRunner.tsx:179-190` |
| اندازهٔ پالت سؤال آفاق | ۳۶×۳۶px (`h-9 w-9`) | `AttemptRunner.tsx:469-479` |
| کف هدف لمسی AA / پیشرو | ۲۴ / ۴۴px | [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |
| رهنمود تراکم مودل | ≤۵ سؤال در صفحهٔ باریک | [MoodleDocs](https://docs.moodle.org/en/Creating_Moodle-app-friendly_courses) |
| تاریخ کنارگذاشتن اپ مودل توسط Glasgow | ۱۵ اکتبر ۲۰۲۵ | [Glasgow](https://www.gla.ac.uk/myglasgow/moodle/app/) |
| رمزگذاری اعلان push مودل | X25519 | [MoodleDocs](https://docs.moodle.org/en/Mobile_app_notifications) |

### ۳٫۱۱ جمعبندی

(واقعیت) آفاق در سطح «پوسته» — نوار ۳–۵ مقصد، اهداف ۴۴ پیکسلی، safe-area، skip-link، focus ring، reduced motion، preload فونت و PWA — از الگوهای جهانی پیروی میکند و حتی در برخی موارد از حداقل WCAG فراتر میرود ([M3](https://m3.material.io/components/navigation-bar/overview), [WCAG](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)). (استنتاج) شکاف اصلی در «لایهٔ محتوا و معنا» است: جداولی که در موبایل خوانده نمیشوند، ناوبری ۲۱ مقصدی، و نبود مرکز وظایف و اعلان. الگوی Canvas، Ellucian و Workday نشان میدهد که پاسخ جهانی، ترکیب «داشبورد شخصی + اعلان + لینک عمیق + برابری بومی/وب» است. (استنتاج) نقشهٔ پیشنهادی نشان میدهد که بیش از نیمی از ارزش اصلاحی آفاق، با تلاش XS تا M و ریسک کم تا متوسط قابل تحصیل است و نیازی به بازنویسی معماری چهارلایهٔ جداول ندارد؛ کافی است همان زیرساخت موجود در مسیر موبایل بهدرستی بهکار گرفته شود.

### یافتههای کلیدی

- **قوت پوسته**: MobileTabBar با ۳–۵ مقصد و ۴۴px با [M3](https://m3.material.io/components/navigation-bar/overview) و [WCAG 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) همخوان است (واقعیت).
- **ناهماهنگی اجرا**: دکمههای ریز جدول و ایموجیهای بدون `aria-hidden`با [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) ناسازگاراند (واقعیت داخلی + استنتاج).
- **عدالت دسترسی بهعنوان معیار جهانی**: ۸۲٪ از دانشجویان، دسترسی به فناوری را مانع اجتماعی–اقتصادی دانستهاند ([Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)) (واقعیت).
- **مرکزسازی، الگوی غالب**: [Ellucian](https://www.ellucian.com/solutions/ellucian-experience)، [Workday](https://www.workday.com/en-us/products/student/student-experience.html) و [IU](https://www.iu.edu/mobile-app/index.html) همگی بر یک نقطهٔ ورود شخصیسازیشده تأکید دارند (واقعیت).
- **معافیت جدول مطلق نیست**: عنوان و جستجو و صفحهبندی همراه جدول باید در ۳۲۰px جریان یابند ([WCAG Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)) (واقعیت).

### خلاصهٔ دادهها

| شاخص                        | مقدار                       | منبع                                                                                                                                                                  |
| --------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| حداقل هدف لمسی (AA)         | ۲۴×۲۴ CSS px                | [WCAG 2.2 SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)                                                                             |
| هدف لمسی پیشرو (Enhanced)   | ۴۴×۴۴ CSS px                | [WCAG 2.2 SC 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)                                                                            |
| عرض جریان مجدد              | ۳۲۰ CSS px = ۱۲۸۰px در ۴۰۰٪ | [WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)                                                                                                |
| تعداد مقاصد ناوبری پایین    | ۳ تا ۵                      | [Material Design 3](https://m3.material.io/components/navigation-bar/overview)                                                                                        |
| حداقل فیزیکی هدف لمسی       | ۱×۱ cm (شست ۲٫۵cm)          | [NN/g](https://www.nngroup.com/articles/touch-target-size/)                                                                                                           |
| مانع اجتماعی–اقتصادی دسترسی | ۸۲٪ دانشجویان               | [Instructure / Hanover Research](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access) |
| مقاصد برگهٔ ناوبری آفاق     | ۲۱                          | `src/app/student/StudentNav.tsx` (داخلی)                                                                                                                              |
| تاریخ عرضهٔ Canvas Offline  | ژوئن ۲۰۲۴                   | [Instructure](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)                    |

### منابع فصل سوم (۲۹ منبع خارجی)

**استانداردها / مراجع معتبر (۵)**

1. [WCAG 2.2 — Understanding SC 2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
2. [WCAG 2.2 — Understanding SC 2.5.5 Target Size (Enhanced)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)
3. [WCAG 2.2 — Understanding SC 1.4.10 Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
4. [Material Design 3 — Navigation bar](https://m3.material.io/components/navigation-bar/overview)
5. [NN/g — Touch Targets on Touchscreens](https://www.nngroup.com/articles/touch-target-size/)

**فروشنده / محصول (۱۵)**  
6\. [Instructure — Canvas Student Offline (ژوئن ۲۰۲۴)](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)  
7\. [Workday — Student Experience Management](https://www.workday.com/en-us/products/student/student-experience.html)  
8\. [Ellucian — Central Workspace](https://www.ellucian.com/solutions/ellucian-experience)  
9\. [Griffith University — Mobile / Canvas apps](https://www.griffith.edu.au/mobile)  
10\. [MoodleDocs — Moodle app](https://docs.moodle.org/en/Moodle_app)  
11\. [MoodleDocs — Moodle app features](https://docs.moodle.org/en/Moodle_app_features)  
12\. [MoodleDocs — Moodle Mobile quiz](https://docs.moodle.org/en/Moodle_Mobile_quiz)  
13\. [MoodleDocs — Moodle Mobile quiz offline attempts](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)  
14\. [MoodleDocs — Moodle app offline features](https://docs.moodle.org/en/Moodle_app_offline_features)  
15\. [MoodleDocs — Mobile app notifications](https://docs.moodle.org/en/Mobile_app_notifications)  
16\. [MoodleDocs — Moodle app guide for admins](https://docs.moodle.org/en/Moodle_app_guide_for_admins)  
17\. [MoodleDocs — Creating Moodle-app-friendly courses](https://docs.moodle.org/en/Creating_Moodle-app-friendly_courses)  
18\. [MoodleDocs — Moodle app security](https://docs.moodle.org/en/Moodle_app_security)  
19\. [Google Classroom Help — Locked mode](https://support.google.com/edu/classroom/answer/9095575?hl=en)  
20\. [Google Help — Accessibility in locked mode](https://support.google.com/edu/classroom/answer/6084551?hl=en-gb)

**دانشگاهی / عملیاتی (۹)**  
21\. [Rutgers Canvas — Access Canvas on Mobile Device](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/)  
22\. [Fresno State — Canvas Student App](https://academics.fresnostate.edu/canvas/students/student-app.html)  
23\. [Southern Connecticut State University — Mobile Apps](https://inside.southernct.edu/apps)  
24\. [Rider University — Mobile App](https://www.rider.edu/about/offices-services/technology/mobile-app)  
25\. [Indiana University — IU Mobile](https://www.iu.edu/mobile-app/index.html)  
26\. [UAPB — Workday Student Information Hub](https://uapb.edu/administration/academic-affairs/center-for-teaching-learning/workday-student-info-hub/)  
27\. [Bentley University — Workday Student Resources for Students](https://www.bentley.edu/offices/workday-student/students)  
28\. [Tri-C — Brightspace Pulse Mobile App](https://www.tri-c.edu/online-learning/technology-resources/brightspace/pulse-mobile-app.html)  
29\. [University of Glasgow — Moodle app (اتصال قطعشده از اکتبر ۲۰۲۵)](https://www.gla.ac.uk/myglasgow/moodle/app/)

**یادداشت صحت منابع**: تمام پیوندها توسط WebFetch بررسی شدهاند. دیتاشیت PDF Workday توسط WebFetch قابل خواندن نبود ولی همان پیوند در صفحهٔ رسمی Workday موجود است و در متن از صفحهٔ اصلی استناد شد.

---


## نتیجهگیری

حسابرسی تجربهٔ موبایل آفاق نشان میدهد که پرسش مطرحشده در آغاز — آیا موبایل آفاق از معیارهای جهانی پیروی میکند — با پاسخی دوگانه روبهرو است: بله در سطح ساختار و پوسته، و نه در سطح اجرا و پوشش. آفاق از منظر معماری، سامانهای بالغ است که رفتار موبایل خود را در چهار فایل متمرکز کرده و با [Material Design 3](https://m3.material.io/components/navigation-bar/overview) و [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) همخوانی دارد؛ ولی همین زیرساخت در صفحات کاربرنهایی بهطور ناهمگون بهکار رفتهاست. این «پوستهٔ منطبق، محتوای نامنطبق»، یافتهٔ میانفصلی و هستهٔ تحلیل پژوهش است.

چهار یافتهٔ کلیدی برجستهاند. نخست، شکاف آفاق شکاف «وجود» نیست بلکه شکاف «تعمیم» است: الگوی موبایل در `/admin` پیشرفتهتر از `/proctor` و `/alumni` است، همانگونه که مقایسهٔ هدر دو ردیفهٔ مدیریت با هدر تکردیفهٔ مراقب نشان میدهد. دوم، حساسترین لحظهٔ کاربری — ثبت حضور استاد از طریق QR در سردر کلاس — بدترین خوانایی را دارد و با متنهای ۹ پیکسلی و دکمههایی حدود ۲۶×۱۳ پیکسل، مستقیم با [کف ۲۴ پیکسل WCAG](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) در تعارض است. سوم، در برابر الگوی جهانی مرکزسازی ([Ellucian](https://www.ellucian.com/solutions/ellucian-experience)، [Workday](https://www.workday.com/en-us/products/student/student-experience.html)، [IU Mobile](https://www.iu.edu/mobile-app/index.html))، پرتالهای ایزولهٔ آفاق با ۲۱ مقصد ناوبری، شفافیت نقش را به بهای گمشدگی کاربر مبادله کردهاند. چهارم، بر اساس [گزارش Instructure / Hanover Research](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)، ۸۲٪ از دانشجویان دسترسی به فناوری را مانع اجتماعی–اقتصادی دانستهاند؛ آفاق با PWA و بدون شاهد ذخیرهٔ آفلاین، در این بُعد با شکاف استراتژیک روبهرو است.

نقشهٔ اصلاح پیشنهادی نشان میدهد که بیش از نیمی از ارزش اصلاحی با تلاش XS تا M و ریسک کم تا متوسط قابل تحصیل است و نیازی به بازنویسی معماری چهارلایهٔ جداول نیست. اقداماتی چون رفع باگ `startsWith` در تعیین تب فعال، بزرگ کردن اهداف لمسی جداول و دکمهٔ QR، افزودن `aria-hidden` به ایموجیهای تزئینی و فعالسازی `MobileCardList` در نمای رونوشت و حضور–غیاب، همگی در ردیف P0 جای میگیرند. در مقابل، داشبورد وظایف، آدرسپذیر کردن مقصدها با URL پایدار و مرکز اعلان (P1) و همگامسازی آفلاین (P2) نیازمند سرمایهگذاری ساختاریاند.

برای آینده سه جهت پیشنهاد میشود: نخست، آزمون میدانی جریان مجدد در عرض ۳۲۰ پیکسل ([WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)) در هر پنج پرتال پیش از اعمال تغییر؛ دوم، سنجش کمی اثر اصلاحات بر نرخ تکمیل وظیفه با بهرهگیری از سنجهٔ RUM موجود؛ و سوم، تصمیمگیری مستند دربارهٔ اپلیکیشن بومی یا PWA نصبپذیر ([Rutgers Canvas](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/)). شایان ذکر است که یافتههای داخلی مبتنی بر کد مخزن و الگوهای مقایسهای مبتنی بر منابع خارجی، در مواردی چون قابلیت آفلاین ناشی از نبود شاهد در کارت پارامترهااند تا وجود قطعی شکاف — تمایزی که در سراسر این گزارش حفظ شدهاست. بدینسان، آفاق نیازی به بازسازی معماری خود ندارد، بلکه به انضباط در بهکارگیری همان استانداردهایی دارد که از پیش شالودهٔ طراحیاش را تشکیل دادهاند.

---

## منابع

**استانداردها و مراجع معتبر**

1. Navigation bar, n.d., Material Design 3 [پیوند](https://m3.material.io/components/navigation-bar/overview)
2. Optimize LCP, n.d., web.dev [پیوند](https://web.dev/articles/optimize-lcp)
3. Touch Targets on Touchscreens, 2019, Nielsen Norman Group [پیوند](https://www.nngroup.com/articles/touch-target-size/)
4. Understanding SC 1.4.4 Resize Text, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html)
5. Understanding SC 1.4.10 Reflow, n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
6. Understanding SC 2.5.8 Target Size (Minimum), n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
7. Understanding SC 2.5.5 Target Size (Enhanced), n.d., W3C [پیوند](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)

**مستندات مودل**

1. Moodle app, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_app)
2. Moodle app features, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_app_features)
3. Moodle Mobile quiz, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_Mobile_quiz)
4. Moodle Mobile quiz offline attempts, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_Mobile_quiz_offline_attempts)
5. Moodle app offline features, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_app_offline_features)
6. Mobile app notifications, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Mobile_app_notifications)
7. Moodle app guide for admins, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_app_guide_for_admins)
8. Creating Moodle-app-friendly courses, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Creating_Moodle-app-friendly_courses)
9. Moodle app security, n.d., MoodleDocs [پیوند](https://docs.moodle.org/en/Moodle_app_security)

**سازمانها و منابع عملیاتی مکمل (بخش ۳٫۱۰)**

1. Brightspace Pulse Mobile App, n.d., Cuyahoga Community College (Tri-C) [پیوند](https://www.tri-c.edu/online-learning/technology-resources/brightspace/pulse-mobile-app.html)
2. Locked mode in Google Classroom, n.d., Google [پیوند](https://support.google.com/edu/classroom/answer/9095575?hl=en)
3. Accessibility in locked mode, n.d., Google [پیوند](https://support.google.com/edu/classroom/answer/6084551?hl=en-gb)
4. Moodle app, n.d., University of Glasgow [پیوند](https://www.gla.ac.uk/myglasgow/moodle/app/)

**فروشندگان و محصولات**

1. Central Workspace (Ellucian Experience), n.d., Ellucian [پیوند](https://www.ellucian.com/solutions/ellucian-experience)
2. Instructure Launches Offline Feature for Canvas Student App, 2024, Instructure [پیوند](https://www.instructure.com/en-au/press-release/instructure-launches-offline-feature-canvas-student-app-furthering-equitable-access)
3. Student Experience Management, n.d., Workday [پیوند](https://www.workday.com/en-us/products/student/student-experience.html)

**دانشگاهها و منابع عملیاتی**

1. Mobile / Canvas apps, n.d., Griffith University [پیوند](https://www.griffith.edu.au/mobile)
2. Access Canvas on Mobile Device, n.d., Rutgers Canvas [پیوند](https://canvas.rutgers.edu/documentation/general/access-canvas-mobile-device/)
3. Canvas Student App, n.d., Fresno State [پیوند](https://academics.fresnostate.edu/canvas/students/student-app.html)
4. IU Mobile, n.d., Indiana University [پیوند](https://www.iu.edu/mobile-app/index.html)
5. Mobile App, n.d., Rider University [پیوند](https://www.rider.edu/about/offices-services/technology/mobile-app)
6. Mobile Apps, n.d., Southern Connecticut State University [پیوند](https://inside.southernct.edu/apps)
7. Workday Student Information Hub, n.d., UAPB [پیوند](https://uapb.edu/administration/academic-affairs/center-for-teaching-learning/workday-student-info-hub/)
8. Workday Student Resources for Students, n.d., Bentley University [پیوند](https://www.bentley.edu/offices/workday-student/students)

---

## یادداشت انتشار

- متن اصلی این تحقیق در حالت تحقیق سریع (Workflow B) انجام شد؛ بخش ۳٫۱۰ (مقایسهٔ عمیقتر با اپ مودل و جریان آزمون آنلاین) در مرحلهٔ بعدی با Workflow C تدوین و توسط نقش بازبینی پیشنویس (draft-reviewer) مورد داوری همتا قرار گرفت و با اصلاحات پیشنهادی (اصلاح پیوند SC 2.5.5، حذف واژههای ناخواسته، بازشماری ۳٫۱۱→۳٫۱۰ و افزودن ردیف P0-E3) نهایی شد.
- فهرست منابع شامل ۳۱ منبع خارجی یکتا است (۱۷ منبع فصول ۱–۳ + ۱۴ منبع بخش ۳٫۱۰: مستندات مودل، Brightspace Pulse، Google Classroom و دانشگاه Glasgow). هیچ پیوندی ساخته و جعل نشدهاست و تنها منابع معتبر تأییدشده فهرست شدهاند.
- شواهد داخلی مبتنی بر کد، بهجای پیوند HTTP، با مسیر پرونده استناد شدهاند.
- این سند ابزاری برای پشتیبانی تصمیمگیری است و جایگزین آزمون زندهٔ قابلیت استفاده یا ممیزی دسترسپذیری نیست.
