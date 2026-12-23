# 📦 پکیج نصب کامل — سامانه جامع دانشگاه آفاق

یک پکیج، دو نسل سیستم:

| | مسیر | پشته | پورت |
|---|---|---|---|
| **کالبد مدرن** | `afagh-next/` | Next.js 14 + PostgreSQL + Drizzle + Redis + MinIO | ۸۰۸۰ |

## ⚙️ پیکربندی — هیچ مقداری در کد ثابت نیست

نشانی سرویس‌ها، کلیدها و توکن‌ها (BigBlueButton، Moodle، پیامک، درگاه پرداخت، ایرانداک، سجاد و…)
هیچ‌کدام در کد هارد‌کد نشده‌اند. هر مقدار با این ترتیب خوانده می‌شود:

```
۱) پنل مدیر ← ⚙️ پیکربندی سامانه        (جدول system_settings — بدون ری‌استارت اعمال می‌شود)
۲) متغیر محیطی (ENV / فایل .env)        (پیش‌فرض استقرار)
۳) مقدار پیش‌فرض تعریف‌شده در کد        (معمولاً خالی = سرویس غیرفعال)
```

- صفحهٔ **`/admin/settings`** همهٔ کلیدها را گروه‌بندی‌شده نشان می‌دهد و کنار هر مقدار برچسب
  منبعش را می‌زند: «تنظیم‌شده در پنل» / «از ENV» / «پیش‌فرض». دکمهٔ «بازنشانی» مقدار پنل را
  حذف می‌کند تا دوباره ENV ملاک شود.
- مقادیر محرمانه (کلید BBB، توکن ربات‌ها، کلید پذیرنده) **هرگز به مرورگر ارسال نمی‌شوند**؛
  به‌صورت `••••••••` نمایش داده می‌شوند و اگر دست‌نخورده بمانند بازنویسی نمی‌شوند.
- تب‌های «کلاس مجازی»، «پیامک و ربات‌ها» و «درگاه پرداخت» در صفحهٔ قالب‌ها هم روی همین
  ذخیره‌سازی می‌نویسند.
- گروه **زیرساخت** (`DATABASE_URL`، `REDIS_URL`، `S3_*`، `PORT`) فقط از ENV خوانده می‌شود،
  چون پیش از اتصال به دیتابیس لازم است؛ در پنل فقط نمایش داده می‌شود.

نمونهٔ کامل کلیدها با نام متغیر محیطی معادل: [`afagh-next/.env.example`](afagh-next/.env.example)

---

## 🚀 استقرار پروداکشن روی Debian 13 — همه‌چیز داخل Docker

### راه ساده‌تر: فقط docker compose

اگر داکر روی سرور نصب است، همین دو دستور کافی است — هیچ تنظیم اجباری دیگری لازم نیست:

```bash
git clone -b arena/01a05c13-afagh https://github.com/jafarfarzi-stack/afagh.git
cd afagh
docker compose up -d --build          # یا:  make up
```

سامانه به‌طور پیش‌فرض فقط روی **loopback** بالا می‌آید: `APP_BIND=127.0.0.1` و `APP_PORT=8080`
(یعنی `http://127.0.0.1:8080` روی خود سرور — و مستقیم از اینترنت باز نیست). فایل `docker-compose.yml`
در ریشهٔ پروژه کل استک را می‌سازد و همهٔ مقادیر پیش‌فرض دارند؛ برای انتشار عمومی صریح
`APP_BIND=0.0.0.0` بگذارید و برای HTTPS با دامنه `make up-https` را بزنید؛ برای سفارشی‌سازی یک `.env` بسازید
(`cp .env.prod.example .env`) و فقط همان چند مقدار لازم را عوض کنید.

**میان‌بُرهای آماده (`make help`):**

