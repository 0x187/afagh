# دروازهٔ بنچمارک در CI — afagh-next

این سند «مرحلهٔ ۱» از استراتژی بنچمارک را توضیح می‌دهد: یک هماهنگ‌کنندهٔ واحد،
baseline نسخه‌دار با متادیتای محیط، و یک دروازهٔ CI که رگرسیون را می‌گیرد.

پیش از این، هفت اسکریپت بنچمارک جدا وجود داشت ولی هیچ‌کدام در CI اجرا نمی‌شد و
`bench:compare` هم به‌طور پیش‌فرض warn-only بود؛ یعنی رگرسیون عملکرد می‌توانست
بی‌صدا وارد شاخهٔ `FINAL` شود.

---

## ۱) اجرای یکجا — `bench:all`

```bash
# سبک، بدون دیتابیس (مناسب هر PR) — micro + compare
node scripts/bench-all.mjs --mode=smoke

# کامل، روی دیتابیس bench
DATABASE_URL=postgres://afagh:afagh@127.0.0.1:5432/afagh_bench \
  node scripts/bench-all.mjs --mode=full

# همان، ولی با شکست CI در صورت رگرسیون
DATABASE_URL=… node scripts/bench-all.mjs --mode=full --strict

# فهرست فازها و پیش‌نیازها
node scripts/bench-all.mjs --list
```

ترتیب فازها:

| فاز | چه می‌کند | پیش‌نیاز | رفتار در نبود پیش‌نیاز |
|---|---|---|---|
| `guard` | بررسی اینکه دیتابیس production نیست | `DATABASE_URL` | skip |
| `seed` | ۳۰۰۰ دانشجو + ۱۵۰۰ استاد (idempotent) | `DATABASE_URL` + guard موفق | skip |
| `micro` | موتورهای خالص + نوشتن پاکت v2 | `tsx` | skip |
| `db` | فازهای موتور حقوق روی PostgreSQL | `DATABASE_URL` + seed | skip |
| `http` | بارسنجی HTTP | `LOAD_URL` | skip |
| `sql` | pgbench سطح پروتکل | `pgbench` نصب‌شده | skip |
| `scenario` | سناریوهای چندمرحله‌ای HTTP (کوکی، capture) | `LOAD_URL` | skip |
| `concurrency` | فشار pool اتصال + آزمون صحت race | `DATABASE_URL` + guard | skip |
| `infra` | Redis / MinIO / PostgreSQL (اتصال و عملیات پایه) | هر سرویس تنظیم نشده باشد | skip |
| `compare` | مقایسه با baseline | خروجی فازهای اجراشده | skip |

نکته‌های مهم:

- فازهای وابسته به دیتابیس در صورت شکست `guard` **اجرا نمی‌شوند** (fail-closed).
- هر اجرا یک گزارش `benchmarks/out/bench-all-<timestamp>.json` می‌نویسد.
- کد خروجی: `0` همه موفق · `1` شکست یک فاز · `2` خطای پیکربندی.

### متغیرهای محیطی

| متغیر | پیش‌فرض | کاربرد |
|---|---|---|
| `BENCH_MODE` | `smoke` | `smoke` یا `full` |
| `BENCH_STAGES` | — | فهرست صریح فازها (بر mode اولویت دارد) |
| `BENCH_OUT_DIR` | `benchmarks/out` | مسیر خروجی‌ها |
| `BENCH_STRICT` | `0` | `1` = compare در حالت strict |
| `BENCH_SEED_RESET` | `0` | `1` = ساخت دوبارهٔ دیتاست |
| `BENCH_PHASE` | `all` | فازهای `load-test-run.mts` |
| `BENCH_METRIC` | `mean` | متریک مقایسه (`mean`/`p50`/`p95`) |
| `BENCH_MAX_REGRESSION` | `10` | آستانهٔ رگرسیون (درصد) |
| `BENCH_RUNS` | `1` | تکرار فازهای **خواندنی** دیتابیس (`load`/`overview`/`report`) |
| `BENCH_SCENARIO` | `benchmarks/scenarios` | مسیر فایل/پوشهٔ سناریو |
| `BENCH_SCENARIO_RUNS` | `1` | تکرار هر سناریو |
| `BENCH_ALLOW_WRITE` | `0` | `1` = اجازهٔ POST در سناریوها |
| `BENCH_NOISE_LIMIT` | `0.10` | آستانهٔ پرنویزی برای حذف از gate |
| `BENCH_POOL_CLIENTS` | `5,10,20,40` | نردبان همزمانی در فاز pool |
| `BENCH_POOL_ITERATIONS` | `200` | کوئری بهازای هر کلاینت |
| `BENCH_POOL_MAX` | `20` | حداکثر اتصال pool |
| `BENCH_CONCURRENCY_CORRECTNESS` | `1` | `0` = فقط فشار pool، بدون race test |

