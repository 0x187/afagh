# موجودیگیری `force-dynamic` — afagh-next

**تاریخ**: ۱۴۰۵/۰۹/۰۹ · **مبنای**: اسکن تمام فایلهای `src/app/**/*.{ts,tsx}` حاوی عبارت `force-dynamic`.

> عدد دقیق اسکنشده **۲۳۷ فایل** است (در report قبلی ۲۲۷ ذکر شده بود؛ تفاوت احتمالاً
> بهدلیل شمارش فقط `page.tsx` در آن برآورد است). از این تعداد ۶۶ فایل مربوط به
> `src/app/api/**`اند که ذاتاً dynamicاند و نباید لمس شوند.

## دستهبندی چهارگانه

| گروه | معنی | تعداد تقریبی | سیاست |
|---|---|---:|---|
| الف — عمومی / کاتالوگ | بدون احراز هویت، بدون tenant، دادهٔ کم‌تغییر | ۱ صفحهٔ تأییدشده | `unstable_cache` با TTL 60s (صفحه dynamic میماند) |
| ب — خواندنی با تحمل ۳۰–۶۰s | نیاز به احراز هویت و/یا universityId | دهها صفحه | فقط با `unstable_cache` + کلید شامل `universityId` و نقش |
| ج — مالی / نوشتن / زنده | مانده، شهریه، نمره، ثبتنام، پرداخت | دهها صفحه | **همیشه dynamic** — کش ممنوع |
| د — Route Handlers و tenant-scoped | `api/**`، `group-manager/**`، `professor/**`، `student/**` | ۶۶+ | دستنخورده |

## کاندیداهای تأییدشدهٔ گروه الف

| فایل | دلیل امن بودن |
|---|---|
| `src/app/open-courses/page.tsx` | کاتالوگ عمومی دورههای آزاد، فقط SELECT از `short_term_courses` با `status='OPEN'`، بدون کوکی/نقش/دانشگاه |
| `src/app/verify/page.tsx` | dynamic باقی ماند: `getSetting()` از قبل کش ۱۵s دارد و صفحه `searchParams` میخواند |

## صفحاتی که عمداً dynamic میمانند (نمونه)

- `src/app/page.tsx` — ریدایرکت بر اساس نشست و نقش ⇒ کشکدن آن یعنی ریدایرکت اشتباه.
- `src/app/login/page.tsx` — محتوای showcase وابسته به دانشگاه فعال tenant switcher را میخواند.
- `src/app/admin/regulation-check/page.tsx` — `requireRole` سمت سرور؛ کشکدن RSC یعنی دور زدن گارد.
- `src/app/student/finance/page.tsx`, `src/app/admin/finance/**`, `src/app/admin/payroll/**` — مانده و تسویهٔ زنده.
- `src/app/verify/[code]/**`, `src/app/verify-*/[token]/**` — صحت سند و ابطال باید لحظهای باشد.
- تمام `src/app/api/**` — اکشنها و Route Handlerها.

## نحوهٔ اندازهگیری قبل/بعد

همان سناریو را با همان `LOAD_PATHS` و تعداد اتصال اجرا کنید:

```bash
LOAD_URL=http://127.0.0.1:3000 \
LOAD_PATHS=/open-courses,/verify \
LOAD_DURATION_SEC=20 LOAD_CONNECTIONS=10 LOAD_WARMUP=5 \
LOAD_OUT=/tmp/force-dynamic-after.json npm run load:http
```

نکتهٔ تجربی: تبدیل سادهٔ `force-dynamic` به `revalidate = 60` شکست خورد —
Next صفحه را هنگام buildپررندر کرد و چون بیلد به دیتابیس دسترسی نداشت، با
`ECONNREFUSED 127.0.0.1:5432` متوقف شد. بنابراین در این پروژه کش باید **خودِ
کوئری** (`unstable_cache`) را هدف بگیرد، نه کل RSC را — مگر صفحهای که کاملاً
static است.

معیار پذیرش: کاهش معنادار p95/p99 و تعداد کوئری هر درخواست، بدون شکست تستهای
`scope-switch`، `ui-ux-guards` و گاردهای IDOR.

> ⚠ قانون کلی: **هیچ صفحهای که `requireRole`/`getSessionUser` یا `getCurrentUniversity`
> را صدا میزند نباید صرفاً با `revalidate` کش شود** — چون آن گاردها در RSC کششده
> اجرا نمیشوند و این یعنی نشت دسترسی. چنین صفحاتی فقط با `unstable_cache` و کلید
> صریحِ شامل `universityId` + نقش قابل کشاند.
