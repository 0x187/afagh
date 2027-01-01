# دادهٔ نمایشی صفحه‌به‌صفحهٔ حالت دمو

مرجع رفتار: آپ‌استریم `FINAL@0345388a` —
`afagh-next/src/lib/demo-student-data.ts`، `demo-professor-data.ts` و شاخهٔ
دموی صفحاتی که آن‌ها را مصرف می‌کنند. پیاده‌سازی Go/React فقط ثابت‌های
ساختگی همان فایل‌ها را برمی‌گرداند؛ **هیچ خواندنی از پایگاه داده، ساعت یا
شناسهٔ درخواست انجام نمی‌شود** تا دادهٔ واقعی هرگز نشت نکند.

## گیت (fail-closed)

- فقط با opt-in صریح `AFAGH_DEMO_MODE=1|true` (یا `DEMO_MODE`)؛
- در production (`NODE_ENV=production`) همیشه خاموش؛
- قفل build-time (`AFAGH_DEMO_LOCK=1` / `NEXT_PUBLIC_AFAGH_DEMO_LOCK=1`) برنده است؛
- بیرون از دمو همهٔ مسیرهای زیر 404 نامتمایز از «چنین قابلیتی نیست» می‌دهند؛
- پروویژن حساب‌های دمو و رمز صریح `AFAGH_DEMO_PASSWORD` در
  `backend-go/internal/authn/ops_parity.go` (بدون تغییر در این خوشه)؛
- کد ملی و شماره حساب، با اینکه ثابت‌های آپ‌استریم ساختگی‌اند، ماسک‌شده
  برگردانده می‌شوند (کمترین افشا).

## مسیرها

| مسیر | توضیح |
|---|---|
| `GET /api/v2/ops/demo` | خلاصهٔ دمو + فهرست `pages` |
| `GET /api/v2/ops/demo/pages/:role/:page[?term=...]` | دادهٔ نمایشی همان صفحه |

صفحه‌ها (۱۴): `student/dashboard`، `student/chart`، `student/exam-card`،
`student/finance`، `student/finance-transcript`، `student/transcript`،
`student/virtual-classes`، `professor/dashboard`، `professor/schedule`،
`professor/attendance`، `professor/grades`، `professor/availability`،
`professor/contract`، `professor/virtual-classes`.

هر پاسخ: `data` با شکل آپ‌استریم + لایهٔ نمایش عمومی `summary`/`tables`
که پنل دمو در `frontend-react/src/components/ops_parity.tsx` بر اساس مسیر
جاری (`frontend-react/src/lib/demo_pages.ts`) رندر می‌کند.

## فیلتر نیمسال (مثل آپ‌استریم)

دادهٔ نمایشی فقط برای نیمسال ثابت دمو آماده است. با `?term=` بیگانه:

- صفحات دانشجو (به‌جز کارنامه): فقط پیام صادقانهٔ `termFilterNotice`،
  بدون ساختن داده برای آن نیمسال؛
- صفحات استاد: پیام + دادهٔ نیمسال ثابت دمو (همان رفتار آپ‌استریم)؛
- کارنامهٔ دانشجو: در آپ‌استریم فقط سربرگ از ثابت‌های دمو می‌آید و
  ردیف نمره‌ها از رکورد خود دانشجوی دموست؛ اینجا ردیفی ساخته نمی‌شود
  تا دادهٔ واقعی خوانده/نشت نشود.

## فایل‌ها

- `backend-go/internal/httpapi/demo_pages.go` — رجیستری، گیت مسیر، صفحات دانشجو
- `backend-go/internal/httpapi/demo_pages_professor.go` — صفحات استاد
- `backend-go/internal/httpapi/demo_pages_test.go` — گیت، همهٔ صفحه‌ها، مقادیر آپ‌استریم، فیلتر ترم، عدم نشت شناسهٔ کامل
- `frontend-react/src/lib/demo_pages.ts` (+ تست) — نگاشت مسیر React به صفحهٔ دمو
- `frontend-react/src/components/ops_parity.tsx` — بنر + پنل صفحه‌به‌صفحه

## باقی‌ماندهٔ آگاهانه

صفحات اصلی React هنوز برای کاربر دمو از API واقعی خودشان (با اسکوپ همان
حساب ساختگی پروویژن‌شده) می‌خوانند و پنل دمو دادهٔ نمایشی آپ‌استریم را
کنارشان نشان می‌دهد؛ جایگزینی کامل بدنهٔ هر صفحه با دادهٔ دمو (مثل
آپ‌استریم که شاخهٔ دمو را به‌جای صفحه رندر می‌کند) نیازمند ویرایش فایل‌های
صفحه‌هاست و در این خوشه به‌علت تداخل با خوشه‌های موازی انجام نشده است.
