# ران‌بوک عملیاتی فاز ۶ — آزمون آنلاین (استقرار + بار + بهره‌برداری)

> مبنا: `docs/PLAN-online-exam-module.md` (فاز ۵/۶)، `docs/online-exam-proctoring.md` و `../docs/DEPLOY-FINAL-RUNBOOK.md`.
> اجرای دستورات روی سرور در `/root/afagh` است (مگر جاهایی که صراحتاً «لوکال» گفته شده). مقدارهای `<...>` را جایگزین کنید.

> **وضعیت دروازهٔ بار (۲۰۲۶-۱۲-۱۴ — سبز ✅):** اجرای ۲۰۰۰ نفره روی همین سرور **قبول** شد:
> ۴۸٬۰۰۰ درخواست، **۰ خطا (۰٪)**، **p95 = ۱۷۲ms** (حد ۳۰۰)، p50=۶۸ms، p99=۲۹۰ms، rps≈۱۱۴.
> جزئیات پیکربندی و گام‌های بازتولید در §۲ و §۴ آمده است.

---

## ۱) دروازه‌های قبل از استقرار

```bash
# لوکال (repo: afagh-next) — یا روی سرور پیش از استقرار
cd /root/afagh/afagh-next
npm run typecheck
npm test

# تست خالص مرز دانشگاه
npx tsx scripts/online-exam-university-test.mts

# روی سرور — RLS و سخت‌سازی (DB زنده)
cd /root/afagh
IP=$(docker inspect afagh_pg --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
set -a; . ./.env; set +a
export DATABASE_URL="postgres://afagh:${POSTGRES_PASSWORD}@${IP}:5432/afagh_db"
export DATABASE_URL_APP="postgres://afagh_app:${AFAGH_APP_DB_PASSWORD}@${IP}:5432/afagh_db"
cd afagh-next
node scripts/hardening.mjs
node scripts/rls-test.mjs

# سلامت سرویس‌ها
cd /root/afagh
docker compose ps
curl -sS -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:8080/api/health
docker compose exec -T postgres pg_isready -U afagh -d afagh_db
```

**معیار پذیرش:** `typecheck` بدون خطا، `npm test` سبز، `online-exam-university-test` با «۰ ناموفق»،
`hardening.mjs` پیام «RLS فعال است (123/123…)» و «پوشش RLS کامل» بدهد، `rls-test.mjs` با «۰ ناموفق»،
`/api/health` = 200.

> نکته: اگر IP کانتینر postgres چند شبکه دارد، از `head -n1`/برش استفاده کنید تا رشتهٔ الحاقی نسازد.

---

## ۲) استقرار

```bash
# ── لوکال: انتشار روی FINAL ──
cd /git/afagh
git status
git add <files>
git commit -m "<پیام>"
git push origin FINAL

# ── سرور: همگام‌سازی ──
cd /root/afagh
git fetch --prune origin
git status --short          # باید تمیز باشد؛ در غیر این صورت stash
git rev-parse --short HEAD  # نقطهٔ بازگشت را یادداشت کنید
git reset --hard origin/FINAL
git log --oneline -3

# (توصیه‌شده) پشتیبان پیش از استقرار
docker compose run --rm --no-deps -e AFAGH_BACKUP_DIR=/backups migrator node scripts/backup-db.mjs

# بالا آوردن (build + migrator + app)
make up

# وضعیت
docker compose ps
docker inspect -f 'exitCode={{.State.ExitCode}} status={{.State.Status}}' afagh_migrator
docker compose logs --tail=60 migrator
docker compose logs --tail=40 app
```

> **چند-پروسه‌ای (cluster):** اپ دیگر با یک event loop اجرا نمی‌شود؛ `server-cluster.cjs`
> به‌طور پیش‌فرض `min(هسته‌ها، ۶)` ورکر از `server.js` fork می‌کند تا ظرفیت درخواست
> بالا برود (پروفایل: ~۱۳–۲۲ms CPU به‌ازای هر درخواست runtime، DB بی‌کار).
> سقف استخر DB هر ورکر خودکار از بودجهٔ کل (۴۸ اتصال اصلی + ۲۴ اتصال RLS) تقسیم
> می‌شود تا مجموع از `max_connections` نگذرد.

```bash
# تأیید بالا آمدن کل ورکرها و سهم استخر هر ورکر
docker logs afagh_app 2>&1 | grep -m1 '\[cluster\]'
# انتظار (۸ هسته): workers=6 cpus=8 dbPool=8 rlsPool=4

# تعداد ورکرهای زنده (هر ورکر یک فرزند از PID 1 است)
docker exec afagh_app sh -c 'ls /proc | grep -E "^[0-9]+$" | wc -l'
```