---

## ۲) baseline v2 — چرا و چگونه

`benchmarks/baseline.json` قبلاً فقط آرایهٔ ردیف‌ها بود. حالا پاکت است:

```json
{
  "schemaVersion": 2,
  "meta": {
    "capturedAt": "…",
    "git": { "sha": "…", "shortSha": "…", "branch": "FINAL", "dirty": false },
    "host": { "hostname": "…", "cpuModel": "…", "cpuCount": 6, "totalMemMB": 16252 },
    "runtime": { "node": "v22.22.2", "v8": "…" },
    "db": { "version": "16.4", "database": "afagh_bench", "serverAddr": "…" },
    "dataset": { "seed": 1405, "fingerprint": "a1b2c3…", "counts": { "students": 3000 } }
  },
  "rows": [ { "label": "payroll 1500", "mean": 32.06, "p50": 32.09, "…": "…" } ]
}
```

`compare-baseline.mts` هر دو شکل (آرایهٔ قدیمی و پاکت v2) را می‌خواند، پس مهاجرت
تدریجی است.

### قاعدهٔ سازگاری محیط

| تفاوت | اثر |
|---|---|
| `dataset.fingerprint` یا `dataset.seed` | **مقایسه نامعتبر** → exit 2 |
| `host.hostname` | هشدار (مقایسه تقریبی) |
| major نسخهٔ Node یا PostgreSQL | هشدار |
| `git.sha` | فقط نمایش |

عبور آگاهانه از بررسی دیتاست: `--allow-env-mismatch`.

`fingerprint` از شمارش دقیق جدول‌های دیتاست (students، staff، enrollments،
class_sessions و…) ساخته می‌شود؛ با `BENCH_SEED` تغییر می‌کند.

### ساخت baseline برای یک محیط

```bash
# ۱) یک اجرای واقعی
node scripts/bench-all.mjs --mode=smoke

# ۲) ترفیع خروجی به baseline (با متادیتای همان اجرا)
node scripts/write-baseline.mjs --current benchmarks/out/micro.json --force

# baseline مخصوص سرور CI، جدا از ماشین توسعه
node scripts/write-baseline.mjs --current benchmarks/out/micro.json \
  --out benchmarks/baseline.runner.json --force

# همهٔ لایه‌های تولیدشده را با هم به یک baseline تبدیل کن
node scripts/write-baseline.mjs --all --force
```

`benchmarks/baseline.json` فعلی روی `dev-host` و بدون متادیتای دیتاست گرفته شده
است؛ بنابراین بررسی سازگاری برای آن انجام نمی‌شود و همچنان «سیگنال» است، نه
دروازهٔ قطعی. برای دروازهٔ قطعی، baseline را روی همان ماشینی بسازید که CI اجرا
می‌شود.

---

## ۳) CI

فایل `.github/workflows/bench.yml`:

- **هر PR** (روی تغییرات `src/`، `scripts/`، `tests/perf/`، `benchmarks/`): `--mode=smoke` با
  `BENCH_STRICT=0` — هشدار می‌دهد ولی merge را نمی‌بندد (runner اشتراکی پرنویز است).
- **push به `main`/`FINAL`، اجرای شبانه و dispatch دستی**: `BENCH_STRICT=1` — رگرسیون
  بالای ۱۰٪ شکست می‌دهد.