| دستور | کار |
|---|---|
| `make up` | ساخت `.env` (اگر نبود) + بیلد + اجرای کل استک |
| `make up-https` | اجرا پشت **Caddy** با گواهی HTTPS خودکار (نیازمند `DOMAIN` در `.env`) |
| `make ps` / `make health` | وضعیت سرویس‌ها و تست HTTP |
| `make logs` | لاگ زندهٔ سرویس وب |
| `make backup` | پشتیبان فشرده (`pg_dump -Fc`) + امضای sha256 در **volume ماندگار** `afagh_backups` |
| `make verify-backup` | راستی‌آزمایی آخرین پشتیبان (امضا + `pg_restore --list`) |
| `make drill` | DR drill: بازگردانی پشتیبان در دیتابیس موقت + مقایسهٔ شمار ردیف‌ها و فعال بودن RLS |
| `make copy-backups-to-host DEST=/mnt/nas/afagh` | کپی پشتیبان‌ها از volume به دیسک میزبان/NAS |
| `make restore FILE=…` / `make restore-dump FILE=…` | بازگردانی پشتیبان (SQL ساده / dump فشرده) |
| `make admin` | ساخت یا چرخش حساب مدیر اولیه (رمز تصادفی، تغییر اجباری در اولین ورود) |
| `make check-env` | بررسی سه سکرت با سیاست پروداکشن (`afagh-next/scripts/lib/secret-policy.mjs`) |
| `make migrate` | اجرای دوبارهٔ مهاجرت نسخه‌دار (پشتیبان → `drizzle/*.sql` → verify) |
| `make update` | `git pull` + بیلد + ری‌استارت |
| `make fresh` | ⚠️ حذف کامل داده و نصب از صفر |
| `make psql` / `make shell` | کنسول دیتابیس / ورود به کانتینر اپ |

**HTTPS با دامنه:** در `.env` بگذارید

```env
DOMAIN=edu.example.ac.ir
AFAGH_PUBLIC_BASE_URL=https://edu.example.ac.ir
APP_BIND=127.0.0.1
APP_PORT=8080
```

مقدار پیش‌فرض `APP_BIND` همان `127.0.0.1` است، پس اپ فقط روی **loopback** منتشر می‌شود و
مستقیم از اینترنت باز نیست؛ تنها Caddy روی ۸۰/۴۴۳ آن را سرو می‌کند. `APP_PORT` یک عدد است
(پیش‌فرض ۸۰۸۰) — دیگر مقدار ترکیبی `127.0.0.1:8080` را در `APP_PORT` نگذارید. و `make up-https`
بزنید؛ Caddy گواهی Let's Encrypt را خودش می‌گیرد و تمدید می‌کند. اگر خودتان پروکسی/TLS را
جای دیگری مدیریت می‌کنید و می‌خواهید اپ عمومی باشد، `APP_BIND=0.0.0.0` بگذارید.

### راه کامل‌تر: اسکریپت خودکار (نصب داکر + رمزهای تصادفی)

روی سرور تازه‌نصب که هنوز داکر ندارد:

```bash
sudo ./deploy-debian.sh
```

اسکریپت این کارها را می‌کند:

1. تشخیص نسخهٔ Debian و نصب **Docker Engine + Compose plugin** از مخزن رسمی داکر (اگر نصب نباشد)
2. ساخت فایل `.env` با **رمزهای تصادفی** برای PostgreSQL، MinIO و Redis (`chmod 600`)
3. بیلد ایمیج Next.js (خروجی `standalone`، کاربر غیر-root داخل کانتینر)
4. بالا آوردن `postgres` + `redis` + `minio` + `app` با `docker compose`
5. اجرای خودکار سرویس **migrator**: ساخت جدول‌ها (`drizzle-kit push`) + ایندکس‌ها و RLS
6. بررسی سلامت: `pg_isready`، `redis-cli ping` و `HTTP 200` روی `/login`
7. باز کردن پورت ۸۰۸۰ در `ufw` (اگر فعال باشد)