**Smoke (باید دقیقاً همین‌ها را بزنید):**

```bash
curl -sS -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:8080/api/health
curl -sS -o /dev/null -w 'login=%{http_code}\n'  http://127.0.0.1:8080/login

# heartbeat بدون احراز هویت → 401
curl -sS -o /tmp/hb.out -w 'heartbeat_unauth=%{http_code}\n' \
  -X POST http://127.0.0.1:8080/api/exam/attempt/1/heartbeat; cat /tmp/hb.out

# cron پاک‌سازی آرشیوها بدون کلید → 401
curl -sS -o /tmp/purge.out -w 'purge_unauth=%{http_code}\n' \
  -X POST http://127.0.0.1:8080/api/cron/purge-archives; cat /tmp/purge.out

# کانفیگ SEB بدون نشست → 401/403 (نه 200 و نه 500)
curl -sS -o /tmp/seb.out -w 'seb_config_unauth=%{http_code}\n' \
  "http://127.0.0.1:8080/api/exam/seb-config?exam=1"; cat /tmp/seb.out
```

**معیار پذیرش:** `migrator exitCode=0`، `app` healthy، `health=200`، `heartbeat_unauth=401`،
`purge_unauth=401`، `seb_config_unauth=401/403`.

> پس از هر ری‌استارت، health ممکن است چند ثانیهٔ اول 503 بدهد (Redis/MinIO هنوز healthy نشده‌اند)؛
> تا ۳۰ ثانیه retry کنید و فقط 200 پایدار را قبول کنید.

---

## ۳) دودِ SEB — پیش از اولین آزمون رسمی

> مرجع کامل: `docs/online-exam-proctoring.md` بخش ۸.

```bash
grep -q '^AFAGH_SEB_SECRET=' /root/afagh/.env || echo "⚠ AFAGH_SEB_SECRET را ست کنید (۴۸+ کاراکتر تصادفی)"
# نمونه ساخت: openssl rand -hex 32
```

چک‌لیست دستی (آزمون آزمایشی `STRICT`، ۱ سؤال، ۱ دانشجوی ثبت‌نام‌شده):

1. دانلود `.seb` از `/student/online-exams/<examId>/check` و باز کردن در SEB (نسخه ۳٫۵+).
2. داخل SEB ورود و شروع → پاسخ بدهید و «ذخیره شد ✓» را ببینید.
3. همان صفحه را در Chrome باز کنید → باید **403** بگیرید و در داشبورد `SEB_MISMATCH` دیده شود.
4. Alt+Tab / خروج از تمام‌صفحه → رخداد `TAB_BLUR`/`FULLSCREEN_EXIT` در مانیتور.
5. «گذرواژهٔ خروج» را در داشبورد بچرخانید و با آن از SEB خارج شوید.
6. پس از ~۲ دقیقه عکس وب‌کم در داشبورد دیده شود.
7. ۳۰ ثانیه بدون تعامل صبر کنید → دانشجو همچنان «آنلاین» بماند (ضربان ~۲۵ث؛ پنجرهٔ آنلاین ۴۵ث).

**گیت:** اگر مرحلهٔ ۲ شکست خورد: نسخهٔ SEB قدیمی/باز شدن با Edit Config است؛ نسخه را ارتقا و کانفیگ را دوباره صادر کنید.

---

## ۴) بار ۲۰۰۰ نفره (Load) — فقط روی محیط ایزوله/لوکال سرور

> محافظ اسکریپت روی میزبان production (`b.afagh.ac.ir` / `100.70.187.120`) بدون `ALLOW_PROD_LOAD=1` نمی‌گذارد.
> اسکریپت seed/run باید در **یک محیط با فایل‌سیستم مشترک** اجرا شوند (هر دو روی هاست، یا هر دو در یک کانتینر با mount یکسان).

```bash
cd /root/afagh
IP=$(docker inspect afagh_pg --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
set -a; . ./.env; set +a
export DATABASE_URL="postgres://afagh:${POSTGRES_PASSWORD}@${IP}:5432/afagh_db"

cd afagh-next

# ۱) پاک‌سازی اجرای قبلی (بی‌خطر اگر چیزی نباشد)
node scripts/online-exam-load-seed.mjs --cleanup

# ۲) seed: ۲۰۰۰ دانشجو + آزمون منتشرشده + نشست‌های خام
node scripts/online-exam-load-seed.mjs --students=2000 --reset

# ۳) اجرا (keep-alive؛ بدون agent:false)
ulimit -n 65536
LOAD_URL=http://127.0.0.1:8080 \
LOAD_STUDENTS=2000 LOAD_RAMP_SEC=120 LOAD_MINUTES=5 \
LOAD_SAVE_SEC=20 LOAD_HB_SEC=25 \
LOAD_OUT=/tmp/online-exam-load.json \
node scripts/online-exam-load-run.mjs
```

