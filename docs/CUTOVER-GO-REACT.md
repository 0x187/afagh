# Cutover Go/React — راهنمای استقرار و سوییچ فقط-Go

وضعیت: زیرساخت آماده است؛ **پیش‌فرض تولید هنوز strangler است** (Next زنده،
Go فقط `/api/v2` و `/app`). سوییچ فقط-Go تا اثبات پارتی و UAT انجام نمی‌شود.

## سرویس‌های compose

| سرویس | نقش | انتشار |
|---|---|---|
| `app` | Next.js (مرجع، دست‌نخورده) | `127.0.0.1:${APP_PORT:-8080}` |
| `backend-go` | لبهٔ strangler + API `/api/v2/*` | `${BACKEND_GO_BIND:-127.0.0.1}:${BACKEND_GO_PORT:-8090}` |
| `frontend-react` | SPA استاتیک (nginx غیرروت، dist در `/` و `/app/`) | فقط `127.0.0.1:${FRONTEND_REACT_PORT:-8082}` (smoke) |
| `scheduler` | پویش‌ها → `POST http://backend-go:8090/api/v2/cron/<job>` | — |
| `postgres`/`redis`/`minio`/`migrator` | مثل قبل | مثل قبل |

`backend-go` همان `x-common-env` را می‌گیرد (DATABASE_URL_APP، REDIS_URL،
S3_*، PAYMENT_*، TICKET_TOKEN_SECRET و …) به‌علاوهٔ متغیرهای لبه و
`AFAGH_GOV_SSO_*`. نکته: `S3_ENDPOINT=minio` + `S3_PORT=9000` در Go به
`minio:9000` وصل می‌شود (قرارداد Next).

## قدم ۱ — ترافیک از لبهٔ Go (strangler)

```env
AFAGH_EDGE_UPSTREAM=backend-go:8090
```

با لایهٔ HTTPS بالا بیاورید؛ Caddy به‌جای `app:8080` به لبهٔ Go می‌رود.
Go مسیرهای مالک‌شده (`AFAGH_OWNED_PREFIXES`، پیش‌فرض `/api/v2,/app`) را
خودش جواب می‌دهد و بقیه را به `AFAGH_NEXT_UPSTREAM=http://app:8080` پروکسی
می‌کند. بازگشت: حذف `AFAGH_EDGE_UPSTREAM` و ری‌استارت Caddy.

## کرون‌ها

همهٔ پویش‌های زمان‌بندی‌شده در Go هستند و `deploy/scheduler.sh` به
`/api/v2/cron/*` می‌زند (هدر `x-cron-secret`، کلید اختصاصی هر جاب از
`/secrets/cron.env` که seed-base می‌سازد — همان نام‌های Next:
`FINANCE_CRON_SECRET`، `WORKFLOW_EVENTS_CRON_SECRET`،
`GRADUATION_SCAN_CRON_SECRET`، `BI_CRON_SECRET`، `GREETINGS_CRON_SECRET`،
`SCHED_WARN_CRON_SECRET`، `MSG_LINK_CRON_SECRET`،
`EXAM_WEBCAM_CRON_SECRET`). نام‌های قدیمی Go (`CHEQUE_CRON_SECRET`،
`WORKFLOW_CRON_SECRET`) به‌عنوان alias پذیرفته می‌شوند.
`bypass-deadlines` مثل Next زمان‌بندی نشده و فقط دستی قابل اجراست.

## قدم ۲ — فقط-Go (پس از پارتی + UAT + DR)

```env
AFAGH_NEXT_UPSTREAM=
AFAGH_OWNED_PREFIXES=/api/v2,/app,/api/payment,/api/auth/gov-sso,/uploads,/manifest.webmanifest,/sw.js,/offline.html,/icons,/fonts
AFAGH_EDGE_UPSTREAM=backend-go:8090
```

- خالیِ صریحِ `AFAGH_NEXT_UPSTREAM` یعنی پروکسی Next قطع؛ مسیرهای
  غیرمالک (صفحات عمومی ریشه مثل `/login`) به SPA fallback می‌شوند.
  در compose این متغیر بدون `:` نوشته شده تا خالیِ صریح با پیش‌فرض
  جایگزین نشود.
- سپس `docker compose stop app`. مالک اسکیما همچنان مهاجرت‌های
  Drizzle (`afagh-next/drizzle/*.sql`) و سرویس `migrator` است؛ حذف Next
  به‌معنای حذف migrator نیست تا وقتی جایگزین مهاجرت در Go ساخته شود.
- بازگشت: برگرداندن سه متغیر بالا + `docker compose up -d app`.

## پیکربندی‌های اختیاری (fail-closed)

- **ورود دولتی**: هر شش `AFAGH_GOV_SSO_AUTH_URL/TOKEN_URL/CLIENT_ID/
  CLIENT_SECRET/REDIRECT_URI/SCOPE`؛ ناقص = دکمه پنهان و endpointها inert.
  `REDIRECT_URI` باید دقیقاً نشانی ثبت‌شده نزد ارائه‌دهنده باشد
  (`https://<دامنه>/api/auth/gov-sso/callback`).
- **درگاه پرداخت**: ردیف فعال `payment_gateways` یا تنظیمات
  `PAYMENT_PROVIDER/TERMINAL_ID/MERCHANT_ID/MERCHANT_KEY/CALLBACK_URL/
  SANDBOX`؛ بدون آن‌ها پرداخت با پیام «پیکربندی نشده» رد می‌شود.
- **نگاشت کد پرسنلی/ملی**: پس از import در جدول `staff_national_codes`
  و راستی‌آزمایی، `AFAGH_STAFF_NC_LEGACY_FALLBACK=0`؛ قدم نهایی حذف
  `backend-go/internal/authn/staffncmap_gen.go` از ریپو است (دادهٔ شخصی).

## سما و PWA

- **همگام‌سازی سما** در Go پیاده شده (`/admin/sama-sync`): آپلود TSV
  انتخاب واحد (+ دانشجویان اختیاری)، پیش‌نمایش گزارش و اجرا؛ برنامه
  همیشه سمت سرور از فایل‌ها بازسازی می‌شود و فقط درج ثبت‌نام/پرکردن
  نمرهٔ خالی انجام می‌شود (بدون حذف خودکار).
- **PWA/آفلاین**: manifest و service worker زیر `/app/` ثبت می‌شوند
  (در حالت strangler مسیر ریشه متعلق به Next می‌ماند)؛ اسنپ‌شات آفلاین
  دانشجو از `GET /api/v2/student/offline-snapshot` با همان قرارداد
  `afagh:offline-snapshot:v1` همگام و در صفحهٔ ورود پاک می‌شود.

## اثبات لازم پیش از سوییچ (انجام‌نشده)

E2E مرورگری روی استقرار واقعی، DR drill روی سرور واقعی و UAT دانشگاه
طبق `docs/RELEASE-READINESS.md` — این سند هیچ‌کدام را ادعا نمی‌کند.