| سوییچ | کار |
|---|---|
| `--port 9090` | لیسن روی پورت دیگر به‌جای ۸۰۸۰ |
| `--update` | `git pull` + بیلد مجدد + ری‌استارت (به‌روزرسانی نسخه) |
| `--fresh` | حذف کانتینرها و **کل داده** و استقرار از صفر |
| `--no-build` | فقط اجرا، بدون بیلد مجدد |
| `--with-demo-data` | انتقال دادهٔ نمونهٔ فاز صفر به PostgreSQL |
| `--skip-docker-install` | داکر از قبل نصب است |

**معماری استقرار:**

| سرویس | ایمیج | دسترسی |
|---|---|---|
| `app` (Next.js standalone) | از روی `afagh-next/Dockerfile` | **`127.0.0.1:8080`** — فقط loopback (پیش‌فرض) |
| `postgres` | `postgres:16-alpine` | فقط `127.0.0.1:5432` |
| `redis` | `redis:7-alpine` | فقط `127.0.0.1:6379` — با رمز (`REDIS_PASSWORD`) |
| `minio` | `minio/minio` | فقط `127.0.0.1:9000` و کنسول `9001` |

دیتابیس، Redis و MinIO **از بیرون سرور در دسترس نیستند**؛ اپ هم به‌طور پیش‌فرض فقط روی
loopback (`127.0.0.1:8080`) منتشر می‌شود و برای باز کردنش روی اینترنت باید صریح
`APP_BIND=0.0.0.0` بدهید (یا پشت Caddy بگذارید: `make up-https`).
دادهٔ ماندگار در volumeهای داکر: `afagh_pg`، `afagh_redis`، `afagh_minio`.

> 🔐 از فاز ۲، **Redis با رمز بالا می‌آید** (`--requirepass`) و متغیر `REDIS_PASSWORD`
> **اجباری** است؛ بدون آن `docker compose` بالا نمی‌آید. `./deploy-debian.sh` این رمز را
> خودکار می‌سازد (و برای استقرارهای موجودِ بدون رمز، backfill می‌کند). برای `redis-cli`
> دستی هم باید همان رمز را بدهید: `redis-cli -a "$REDIS_PASSWORD" --no-auth-warning`.

**مدیریت روزمره:**

```bash
docker compose -p afagh -f docker-compose.yml ps          # وضعیت
docker compose -p afagh -f docker-compose.yml logs -f app # لاگ زنده
docker compose -p afagh -f docker-compose.yml restart app # ری‌استارت
sudo ./deploy-debian.sh --update                               # به‌روزرسانی نسخه
docker exec afagh_pg pg_dump -U afagh afagh_db > backup-$(date +%F).sql   # پشتیبان
```

> پشت **Nginx/Caddy** با HTTPS: ترافیک را به `127.0.0.1:8080` پروکسی کنید. مقدار پیش‌فرض
> `APP_BIND=127.0.0.1` است، پس پورت از اینترنت بسته است؛ اگر خواستید صریح هم بنویسید:
> `APP_BIND=127.0.0.1` و برای تغییر پورت `APP_PORT=9090`. ساده‌ترین راه HTTPS با گواهی
> خودکار همان `make up-https` است (Caddy روی ۸۰/۴۴۳).

---

## 🐳 نصب با Docker — روش پیشنهادی (ویندوز / لینوکس / مک)

دیتابیس و سرویس‌های زیرین **کاملاً روی Docker** نصب می‌شوند؛ هیچ PostgreSQL/Redis/MinIO محلی لازم نیست.

**ویندوز (PowerShell، در ریشهٔ پروژه):**

```powershell
powershell -ExecutionPolicy Bypass -File .\install-docker.ps1 -WithDemoData
cd afagh-next ; npm start          # → http://localhost:8080
```

**لینوکس / مک:**

```bash
./install-docker.sh --with-demo-data
cd afagh-next && npm start         # → http://localhost:8080
```

