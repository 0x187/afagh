# بکند Go آفاق (backend-go)

بک‌ند سامانهٔ جامع آفاق با Go — از 2026-12-31 تنها بک‌ند سامانه است
(Next حذف شد؛ سند تصمیم: `docs/GO-ONLY-2026-12-31.md`).

## معماری

سرویس Go **لبهٔ مسیریابی** است (Caddy → Go):

- مسیرهای مالک‌شده (`AFAGH_OWNED_PREFIXES`؛ پیش‌فرض مجموعهٔ کامل Go-only):
  - `/api/*` → API این سرویس (Gin) + هدرهای امنیتی + CSRF
  - بقیهٔ پیشوندها → SPA (`frontend-react`) — پروکسی به `AFAGH_SPA_UPSTREAM` (dev) یا فایل‌های `AFAGH_SPA_DIST` (production)
- هر مسیر دیگر → fallback به SPA (صفحات عمومی در ریشه)

## migrator و مایگریشن‌ها

`cmd/migrator` جایگزین ایمیج migrator قبلی است: پشتیبان fail-closed →
مایگریشن‌های نسخه‌دار (`migrations/`، تعبیه‌شده در باینری، همان دفتر
drizzle قبلی) → پچ‌های اسکیما → seed پایه → کدهای سهام → hardening/RLS →
راستی‌آزمایی پشتیبان. زیرفرمان‌ها: `migrate [--baseline]`، `backup`،
`verify-backup`، `create-admin`، `seed-base`، `seed-permissions`،
`hardening`، `check-env`، `gen-secret`.

## اجرای محلی

```bash
# کل پشته (پیشنهادی):
docker compose up -d --build        # از ریشهٔ ریپو → http://127.0.0.1:8090/app/

# فقط بک‌ند روی هاست:
go build -o backend-go-dev ./cmd/afagh
DATABASE_URL='postgres://afagh:afagh@127.0.0.1:5432/afagh_db' \
PORT=8091 AFAGH_SPA_DIST=../frontend-react/dist ./backend-go-dev

go test ./...
```

## ساختار

```
cmd/afagh/          نقطهٔ شروع سرویس
cmd/migrator/       migrator و ابزارهای اپراتور
migrations/         SQLهای نسخه‌دار + journal + پچ‌ها + hardening + کاتالوگ مجوزها
internal/config/    ENVها (fail-closed در production)
internal/edge/      لبهٔ مسیریابی + سرو SPA
internal/migrator/  منطق migrator/seed/hardening/backup/create-admin
internal/db/        دو استخر pgx (مالک + RLS) با withUserRls
internal/session/   سشن (sha256، dual-read کوکی)
internal/httpapi/   هندلرهای /api/v2
internal/middleware/ هدرهای امنیتی، CSRF، لاگ دسترسی/ریکاوری
```