- **job دیتابیس**: فقط شبانه/دستی و فقط اگر متغیر مخزن `BENCH_ENABLE_DB=true` باشد؛
  با سرویس `postgres:16` و دیتابیس `afagh_bench`.

گزارش هر اجرا به‌صورت artifact با نام `bench-out` آپلود و خلاصهٔ فازها در
`GITHUB_STEP_SUMMARY` نمایش داده می‌شود.

### فعال‌سازی job دیتابیس

```bash
gh variable set BENCH_ENABLE_DB --body "true"
```

پیش‌نیاز: `npm run db:migrate` و `npm run db:base` باید روی دیتابیس خالی بدون
متغیر محیطی اضافی کار کنند؛ اگر مهاجرت‌ها به secret نیاز دارند، آن‌ها را به همان
step اضافه کنید.

---

## ۴) قواعد ایمنی (بدون تغییر)

- همهٔ فازهای دیتابیسی فقط روی `afagh_bench` مجازند؛ `assert-bench-db.mjs` نام دیتابیس
  و آدرس سرور را بررسی می‌کند و در حالت تردید exit 2 می‌دهد.
- بارسنجی HTTP میزبان‌های `b.afagh.ac.ir` و `100.70.187.120` را مسدود می‌کند.
- عبور فقط با `ALLOW_PROD_BENCH=1` / `ALLOW_PROD_LOAD=1` و آگاهی کامل.
- خروجی‌های بنچمارک در `.gitignore` هستند؛ فقط `baseline.json` و فایل‌های آستانه track می‌شوند.

---

## ۵) قرارداد ردیف (baseline v2)

همهٔ لایه‌ها یک شکل ردیف می‌دهند تا `compare` بتواند آن‌ها را کنار هم بگذارد:

```json
{
  "label": "db:settle",
  "unit": "ms",
  "samples": 1,
  "p50": 6580, "p95": 6580, "p99": 6580, "mean": 6580,
  "sd": 0, "cv": 0, "rawCv": 0,
  "singleRun": true,
  "phase": "settle", "mutating": true,
  "items": 1500, "perItemMs": 4.39,
  "sqlCount": 11, "sqlPerItem": 0.007
}
```

| لایه | پیشوند `label` | منبع |
|---|---|---|
| میکرو | `payroll 1500`، `slot score ×10k`، `validate 1000` | `tests/perf/engines.bench.ts` |
| دیتابیس | `db:load`، `db:compute`، `db:overview`، `db:midterm`، `db:settle`، `db:report` | `scripts/load-test-run.mts` |
| HTTP | `http:/login`، `http:/dashboard`، `http:all` | `scripts/http-load-run.mts` |
| SQL | `sql:gate.sql`، `sql:term_load.sql` | `scripts/pgbench-run.mjs` |

نکته‌های مهم:

- `cv` کیفیت اندازه‌گیری است (MAD-based)، نه معیار رگرسیون. رگرسیون با `mean` سنجیده می‌شود.
- `singleRun: true` یعنی فاز تک‌اجرا بوده (فازهای نوشتنی مثل `compute`/`midterm`/`settle`
  عمداً تکرار نمی‌شوند چون پرداخت/فیش دوباره می‌نویسند).
- `mutating: true` هشدار می‌دهد که تکرار فاز، وضعیت دیتابیس را عوض می‌کند.
- `percentilesApproximate: true` فقط برای pgbench (که صدک نمی‌دهد).

### مقایسهٔ چندلایه

```bash
npx tsx scripts/compare-baseline.mts \
  --current benchmarks/out/micro.json,benchmarks/out/db.json,benchmarks/out/http.json \
  --metric mean --max-regression 10
```

`bench:all` این کار را خودکار انجام می‌دهد: هر فایلی که تولید شود به `compare` داده
می‌شود. ردیف بدون baseline فقط هشدار می‌گیرد و gate را نمی‌شکند، پس می‌توان لایه‌به‌لایه
baseline ساخت.

### قاعدهٔ نویز