| سوییچ (ویندوز / لینوکس) | کار |
|---|---|
| `-WithDemoData` / `--with-demo-data` | ساخت دادهٔ نمونهٔ فاز صفر و انتقالش به PostgreSQL |
| `-Fresh` / `--fresh` | حذف کانتینرها و **کل داده**، نصب از صفر |
| `-SkipBuild` / `--skip-build` | بدون بیلد پروداکشن (برای `npm run dev`) |
| `-Start` / `--start` | بعد از نصب، سرور را هم اجرا کن |

اسکریپت این کارها را انجام می‌دهد (چند بار اجرا کردنش بی‌خطر است):

1. بررسی Node ≥ ۱۸، Docker در حال اجرا، و پورت‌های اشغال
2. بالا آوردن **PostgreSQL 16 + Redis 7 + MinIO** با `docker compose` (پروژهٔ `afagh`) و صبر تا `pg_isready`
3. ساخت `afagh-next/.env` از روی `.env.example` (اگر نبود)
4. `npm install` هوشمند (فقط وقتی `package-lock.json` عوض شده باشد)
5. `drizzle-kit push` → همهٔ جدول‌ها + `npm run db:hardening` → ایندکس‌ها، RLS و نقش `afagh_app`
6. دادهٔ دمو (اختیاری) + گرم‌کردن ظرفیت کلاس‌ها در Redis
7. `npm run build`

**مدیریت سرویس‌ها:**

```powershell
docker compose -p afagh-dev -f afagh-next\docker-compose.yml ps     # وضعیت
.\stop-docker.ps1                                               # خاموش (داده حفظ می‌شود)
.\stop-docker.ps1 -RemoveData                                   # حذف کامل داده
```

> ⚠️ اگر پورت ۵۴۳۲ روی سیستم شما با PostgreSQL محلی اشغال است، یا آن را متوقف کنید یا در
> `afagh-next/docker-compose.yml` مقدار `ports` را به `'5433:5432'` تغییر داده و `DATABASE_URL`
> را در `.env` هماهنگ کنید.

---

## نصب سنتی روی لینوکس (سرویس‌های محلی)

```bash
tar xzf afagh-v1.0.0.tar.gz && cd afagh
./install.sh          # همه‌چیز: نقش‌ها، ۷۳ جدول، RLS، دادهٔ دمو، Redis، بیلد
./start.sh            # MinIO + کالبد :8080  (فاز صفر: ./start.sh --with-demo)
```

> نصب Docker-ای سرویس‌های زیرین: `AFAGH_USE_DOCKER=1 ./install.sh`
> (PostgreSQL + Redis + MinIO با `docker compose` بالا می‌آیند)

## پیش‌نیازها

**روش Docker (پیشنهادی):** فقط **Node.js ≥ ۱۸** و **Docker Desktop / Docker Engine**. تمام.

**روش سنتی:**
- **Node.js ≥ ۱۸** و npm
- **PostgreSQL** (۱۴+) و **Redis** — محلی یا docker
- MinIO لازم نیست نصب کنید؛ `start.sh` در صورت نبود، خودش دانلود و اجرا می‌کند
- لینوکس (تست‌شده روی Debian/Ubuntu). `sudo` برای ساخت نقش/دیتابیس اولیه

## install.sh دقیقاً چه می‌کند؟ (idempotent — دوباره اجرا هم بی‌خطر است)

1. **بررسی پیش‌نیازها** و سلامت PostgreSQL/Redis
2. **PostgreSQL**: نقش `afagh` + دیتابیس `afagh_db` (در صورت نبود)
3. **npm install** هر دو پروژه
4. **مهاجرت نسخه‌دار** (`scripts/migrate-db.mjs` — پشتیبان → `drizzle/*.sql` → راستی‌آزمایی دفتر)
   → ۷۳ جدول/۵۱۰ ستون + **pg-hardening.sql** → ایندکس‌ها، **RLS** و نقش فقط-خواندنی `afagh_app`
   (پروداکشن دیگر `drizzle-kit push --force` نمی‌زند؛ مسیر CI و ایمیج یکی است — P0-3)