**دروازه‌های پذیرش (همه باید سبز):**

- `p95 < 300ms` (کل درخواست‌ها)
- `error rate <= 1%`
- `count >= 1000`
- «بدون توقف اضطراری» (circuit abort = نرخ خطای >۲۵٪ در ۳۰۰ درخواست اول)

```bash
# نتیجه و دروازه‌ها (exit code 0 = قبول)
cat /tmp/online-exam-load.json

# پاک‌سازی دادهٔ بار (DB) و فایل‌های موقت
cd /root/afagh/afagh-next
node scripts/online-exam-load-seed.mjs --cleanup
rm -f /tmp/online-exam-load-sessions.json /tmp/online-exam-load.json
echo "load artifacts cleaned"
```

### ۴٫۱) اگر دروازه رد شد — عیب‌یابی ظرفیت

۱. **آیا گلوگاه خود سرور است یا پروکسی/شبکه؟** مقصد را مستقیم به IP کانتینر ببرید (بدون docker-proxy):

```bash
APPIP=$(docker inspect afagh_app --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
echo "app direct=$APPIP:8080"
# یک اجرای کوتاه ۵۰۰ نفره:
LOAD_URL=http://$APPIP:8080 LOAD_STUDENTS=500 LOAD_RAMP_SEC=30 LOAD_MINUTES=1 \
LOAD_OUT=/tmp/load-500-direct.json node scripts/online-exam-load-run.mjs
```

اگر مستقیم بسیار بهتر شد، `userland-proxy` داکر (که روی `127.0.0.1:8080` شنود می‌کند) گلوگاه است؛
راه‌حل: `{"userland-proxy": false}` در `/etc/docker/daemon.json` + `systemctl restart docker`
(با هماهنگی، چون همهٔ کانتینرها ری‌استارت می‌شوند)، یا قرار دادن اپ روی `network_mode: host` پشت Caddy.

۲. **منابع و FD:** `docker stats --no-stream`، `docker exec afagh_app sh -c 'cat /proc/1/limits | grep -i files'`
(باید بالا باشد؛ PID1 معمولاً ۵۲۴k دارد حتی اگر `ulimit` شل ۱۰۲۴ باشد).

۳. **دیتابیس:** `docker exec afagh_pg psql -U afagh -d afagh_db -tAc "select state,count(*) from pg_stat_activity group by 1;"`
و `show max_connections;` — با cluster ۸ ورکر: استخر اصلی ۸ و RLS ۳ برای هر ورکر (مجموع ≤ ۸۸ از ۱۰۰).
   اگر ورکرها را تغییر دادید، بودجهٔ اتصال را بازمحاسبه کنید (`[cluster] primary ... dbPool=` در `docker logs afagh_app`).

۴. **اپ:** `docker logs afagh_app --tail=100` را برای `timeout`/`ECONNRESET`/`OOM` ببینید.
   تعداد تکرار `csrf_no_origin_mutating` در بار طبیعی است (Origin ندارد) و خطا نیست.

> **نتیجهٔ نهایی (۲۰۲۶-۱۲-۱۴، cluster ۸ ورکر):** ۴۸٬۰۰۰ درخواست، **۰ خطا**،
> p95=۱۷۲ms (answer ۱۶۰ms · heartbeat ۱۴۹ms · state ۱۳۰ms · submit ۲۱۳ms · start ۴۱۶ms فقط در ramp)،
> p50=۶۸ms، p99=۲۹۰ms، rps≈۱۱۴ پایدار — **دروازه سبز شد**.
>
> سه اهرمِ مؤثر (به ترتیب اثر):
> ۱) **کش‌های in-process** (نشست TTL=۱۵ث، پروندهٔ دانشجو ۵دقیقه، تنظیمات غیرتغییرپذیر آزمون ۱۰دقیقه) —
>    کوئری چهارتاییِ نشست و joinهای defs/offerings از هر درخواست داغ حذف شد.
> ۲) **کاهش رفت‌وبرگشت DB**: `saveAnswer` از ۵ به ۲ (select تک‌جدولی + CTE دو-UPDATE)،
>    مسیر answer با پاس‌دادن تلاشِ پیش‌خوانده به ۲، heartbeat در ۲.
> ۳) **سناریوی ضربان**: کلاینت ۴۰ث و پنجرهٔ حضور سرور ۶۰ث (به‌جای ۲۵/۴۵) — بار نهایی ~۳۰٪ کمتر
>    بدون تغییر رفتاری برای دانشجو.
>
> ⚠ اگر Redis در دسترس نباشد، fallback محدودیت‌نرخ in-memory است و **per-worker** می‌شود
> (سقف مؤثر ×۸) — در آزمون واقعی Redis را سالم نگه دارید.
>
> ⚠ کش نشست per-worker با TTL=۱۵ث است؛ خروج/ابطال نشست در ورکرهای دیگر حداکثر ۱۵ثانیه تأخیر دارد.