ردیفی که نویز بالایی دارد «پرنویز» علامت می‌خورد و **در gate شمرده نمی‌شود**؛ چون
از یک اندازه‌گیری پراکنده نمی‌توان حکم رگرسیون داد و شکست کاذب CI اعتماد به دروازه را
از بین می‌برد. ملاک نویز برای ردیف‌های زمان‌سنجی، **CV مقاوم (MAD)** است؛ برای ردیف‌های
شمارشی (`unit: count`) که MAD صفر می‌شود، `rawCv` ملاک است. برای اعمال اجباری:
`--strict-noise` یا تغییر آستانه با `BENCH_NOISE_LIMIT` (کسر، پیش‌فرض `0.10`).

### دروازهٔ N+1

`load-test-run.mts` فاز `load` را دو بار اجرا می‌کند و تعداد کوئری را می‌شمارد. اگر
تعداد کوئری بین دو اجرا فرق کند، یعنی تعداد کوئری به تعداد استاد وابسته شده است و
اسکریپت با کد ۱ خارج می‌شود. غیرفعال کردن موقت: `BENCH_N1_GATE=0`.

---

### سناریوهای چندمرحله‌ای

`scripts/bench-scenarios.mjs` زنجیرهٔ واقعی درخواست‌ها را اجرا می‌کند: کوکی مرحلهٔ قبل
را نگه می‌دارد، مقدار را از پاسخ استخراج می‌کند (`capture`) و در مرحلهٔ بعد جای‌گذاری
می‌کند (`${var}`).

```json
{
  "name": "public",
  "steps": [
    { "name": "login", "method": "GET", "path": "/login", "expect": [200] },
    { "name": "me", "method": "GET", "path": "/api/me",
      "capture": { "uid": { "json": "user.id" } } },
    { "name": "user", "method": "GET", "path": "/users/${uid}" }
  ]
}
```

قواعد:

- پیش‌فرض فقط `GET`/`HEAD`؛ برای `POST` و مانند آن `--allow-write` لازم است.
- سناریوی `requiresAuth: true` بدون `LOAD_COOKIE` رد می‌شود (نه شکست).
- هر مرحله یک ردیف `scn:<scenario>/<step>` و کل سناریو ردیف `scn:<scenario>` می‌دهد.
- خروجی هر اجرا `benchmarks/out/scenario.json` است.

```bash
node scripts/bench-scenarios.mjs --dry-run
LOAD_URL=http://127.0.0.1:8080 LOAD_COOKIE='token=…' \
  node scripts/bench-scenarios.mjs --runs 3
```

### منابع

`scripts/lib/bench-resources.mjs` در هر اجرای سناریو `peakRss`، `heapUsedDelta`، زمان
GC و بیشترین تأخیر event loop را گزارش می‌کند؛ زمان پاسخ ثابت با حافظهٔ چند برابر هم
یک رگرسیون است.

---

### زیرساخت

`scripts/bench-infra.mjs` سه سرویس را جدا اندازه می‌گیرد؛ هر کدام تنظیم نشده باشد فقط
skip می‌شود، ولی اگر تنظیم شده باشد و پاسخ ندهد، کد خروجی ۱ است (خطا، نه skip).

| سرویس | متغیرها | ردیف‌ها |
|---|---|---|
| Redis | `REDIS_URL` | `infra:redis-ping` |
| MinIO | `MINIO_ENDPOINT`، `MINIO_PORT`، `MINIO_ACCESS_KEY`، `MINIO_SECRET_KEY`، `MINIO_BUCKET` | `infra:minio-put`، `infra:minio-get` |
| PostgreSQL | `DATABASE_URL` | `infra:pg-connect`، `infra:pg-select1` |

Inside Docker the single-label network alias (`minio`) needs path-style addressing;
set `MINIO_PATH_STYLE=1`. Underscored aliases such as `afagh_minio` are rejected by
the SDK as an invalid hostname.

---

### فشار pool اتصال

