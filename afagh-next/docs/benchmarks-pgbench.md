# بنچمارک SQL سطح پروتکل با pgbench

این سند ابزار بنچمارک سطح پروتکل `pgbench` را برای پروژهٔ `afagh-next` توضیح میدهد.
این ابزار مکملِ بنچمارک لایهٔ ORM/CI است و مستقل از هارنس فازهاست
(`scripts/load-test-run.mts`) اجرا میشود. تمام خروجیها فارسیاند.

## ⛔ هشدار اکید: هرگز `pgbench -i` روی `afagh_db`

> **`pgbench -i` جداول استاندارد `pgbench_accounts`، `pgbench_branches`،
> `pgbench_history` و `pgbench_tellers` را حذف (DROP) و دوباره میسازد.**
> مستند رسمی PostgreSQL توصیه میکند برای همین از دیتابیس دیگری استفاده شود.
> بنابراین:
>
> - اجرای `pgbench -i` فقط با فلش صریح `--init` و فقط روی دیتابیس جداگانهٔ
>   bench (`afagh_bench`) مجاز است.
> - **هرگز** آن را روی دیتابیس production `afagh_db` (یا میزبان
>   `100.70.187.120`) اجرا نکنید.
> - wrapper قبل از هر اقدامی محافظ fail-closed را اجرا میکند و در صورت شناسایی
>   production بدون `ALLOW_PROD_BENCH=1`، با کد ۲ متوقف میشود.

منبع: <https://www.postgresql.org/docs/current/pgbench.html>

## الزامات

- ابزارهای کلاینت PostgreSQL نصب باشند: `pgbench` و `psql`
  (در ویندوز معمولاً در `C:\Program Files\PostgreSQL\16\bin`).
- دیتابیس جداگانهٔ `afagh_bench` با دادهٔ seed تست (`scripts/load-test-seed.mjs`
  و ترم `LOAD-1405`) آماده باشد.
- `DATABASE_URL` باید به همان دیتابیس bench اشاره کند.

## نحوهٔ اجرا

```bash
# ۱) یکبار: ساخت جداول pgbench (فقط روی afagh_bench)
DATABASE_URL=postgres://user:pass@127.0.0.1:5432/afagh_bench \
  node scripts/pgbench-run.mjs --init

# ۲) اجرای معمولی — گلوگاه تسویهٔ تک استاد
DATABASE_URL=postgres://user:pass@127.0.0.1:5432/afagh_bench TERM_ID=1405 \
  node scripts/pgbench-run.mjs --file=gate.sql --clients=20 --duration=60

# ۳) اجرای حجمی بارگذاری کل ترم
DATABASE_URL=postgres://user:pass@127.0.0.1:5432/afagh_bench \
  node scripts/pgbench-run.mjs --file=term_load.sql --clients=10 --duration=120

# ۴) خروجی JSON اختیاری
BENCH_SQL_OUT=docs/out/pgbench-gate.json DATABASE_URL=… \
  node scripts/pgbench-run.mjs --file=gate.sql
```

## گزینهها و متغیرها