---

## ۵) حین آزمون (پایش زنده)

```bash
cd /root/afagh
docker compose ps
curl -sS -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:8080/api/health
docker compose exec -T postgres pg_isready -U afagh -d afagh_db

docker compose logs --tail=100 --since=10m app | grep -iE 'error|critical|fail|timeout' || echo "app clean"
docker compose logs --tail=100 --since=30m scheduler | grep -iE 'CRITICAL|ALERT|exam-webcam-purge' || echo "scheduler clean"

docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}' afagh_app afagh_pg afagh_redis

# ضربان تلاش‌ها (آستانهٔ آنلاین داشبورد < ۴۵ ثانیه)
docker compose exec -T postgres psql -U afagh -d afagh_db -tAc "
SELECT count(*) FILTER (WHERE status='IN_PROGRESS') AS in_progress,
       count(*) FILTER (WHERE \"lastHeartbeatAt\" > now() - interval '45 seconds') AS heartbeat_fresh_lt45s,
       max(\"lastHeartbeatAt\") AS last_heartbeat
FROM online_exam_attempts
WHERE \"startedAt\" > now() - interval '6 hours';"

# رخدادهای SEB/تقلب ۳۰ دقیقهٔ اخیر
docker compose exec -T postgres psql -U afagh -d afagh_db -tAc "
SELECT type, count(*) FROM online_exam_events
WHERE at > now() - interval '30 minutes'
GROUP BY type ORDER BY 2 DESC LIMIT 10;"
```

**آستانه‌های اقدام:**

- `heartbeat_fresh` برای دانشجوی فعال باید < 45s بماند؛ اگر افت کرد: لاگ app، شبکه، و بار CPU را ببینید.
- CPU پایدار بالای ۸۰٪ روی `afagh_app`/`afagh_pg` → بررسی کوئری کند/اتصال DB؛ در فشار، ورود پله‌ای را کم کنید.
- هر 5xx یا جهش `SEB_MISMATCH` گسترده → رخداد امنیتی/پیکربندی (بخش ۷).

---

## ۶) پس از آزمون

```bash
cd /root/afagh

# ۱) انتشار نتیجه به حالت گزارش‌فقط (REPORT_ONLY) — از UI استاد/ادمین:
#    /admin/online-exams/<examId>/  (gradeSyncMode باید REPORT_ONLY بماند)

# ۲) خروجی CSV/بایگانی گزارش
#    /admin/online-exams/<examId>/report → خروجی CSV؛ در محل امن نگه دارید.

# ۳) پاک‌سازی تصاویر وب‌کم (نگهداری ۳۰ روز، خودکار؛ اجرای دستی در صورت نیاز)
set -a; . ./.env; set +a
curl -sS -X POST -H "x-cron-secret: ${EXAM_WEBCAM_CRON_SECRET:-$CRON_SECRET}" \
  http://127.0.0.1:8080/api/cron/exam-webcam-purge
# انتظار: {"ok":true,"scanned":...,"removed":...,"failed":0,...}

# ۴) حذف دادهٔ بار-آزمایی (اگر روی این محیط اجرا شده)
IP=$(docker inspect afagh_pg --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
set -a; . ./.env; set +a
export DATABASE_URL="postgres://afagh:${POSTGRES_PASSWORD}@${IP}:5432/afagh_db"
cd afagh-next
node scripts/online-exam-load-seed.mjs --cleanup
rm -f /tmp/online-exam-load-sessions.json /tmp/online-exam-load.json

# ۵) پشتیبان پس از آزمون
cd /root/afagh
docker compose run --rm --no-deps -e AFAGH_BACKUP_DIR=/backups migrator node scripts/backup-db.mjs
```