5. **مهاجرت دمو**: دیتای فاز صفر (SQLite داخل پکیج) → PostgreSQL (ON CONFLICT → بی‌خطر)
6. **گرم‌کردن Redis** (ظرفیت کلاس‌ها §۱۰۰۶) + **بیلد پروداکشن Next.js**

## ورود اولیه در پروداکشن

در ایمیج تولید، حساب‌های دمو در زمان build **قفل** هستند (`NEXT_PUBLIC_AFAGH_DEMO_LOCK=1`)؛
پس نصب پروداکشن هیچ رمز ثابتی ندارد و «ورود با 123456» هم کار نمی‌کند. حساب مدیر
اولیه در انتهای `deploy-debian.sh` (یا با `make admin`) ساخته می‌شود:

```bash
make admin                      # رمز تصادفی + تغییر اجباری در اولین ورود
sudo cat bootstrap-credential.txt     # تنها جای نوشتن رمز (chmod 600)
sudo rm bootstrap-credential.txt      # بعد از اولین ورود
```

نک‌های امنیتی این مسیر: رمز در هیچ لاگی چاپ نمی‌شود، نشست‌های قبلی همان کاربر
باطل می‌شود، و `mustChangePassword=1` گذاشته می‌شود.

## حساب‌های دمو (فقط نصب محلی/دمو — رمز همه: `123456`)

| نقش | کد ملی | مقصد |
|---|---|---|
| مدیر | 0000000001 | /admin — کارتابل + حقوق + **بایگانی مدارک** |
| استاد (رضایی) | 0011111111 | /professor — کلاس‌ها + فیش + **امضای الکترونیک** (سند ۳ = در انتظار امضا) |
| دانشجو (علی) | 31412001* | /student — کارنامه + انتخاب واحد + مدارک من |
| کارشناس بایگانی | 0099999999 | فاز صفر :3000 — کارتابل e-KYC |

\* شمارهٔ دانشجویی — ورود با کد ملی از دیتای seed.

## مدیریت

```bash
./status.sh            # سلامت زندهٔ ۵ سرویس + آمار Redis/PG
./stop.sh              # توقف سرویس‌های اجراشده توسط start.sh
./start.sh --with-demo # با فاز صفر روی ۳۰۰۰
```

## انتقال دادهٔ سیستم قدیمی

بعد از بالا آمدن سامانه، از پنل مدیر ← **🔄 انتقال داده از سیستم قدیمی** (`/admin/migration`) می‌توانید
داده‌های سرور قدیمی را با فایل **اکسل** منتقل کنید: دادهٔ پایه، تطبیق کدها (رشته/مقطع/ترم/درس)،
فرمول‌های شهریه + مقایسه با دادهٔ مالی قدیمی، و نمرات (با مقایسهٔ پیش از اعمال).

هر فایل ابتدا خام در **ناحیهٔ موقت** ذخیره می‌شود؛ بنابراین سطرهای خطادار را می‌توان بعد از تکمیل
نگاشت کدها **دوباره پردازش کرد** (بدون آپلود مجدد) و هر چیزی که روی سامانه نوشته شده از تب
**«↩ ناحیهٔ موقت و واگرد»** قابل **برگشت** است.
راهنمای کامل و ستون‌های هر فایل: [`docs/MIGRATION.md`](docs/MIGRATION.md)

## پویش خودکار فارغ‌التحصیلی (اختیاری)

ماژول فارغ‌التحصیلی با هر رویداد ثبت نمره خودش اجرا می‌شود؛ برای اطمینان می‌توانید یک
اجرای شبانه هم تعریف کنید. ابتدا در `/admin/settings` ← «فارغ‌التحصیلی و صدور مدارک»
مقدار `GRAD_CRON_SECRET` را تعیین کنید، سپس روی سرور:

```bash
crontab -e
0 3 * * * curl -fsS -X POST -H "x-cron-secret: <همان کلید>" http://127.0.0.1:8080/api/cron/graduation-scan
```

جزئیات: [`docs/GRADUATION.md`](docs/GRADUATION.md)

