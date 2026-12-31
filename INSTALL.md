# نصب و استقرار آفاق (Go-only)

از 2026-12-31 سامانه فقط Go + React است؛ Next از ریپو حذف شد و migrator هم Go است
(سند تصمیم: [`docs/GO-ONLY-2026-12-31.md`](docs/GO-ONLY-2026-12-31.md)).

## پشته

| سرویس | توضیح | پورت هاست (پیش‌فرض) |
|---|---|---|
| `backend-go` | لبهٔ مسیریابی + API (تنها ورودی عمومی) | `127.0.0.1:8090` |
| `frontend-react` | SPA استاتیک (nginx) — فقط از راه backend-go | `127.0.0.1:8082` (smoke) |
| `migrator` | یک‌بار اجرا: پشتیبان → مایگریشن → پچ → seed → سهام → hardening/RLS → verify | — |
| `postgres` | PostgreSQL 16 | `127.0.0.1:5432` |
| `redis` | Redis 7 با AUTH | `127.0.0.1:6379` |
| `minio` | Object Storage | `127.0.0.1:9000/9001` |
| `scheduler` | پویش‌های زمان‌بندی‌شده روی cronهای Go | — |

## سرور تازهٔ Debian (پیشنهادی)

```bash
sudo ./deploy-debian.sh
```

داکر را نصب می‌کند، `.env` را با رمزهای تصادفی می‌سازد (chmod 600)، پشته را بالا
می‌آورد، پشتیبان پیش از مهاجرت را راستی‌آزمایی می‌کند و مدیر اولیه را با رمز
تصادفی می‌سازد (فایل `bootstrap-credential.txt` با chmod 600؛ بعد از اولین ورود پاکش کنید).

## نصب دستی با Docker Compose

```bash
make env        # ساخت .env از .env.prod.example — همهٔ CHANGE_MEها را عوض کنید
make check-env  # گیت سیاست سکرت پروداکشن
make up         # بیلد + اجرا → http://127.0.0.1:8090/app/
make admin      # ساخت/چرخش مدیر اولیه
make health     # بررسی سلامت
```

HTTPS با دامنه: `DOMAIN` را در `.env` بگذارید و `make up-https` بزنید
(Caddy با گواهی خودکار Let's Encrypt؛ ترافیک به `backend-go:8090` می‌رود).

انتشار عمومی مستقیم (بدون پروکسی): `BACKEND_GO_BIND=0.0.0.0` در `.env` —
فقط وقتی خودتان TLS/فایروال را مدیریت می‌کنید.

## میان‌بُرهای پرکاربرد

| دستور | کار |
|---|---|
| `make ps` / `make logs` | وضعیت / لاگ زندهٔ backend-go |
| `make restart` | ری‌استارت backend-go |
| `make migrate` | اجرای دوبارهٔ migrator (ارتقا؛ مایگریشن اعمال‌شده دوباره اجرا نمی‌شود) |
| `make backup` | پشتیبان فشرده + sha256 + کپی به میزبان |
| `make verify-backup` / `make drill` | راستی‌آزمایی پشتیبان / آزمون بازگردانی واقعی |
| `make admin` | ساخت/چرخش مدیر اولیه |
| `make update` | git pull + بیلد + اجرا |
| `make down` | توقف (داده حفظ می‌شود) |
| `make help` | همهٔ میان‌بُرها |

## مایگریشن‌ها

فایل‌های SQL در `backend-go/migrations/` هستند و داخل باینری migrator تعبیه
می‌شوند؛ ترتیب و نام‌ها همان دفتر drizzle قبلی است و دیتابیس موجود بدون اجرای
مجدد ارتقا می‌یابد. تغییر اسکیمای تازه = فایل شماره‌دار بعدی + ورودی journal
(جزئیات در سند Go-only).

## توسعهٔ محلی

```bash
# زیرساخت + کل پشته:
docker compose up -d --build
# یا فقط بک‌ند روی هاست (دیتابیس از compose):
cd backend-go && go test ./...
cd frontend-react && npm ci && npm test -- --run
```