| گزینه / env | پیشفرض | توضیح |
| --- | --- | --- |
| `--init` | خاموش | فقط `pgbench -i` اجرا میشود؛ بدون آن `-i` هرگز اجرا نمیشود |
| `--file` / `PGBENCH_SCRIPT` | `gate.sql` | `gate.sql` یا `term_load.sql` |
| `--clients` / `PGBENCH_CLIENTS` | ۲۰ | تعداد کلاینتهای همزمان (`-c`) |
| `--jobs` / `PGBENCH_JOBS` | ۴ | تعداد رشتهها (`-j`) |
| `--duration` / `PGBENCH_DURATION` | ۶۰ | مدت تست به ثانیه (`-T`) |
| `--scale` / `PGBENCH_SCALE` | ۱ | scale factor (`-s`) |
| `--mode` | `simple` | پروتکل: `simple` / `extended` / `prepared` (`-M`) |
| `--term-id` / `TERM_ID` | 1405 | مقدار `:term_id` در اسکریپت (`-D`) |
| `--staff-id` / `STAFF_ID` | تصادفی | مقدار `:staff_id` (`-D`)؛ پیشفرض تصادفی ۱..۱۵۰۰ |
| `BENCH_DB` | `afagh_bench` | نام دیتابیس هدف؛ حتماً باید با `DATABASE_URL` مطابقت داشته باشد |
| `ALLOW_PROD_BENCH=1` | unset | عبور آگاهانه از محافظ production |
| `BENCH_SQL_OUT` | unset | مسیر فایل JSON خلاصه |
| `PGBENCH_BIN` / `PSQL_BIN` | PATH | مسیر صریح ابزار در صورت نبودن در PATH |

## اسکریپتها

- **`gate.sql`** — شکل سبکِ `loadStaffGates` (`src/lib/payroll-engine.ts:842-877`):
  دو کوئری گلوگاه تسویه (نمرات قطعینشده و اسناد امضانشده) برای تک استاد.
  متغیرها: `:term_id` و `:staff_id`. اگر `staff_pinned=0` باشد، `staff_id`
  تصادفی انتخاب میشود؛ wrapper هنگامی که `STAFF_ID` داده شود،
  `staff_pinned=1` را هم ارسال میکند تا مقدار کاربر حفظ شود.
- **`term_load.sql`** — بازنویسی چهار کوئری سنگین `loadTermPayrollData`
  (`src/lib/payroll-engine.ts:437-557`): پیوست offerings/courses، آمار جلسات
  با `GROUP BY`، گلوگاه نمرات و گلوگاه اسناد. متغیر: `:term_id`.

## تفسیر خروجی

خلاصهٔ فارسی شامل این سنجههاست:

| سنجه | معنی |
| --- | --- |
| TPS | تراکنش موفق بر ثانیه — هرچه بالاتر، بهتر |
| latency average | میانگین تأخیر هر تراکنش به میلیثانیه — هرچه پایینتر، بهتر |
| تعداد تراکنشها | کل تراکنشهای پردازششده در بازهٔ `-T` |
| تراکنشهای ناموفق | باید صفر باشد؛ عدد ناصفر نشانهٔ خطای کوئری یا قفل است |

فایل JSON علاوه بر این سنجه ها یک آرایه `rows` هم دارد (`label: "sql:<script>"`) تا
`compare-baseline` بتواند این لایه را با میکرو/دیتابیس/HTTP در یک جدول مقایسه کند.
چون pgbench فقط میانگین تأخیر می دهد، `p50/p95/p99` تقریبی و برابر میانگین اند
(`percentilesApproximate: true`).

## لزوم baseline

اعداد مطلق TPS/latency بدون نقطهٔ مقایسه معنایی ندارند (به سختافزار،
پیکربندی PostgreSQL و حجم داده بستگی دارند). برای قضاوت دربارهٔ یک تغییر:

1. یک اجرا را بهعنوان **baseline** روی `afagh_bench` ذخیره کنید
   (`BENCH_SQL_OUT=…`) و آنرا تحت کنترل نسخه نگه دارید.
2. همان اسکریپت را با همان `--clients` / `--duration` / `--mode` / `TERM_ID`
   دوباره اجرا و خروجیها را مقایسه کنید.
3. تنها اختلاف معنادار (فراتر از نویز اجرا) را بهعنوان بهبود/پسرفت ثبت کنید.

## کد خروجی

| کد | معنی |
| --- | --- |
| ۰ | اجرای موفق |
| ۱ | خطای اجرای pgbench |
| ۲ | خطای پیکربندی یا محافظ (DATABASE_URL نبودن، شناسایی production، نبودن ابزار، عدم تطابق BENCH_DB، نام اسکریپت نامعتبر)