## بیلد روی سرور کم‌حافظه (`exit code: 137`)

`next build` حافظه‌بر است. روی سروری که RAM+swap کمتر از ~۴ گیگ دارد، کرنل
پروسهٔ بیلد را می‌کشد و داکر دقیقاً این‌طور گزارش می‌کند:

```text
> [app builder 3/3] RUN npm run build
24.47   Creating an optimized production build ...
1257.4 Killed
target app: failed to solve: process "/bin/sh -c npm run build" did not complete successfully: exit code: 137
```

`137 = 128 + 9` یعنی پروسه با **SIGKILL** از طرف OOM killer کشته شده — نه خطای
کد و نه باگ Next. برای اطمینان، همان بیلد روی ماشین ۲ هسته‌ای با ۳٫۹ گیگ RAM
و **بدون swap** با `NODE_MAX_OLD_SPACE=1536` اجرا شد: `✓ Compiled successfully
in 17.8s`، کل بیلد ۲۲ ثانیه، **اوج مصرف حافظهٔ Node: ۴۱۲MB**، و هر ۸۷ مسیر
به‌همراه `.next/standalone/server.js` تولید شد. پس اگر بیلد شما ۲۰ دقیقه طول
کشید و `Killed` شد، سرور در حال thrashing بوده است.

**۱) گزارش حافظه و سقف هیپ پیشنهادی (بدون تغییر سیستم):**

```bash
bash scripts/ensure-build-memory.sh --dry-run      # یا: make mem
```

**۲) ساخت swap (یک‌بار، idempotent و دائمی در `/etc/fstab`):**

```bash
sudo bash scripts/ensure-build-memory.sh           # یا: make swap   (پیش‌فرض ۴ گیگ)
sudo SWAP_GB=2 bash scripts/ensure-build-memory.sh # اگر دیسک کم است
```

**۳) بیلد با هیپ متناسب سرور:**

```bash
# .env کنار docker-compose.yml
NODE_MAX_OLD_SPACE=1536

NODE_MAX_OLD_SPACE=1536 docker compose build       # یا: make build-lowmem
docker compose up -d
```

راهنمای سقف هیپ: RAM زیر ۱٫۵ گیگ ← `1024`، زیر ۲٫۵ گیگ ← `1536`، زیر ۴ گیگ
← `2048`، بالاتر ← `3072`. (پیش‌فرض `docker-compose.yml` از `3072` به `2048`
تغییر کرد تا روی سرورهای کوچک خودش OOM نسازد.)

اگر باز هم حافظه کافی نبود، دو راه فرار دارید:

```bash
# الف) بیلد با webpack به‌جای Turbopack
#     اندازه‌گیری روی همین پروژه (۲ هسته / ۳٫۹ گیگ RAM):
#       Turbopack → ۲۲ ثانیه، اوج حافظهٔ Node ۴۱۲MB
#       webpack   → ۵۰ ثانیه، اوج حافظهٔ Node ۹۶۶MB
#     یعنی اینجا webpack حافظهٔ *بیشتری* گرفت؛ این سوییچ را فقط وقتی بزنید که
#     Turbopack روی سرور شما رفتار متفاوتی دارد (مثلاً روی معماری/نسخهٔ دیگر).
NEXT_BUILD_ARGS=--webpack NODE_MAX_OLD_SPACE=1536 docker compose build

# ب) اصلاً روی سرور بیلد نکنید: ایمیج را جای دیگر بسازید و منتقل کنید
docker save afagh-app:latest | gzip > afagh-app.tar.gz   # روی ماشین قوی‌تر
# → انتقال با scp → سپس روی سرور:
gunzip -c afagh-app.tar.gz | docker load && docker compose up -d --no-build
```

> نکته: `deploy-debian.sh` همهٔ این مراحل (ساخت swap + انتخاب سقف هیپ) را خودش
> انجام می‌دهد؛ این بخش برای زمانی است که دستی `docker compose up -d --build`
> می‌زنید.