`scripts/bench-pool.mjs` یک نردبان concurrency (`5,10,20,40`) اجرا میکند و در
همان حال با یک اتصال ناظر، `pg_stat_activity` را نمونهگیری میکند. برخلاف pgbench
که فقط میانگین تأخیر میدهد، اینجا تعداد اتصالات active و صف انتظار هم دیده میشود.

ردیفها:

| ردیف | واحد | معنا |
|---|---|---|
| `pool:latency` | ms | تأخیر `SELECT 1` در تمام سطوح نردبان |
| `pool:active` | count | backends active روی دیتابیس bench |
| `pool:waits` | count | جلسات دارای `wait_event` (فقط وقتی مشاهده شود) |

`pool:waits` وقتی صفر است حذف میشود، چون صفر نمیتواند مبنای مقایسهٔ درصدی قرار
گیرد. محافظ production دقیقاً همان `afagh_db` / `100.70.187.120` را مسدود میکند.
آزمون صحت race (`concurrency-test.mjs`) بعد از فشار pool اجرا میشود؛ با
`BENCH_CONCURRENCY_CORRECTNESS=0` فقط فشار pool اجرا میشود (برای نمونهگیریهایی که
نباید دیتاست را تغییر دهند).

### jobهایCI

> jobهای بنچمارک active در `.github/workflows/ci.yml` **ریشهٔ مخزن**اند (نه در `afagh-next/.github/`).
> فایل `afagh-next/.github/workflows/bench.yml` فقط مرجع محلی است و توسط GitHub خوانده نمیشود.

| job | زمان اجرا | شرط |
|---|---|---|
| `micro` | هر PR، push، nightly و دستی | همیشه؛ PR warn-only |
| `db` | nightly / دستی | پیش‌فرض روشن؛ با `BENCH_ENABLE_DB=false` خاموش می‌شود (seed + full bench، `BENCH_RUNS=10`) |
| `infra` | nightly / دستی | همیشه (service containers: postgres, redis, minio) |
| `scenario` | nightly / دستی | پیش‌فرض روشن؛ با `BENCH_ENABLE_APP=false` خاموش می‌شود (اپ dev + سناریوی عمومی + HTTP harness) |
| `pool` | nightly / دستی | همیشه (PostgreSQL service؛ نردبان ۵→۴۰ با ۱۰۰۰ کوئری) |
| `scenario-notice` | nightly / دستی | فقط وقتی `BENCH_ENABLE_APP=false` است، دلیل skip را می‌نویسد |

job سناریو فقط مسیرهای عمومی را می‌زند و HTTP harness را هم اجرا می‌کند؛ سناریوی `admin-readonly`
به جلسهٔ احراز هویت نیاز دارد و فعلاً فقط روی سرور bench اجرا می‌شود.

---

## ۶) اجرای واقعی روی سرور (afagh_bench)

### پیششرطها

سه گارد fail-closed در `src/lib/secret-guard.ts` و `src/db/index.ts` قبل از هر کوئری
اجرا میشوند. حتی روی دیتابیس جداگانهٔ bench هم باید در محیط کانتینر متغیرهای زیر
موجود باشند (مقادیر تصادفی مخصوص bench، نه مقادیر پروداکشن):

| متغیر | دلیل | حداقل |
|---|---|---|
| `AFAGH_APP_DB_PASSWORD` (یا `DATABASE_URL_APP`) | گارد سکرت نقش محدود | ۲۴ کاراکتر (کف مطلق ۱۲) |
| `S3_ACCESS_KEY` + `S3_SECRET_KEY` | گارد fail-closed object storage | رمز حداقل ۱۶ کاراکتر |
| `DATABASE_URL_APP` | در `NODE_ENV=production` اجباری است | همان 역할 `afagh_app` |

همچنین رمز نقش `afagh_app` در `afagh_bench` باید با `AFAGH_APP_DB_PASSWORD` یکی
باشد:

```bash
docker exec afagh_pg psql -U afagh -d afagh_bench \
  -c "ALTER ROLE afagh_app WITH PASSWORD '…'"
```

### فازهای اجراشده