---

## ۷) Rollback / حادثه

```bash
cd /root/afagh
docker compose logs --tail=200 app
docker compose logs --tail=200 migrator

# بازگشت کد/ایمیج به کامیت قبلی
PREV=<commit-sha>
git reset --hard "$PREV"
docker compose up -d --build
```

**قواعد حادثه:**

- قطع دسترسی/۵xx گسترده: اول سلامت DB/Redis (`pg_isready`, `redis ping`)؛ سپس `restart app`؛ اگر ادامه داشت rollback کد.
- نشتی کلید/راز: چرخش `AFAGH_SEB_SECRET` (کانفیگ‌های SEB قدیمی نامعتبر می‌شوند — دانشجو باید دوباره دانلود کند) + چرخش رازهای افشا شده طبق `docs/SECRETS-ROTATION-PROCEDURE.md`؛ ثبت در `docs/INCIDENT-RESPONSE-RUNBOOK.md`.
- شکایت از تقلب: از داشبورد مانیتور (گزارش تخلف/ابطال/تمدید) استفاده کنید؛ اقدام‌ها ممیزی می‌شوند. تلاش `PUBLISHED` را ابطال نکنید مگر پس از لغو انتشار.

---

## ۸) چک‌لیست نهایی

- [ ] `typecheck` + `npm test` + `online-exam-university-test` سبز
- [ ] `hardening.mjs` و `rls-test.mjs` سبز (RLS 123/123، 0 ناموفق)
- [ ] `AFAGH_SEB_SECRET` روی production ست شده
- [ ] استقرار: `migrator exitCode=0`، `app` healthy
- [ ] Smoke: `health`=200، `/login`=200، heartbeat unauth=401، purge-archives unauth=401، seb-config unauth=401/403
- [ ] دود SEB واقعی انجام و تأیید شد
- [ ] بار ۲۰۰۰: p95<300ms، error<=1%، count>=1000، بدون circuit abort؛ دادهٔ بار پاک شد
- [ ] حین آزمون: heartbeat <45s، CPU اپ/DB پایدار، بدون 5xx/ALERT
- [ ] پس از آزمون: نتیجه منتشر (REPORT_ONLY)، CSV بایگانی، purge وب‌کم OK، پشتیبان گرفته شد

---

## مرز universityId (راستی‌آزمایی)

> مرز دانشگاه **لایهٔ برنامه** است (نه RLS). RLS نقش/مالکیت‌محور است؛ سبز بودن ۱۲۳/۱۲۳ = پوشش جدول‌ها، نه مرز دانشگاه.

**قواعد کلیدی:**

- منبع: `students.universityId` و `online_exam_defs.universityId` (هنگام ساخت از `course_offerings.universityId` کپی می‌شود).
- fallback: `resolveExamUniversityId` → اول `exam.universityId`، اگر NULL بود `offering.universityId`.
- سیاست NULL: `universityMismatch` فقط وقتی رد می‌کند که **هر دو طرف** غیر NULL و متفاوت باشند.
- بانک سؤال: آیتم `NULL` = مشترک/قدیمی و مجاز؛ آیتم دانشگاه دیگر قابل انتخاب/اتصال نیست.

**چک دستی (قبل از آزمون رسمی):**

1. با دانشجوی دانشگاه A وارد شوید → آزمون ارائهٔ دانشگاه B نباید در `/student/online-exams` دیده شود؛ شروع/وضعیت/صدور `.seb` آن باید رد شود.
2. آزمونی که `exam.universityId` NULL ولی ارائه‌اش متعلق به B است → دانشجوی A نباید ببیند/شروع کند (fallback به دانشگاه ارائه).
3. `student.universityId = NULL` یا آزمون بدون دانشگاه قابل‌تشخیص → نباید به‌اشتباه مسدود شود.
4. ادمین/آموزش: فهرست آزمون‌ها، ساخت/کپی، انتخاب ارائهٔ مقصد، و انتخاب سؤال از بانک فقط در دامنهٔ دانشگاه مجاز؛ ادمین پلتفرمی با `users.universityId=NULL` نامحدود است.
5. تلاش متقاطع قدیمی (attempt از دانشگاه دیگر) در `checkRunAccess` با `UNIVERSITY_MISMATCH` بسته شود.

```bash
# شمارش آزمون‌های بدون universityId (NULL به‌تنهایی خطا نیست)
docker compose exec -T postgres psql -U afagh -d afagh_db -tAc \
  "SELECT count(*) FROM online_exam_defs WHERE \"universityId\" IS NULL;"
```