## عیب‌یابی

| مشکل | راه‌حل |
|---|---|
| بیلد داکر با `exit code: 137` و یک سطر `Killed` تمام می‌شود (`RUN npm run build`) | **OOM است، نه باگ کد**: ۱۳۷ = ۱۲۸+۹ یعنی کرنل پروسه را با SIGKILL کشته. راه‌حل: `sudo bash scripts/ensure-build-memory.sh` (ساخت swap) سپس `NODE_MAX_OLD_SPACE=1536 docker compose build`. جزئیات: بخش «بیلد روی سرور کم‌حافظه» پایین‌تر |
| بیلد داکر با `FATAL ERROR: Reached heap limit ... JavaScript heap out of memory` می‌افتد | برطرف شده (تایپ‌چک از بیلد ایمیج حذف شد). اگر باز هم رخ داد، در `.env` بگذارید `NODE_MAX_OLD_SPACE=1536` و ۲ گیگ swap بسازید: `fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile` |
| بعد از زدن نام کاربری/رمز دوباره به صفحهٔ **ورود** برمی‌گردید (حلقهٔ لاگین) | برطرف شده: کوکی نشست دیگر روی HTTP ساده `Secure` نمی‌شود. اگر پشت پروکسی HTTPS هستید و پروکسی هدر `X-Forwarded-Proto` نمی‌فرستد، در `.env` بگذارید `AFAGH_COOKIE_SECURE=true` و `AFAGH_COOKIE_SAMESITE=none` (یا برعکس برای HTTP: `false` و `lax`) |
| پیام «برای این حساب هیچ نقشی تعریف نشده است» | کاربر در دیتابیس هست ولی در `user_roles` نقشی ندارد؛ از پنل مدیر ← کاربران، نقش بدهید |
| `docker: command not found` یا «Docker اجرا نمی‌شود» | Docker Desktop را باز کنید و صبر کنید وضعیتش **Running** شود |
| `Bind for 0.0.0.0:5432 failed: port is already allocated` | PostgreSQL محلی را متوقف کنید یا در `docker-compose.yml` پورت را `'5433:5432'` کنید و `DATABASE_URL` را در `.env` هماهنگ کنید |
| در ویندوز اسکریپت اجرا نمی‌شود (`running scripts is disabled`) | `powershell -ExecutionPolicy Bypass -File .\install-docker.ps1` |
| `ECONNREFUSED 127.0.0.1:5432` هنگام `db:push` | کانتینر بالا نیست: `docker compose -p afagh-dev -f afagh-next/docker-compose.yml ps` |
| بیلد بعد از `git pull` خطا می‌دهد | `node_modules` و `.next` را پاک و دوباره `npm install` (نسخهٔ Next تغییر کرده) |
| «PostgreSQL رو نیست» | `service postgresql start` یا `AFAGH_USE_DOCKER=1` |
| دسترسی sudo برای PG نیست | دو دستور CREATE ROLE/createdb که installer چاپ می‌کند را دستی بزنید و دوباره اجرا کنید |
| MinIO بالا نیامد | `run/logs/minio.log` — یا `docker run -p 9000:9000 minio/minio server /data` |
| دیتای دمو در PG نمی‌آید | `cd afagh-next && node scripts/migrate-sqlite-to-pg.mjs` |

## امنیت در نصب واقعی

- رمزهای پیش‌فرض (`afagh`/`afagh`، `afagh_app`/`afagh_app`، MinIO `afagh-secret`) فقط برای توسعه‌اند — در استقرار واقعی عوض کنید: `.env`، `pg-hardening.sql`، `docker-compose.yml`
- RLS فعال است: نقش `afagh_app` حتی با بایپس کد، ردیف دانشجوی دیگر را نمی‌بیند/نمی‌نویسد (§۲۱۷۰)
- فایل‌های مدارک در MinIO خارج از دیتابیس؛ دسترسی با لینک امضاشدهٔ ۵ دقیقه‌ای (§۲۴۳۸)