```bash
# ۱) موتور حقوق (شش ردیف db:*)
docker run --rm --network afagh_dbnet --env-file /root/bench.env \
  -e BENCH_OUT=/bench-out/db.json -e BENCH_RUNS=5 \
  -v /root/bench-out:/bench-out -v /root/afagh/afagh-next:/repo -w /repo \
  --entrypoint sh afagh-app:latest \
  -c "npx tsx --conditions=react-server scripts/load-test-run.mts"

# ۲) SQL سطح پروتکل (داخل کانتینر PostgreSQL که pgbench دارد)
docker exec afagh_pg pgbench -U afagh -d afagh_bench \
  -c 20 -j 4 -T 60 -M simple -f /tmp/benchsql/gate.sql \
  -D term_id=4 -D staff_pinned=0
docker exec afagh_pg pgbench -U afagh -d afagh_bench \
  -c 20 -j 4 -T 60 -M simple -f /tmp/benchsql/term_load.sql -D term_id=4

# ۳) زیرساخت (Redis / MinIO / PostgreSQL)
docker run --rm --network afagh_dbnet --env-file /root/bench-infra.env \
  -e BENCH_OUT=/bench-out/infra.json \
  -v /root/bench-out:/bench-out -v /root/afagh/afagh-next:/repo -w /repo \
  --entrypoint node afagh-app:latest scripts/bench-infra.mjs --runs=10
```

نکته: پوشهٔ mountشدهٔ خروجی باید برای کاربر غیرِ root کانتینر قابل نوشتن باشد
(`chmod 777`)، وگرنه خطای `EACCES` بعد از اتمام کامل بنچمارک رخ میدهد.

### نتایج ثبتشده

`benchmarks/baseline.server.json` شامل ۲۷ ردیف است:
`db:*` ۶ · `sql:*` ۲ · `infra:*` ۵ · `http:*` ۳ · `scn:*` ۸ · `pool:*` ۳.
متادیتا: git `ec244a9d` (branch `FINAL`) · Node v22.23.5 · PostgreSQL 16.15 ·
اثر انگشت دیتاست `2732ce85f65bb902` (همان ۱۵۰۰ استاد / ۳۳۰۰ ارائه / ۵۳۷۸۸ جلسه).

شاخصهای کلیدی: `db:load` ≈ ۳۵۲ms (۱۸ کوئری ثابت) · `db:compute` ≈ ۳٫۹s (۱۵۰۰ فیش) ·
`db:overview` ≈ ۴۶۳ms · `db:midterm` ≈ ۲۴٫۹s (۵۰۰ استاد) · `db:settle` ≈ ۴٫۸s · `db:report` ≈ ۵۰۷ms ·
`sql:gate.sql` ≈ ۱۲٫۷ms · `sql:term_load.sql` ≈ ۳۵۴ms · `http:/login` ≈ ۱۸۷ms ·
`http:all` ≈ ۱۴۸ms · `scn:public` ≈ ۶۸ms · `scn:admin-readonly` ≈ ۱۷۹ms ·
`pool:latency` ≈ ۱٫۹ms · `pool:active` ≈ ۰٫۶ · `pool:waits` ≈ ۰٫۵.

دروازهٔ N+1 موفق شد: `loadTermPayrollData` در هر دو اجرا دقیقاً ۱۸ کوئری زد
(`queryCountStable: true`)، مستقل از ۱۵۰۰ استاد.

⚠ baseline در ۷ دسامبر ۲۰۲۶ با همان git sha بازسازی شد. ۱۷ ردیف براساس CV مقاوم پرنویز
علامت خوردهاند و در gate شمرده نمیشوند. اگر build یا مهاجرت دیگری روی همان سرور اجرا
شود، دوباره اندازهگیریها پرنویز میشوند؛ در آن صورت بازسازی در پنجرهٔ خلوت تکرار شود.

### مرحله ۱ — baseline لایههای HTTP و scenario

اپ bench در کانتینر جداگانهٔ `afagh_bench_app` (شبکهٔ `afagh_dbnet`) بالا میآید و
فقط به `afagh_bench` وصل است؛ اپ پروداکشن دست نخورده میماند. اسکریپتها از داخل
کانتینر موقتی اجرا میشوند تا `node_modules` کامل (شامل `tsx`) در دسترس باشد:

