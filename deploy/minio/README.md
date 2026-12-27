# ارتقای MinIO از سورس — وقتی ایمیج عمومی upstream در دسترس نیست

## چرا ایمیج محلی ساخته می‌شود؟

توزیع عمومی MinIO متوقف شده است (بررسی‌شده در ۲۰۲۶-۱۲-۲۷):

- ریپوی Docker Hub ‏`minio/minio` حذف شده (404) — pull تگ‌ها از جمله `latest` روی میرور و مستقیم هر دو ممکن نیست.
- ‏`dl.min.io` برای همهٔ مسیرها `410 Gone` برمی‌گرداند.
- ریلیزهای GitHub ‏(`github.com/minio/minio`) دارایی باینری ندارند (assets=0).

آخرین انتشار رسمی سورس: **`RELEASE.2025-10-15T17-29-55Z`**. بنابراین ارتقا دقیقاً با فرمول رسمی خود upstream (`make docker`: باینری از سورس + همان entrypoint) انجام می‌شود؛ فقط بیس روی آخرین ایمیج رسمیِ کش‌شده روی سرور (`RELEASE.2025-09-07`، دیجست `14cea493…`) لایه می‌شود.

## گام ۱ — ساخت باینری (روی ماشین توسعه، نه سرور تولید)

سرور تولید رم آزاد کافی برای لینک MinIO ندارد؛ کراس‌کامپایل روی ماشین توسعه انجام و باینری با scp منتقل می‌شود:

```bash
# Go 1.24.8 (طبق go.mod همان تگ)
git clone --depth 1 --branch RELEASE.2025-10-15T17-29-55Z https://github.com/minio/minio.git
cd minio
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -tags kqueue -trimpath \
  --ldflags "$(go run buildscripts/gen-ldflags.go)" -o minio .
scp minio <server>:/root/afagh/deploy/minio/minio
```

## گام ۲ — ساخت ایمیج روی سرور

```bash
cd /root/afagh/deploy/minio
docker build -t afagh-minio:RELEASE.2025-10-15T17-29-55Z .
docker images afagh-minio --digests   # دیجست را برای پین در .env بردارید
```

## گام ۳ — تست ایمیج تازه (بدون دست‌زدن به پروداکشن)

```bash
docker run -d --name minio-upgrade-test -p 127.0.0.1:19000:9000 -p 127.0.0.1:19001:9001 \
  -v /tmp/minio-test-data:/data \
  -e MINIO_ROOT_USER=afagh -e MINIO_ROOT_PASSWORD=<test-password-16+> \
  afagh-minio:RELEASE.2025-10-15T17-29-55Z server /data --console-address ":9001"
docker exec minio-upgrade-test minio --version
docker exec minio-upgrade-test mc alias set local http://localhost:9000 afagh <test-password-16+>
docker exec minio-upgrade-test mc mb local/probe && docker exec minio-upgrade-test mc ls local
docker rm -f minio-upgrade-test && rm -rf /tmp/minio-test-data
```

## گام ۴ — استقرار

```bash
# ۱) بکاپ ولوم (توقف کوتاه MinIO؛ حجم فعلی ~۳۰۰MB)
cd /root/afagh && docker compose stop minio
tar czf /root/minio-data-backup-$(date +%F-%H%M).tar.gz -C /var/lib/docker/volumes/afagh_afagh_minio _data

# ۲) پین دیجست تازه در .env سرور (همان الگوی قبلی)
#    MINIO_IMAGE=afagh-minio@sha256:<digest-from-step-2>

# ۳) بالا آوردن و بررسی
docker compose up -d minio
docker ps --filter name=afagh_minio --format '{{.Status}}'   # باید healthy شود
docker exec afagh_minio minio --version
docker logs --tail 20 afagh_minio
```

## بازگشت (Rollback)

دیجست قبلی (`minio/minio@sha256:14cea493…`) روی سرور کش شده است؛ کافی است خط `MINIO_IMAGE` در `.env` به همان برگردد و `docker compose up -d minio` اجرا شود. در صورت خرابی داده، بکاپ گام ۴ برگردانده می‌شود.

## ماشین تازه (بدون کش ایمیج رسمی)

روی سرور تازه بیس `minio/minio@sha256:14cea…` قابل pull نیست. در آن صورت `FROM` در Dockerfile را با `alpine:3.20` جایگزین و باینری `mc` را هم کنار `minio` کپی کنید (healthcheck کامپوز `mc ready local` است)؛ entrypoint نیازی به تغییر ندارد.