```bash
# HTTP: خروجی با LOAD_OUT (نه BENCH_OUT) مشخص میشود
docker run --rm --network afagh_dbnet \
  -e LOAD_URL=http://afagh_bench_app:8080 -e LOAD_PATHS=/login,/ \
  -e LOAD_DURATION_SEC=20 -e LOAD_CONNECTIONS=10 -e LOAD_WARMUP=3 \
  -e LOAD_OUT=/bench-out/http.json \
  -v /root/bench-out:/bench-out -v /root/afagh/afagh-next:/repo -w /repo \
  --entrypoint sh afagh-app:latest -c "./node_modules/.bin/tsx scripts/http-load-run.mts"

# سناریوی عمومی
docker run --rm --network afagh_dbnet -e LOAD_URL=http://afagh_bench_app:8080 \
  -v /root/bench-out:/bench-out -v /root/afagh/afagh-next:/repo -w /repo \
  --entrypoint sh afagh-app:latest -c \
  "node scripts/bench-scenarios.mjs --scenario benchmarks/scenarios/public-pages.json --runs 5 --out /bench-out/scenario-public.json"
```

سناریوی `admin-readonly` به کوکی احراز هویت نیاز دارد. چون دیتاست bench فاقد نقش
ADMIN است، برای مدت اجرا یک نقش ADMIN موقت به یک کاربر bench داده میشود، جلسهٔ
`token=<hex>` (هش SHA256 در جدول `sessions`) ساخته میشود و بلافاصله بعد از اجرا
هم جلسه و هم نقش اضافهشده حذف میشوند. مسیر `/dashboard` وجود نداشت و به `/admin`
اصلاح شد.

نکته: `/` برای کاربر مهمان `307` برمیگرداند؛ `non2xxRate` نزدیک ۰٫۵ در `http:all`
طبیعی است و خطا محسوب نمیشود.

ساخت مجدد baseline:

```bash
node scripts/write-baseline.mjs \
  --current benchmarks/out/db.json,benchmarks/out/sql.json,benchmarks/out/infra.json,benchmarks/out/http.server.json,benchmarks/out/scenario.server.json \
  --out benchmarks/baseline.server.json --force
node scripts/compare-baseline.mts \
  --baseline benchmarks/baseline.server.json \
  --current benchmarks/out/db.json,benchmarks/out/sql.json,benchmarks/out/infra.json,benchmarks/out/http.server.json,benchmarks/out/scenario.server.json
```

---

## ۷) وضعیت و کارهای باقی‌مانده

انجام‌شده:

1. خروجی JSON استاندارد از همهٔ اسکریپت‌ها + قرارداد ردیف مشترک.
2. دروازهٔ صریح N+1 (تعداد کوئری + `sqlCount`).
3. سناریوهای چندمرحله‌ای HTTP (کوکی، capture، گارد نوشتن، گارد احراز هویت).
4. تکرار فازهای خواندنی دیتابیس (`BENCH_RUNS`) و نمونه‌گیری منابع.
5. بنچمارک زیرساخت (Redis PING، MinIO put/get، PostgreSQL connect/SELECT 1).
6. اجرای واقعی فازهای `db`/`sql`/`infra` روی `afagh_bench` و ساخت
   `benchmarks/baseline.server.json` (۱۳ ردیف، دروازهٔ N+1 موفق).
7. مرحله ۱: baseline لایههای `http`/`scenario` روی همان دیتاست — ۲۴ ردیف.
8. jobهای شبانهٔ `infra` و `scenario` (opt-in) در CI.
9. فشار pool اتصال + ردیفهای `pool:*` — ۲۷ ردیف در مجموع.

وضعیت فعلی: تمام موارد برنامهٔ اعلامشده اجرا شدند. کارهای اختیاری بعدی:

1. اجرای سناریوی `admin-readonly` در CI (نیازمند ساخت جلسهٔ موقت).
2. جدا کردن baseline مخصوص RUM/CWV.

