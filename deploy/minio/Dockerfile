# ════════════════════════════════════════════════════════════════════════
#  MinIO — ایمیج ارتقایافته از سورس رسمی (به‌جای ایمیج عمومی حذف‌شده)
#
#  چرا: upstream توزیع عمومی را متوقف کرده است — ریپوی Docker Hub ‏minio/minio
#  حذف (404)، ‏dl.min.io ‏410 Gone، و ریلیزهای GitHub بدون دارایی باینری‌اند.
#  آخرین انتشار رسمی: RELEASE.2025-10-15T17-29-55Z (github.com/minio/minio).
#
#  روش (عین فرمول رسمی upstream، `make docker`): باینری از سورس همان تگ ساخته
#  و روی بیس رسمیِ کش‌شده روی سرور لایه می‌شود. بیس پایین همان دیجست
#  RELEASE.2025-09-07 است که قبلاً روی سرور pull شده (روی ماشین تازه pull‌شدنی نیست؛
#  برای ماشین تازه FROM را با alpine:3.20 و کپی mc جایگزین کنید — README همین پوشه).
#
#  بیلد (روی سرور، از همین پوشه و با باینری ساخته‌شدهٔ `minio` کنار Dockerfile):
#    docker build -t afagh-minio:RELEASE.2025-10-15T17-29-55Z .
#  سپس دیجست ایمیج را در .env سرور پین کنید: MINIO_IMAGE=afagh-minio@sha256:<digest>
# ════════════════════════════════════════════════════════════════════════
FROM minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e

COPY minio /usr/bin/minio
COPY docker-entrypoint.sh /usr/bin/docker-entrypoint.sh
RUN chmod +x /usr/bin/minio /usr/bin/docker-entrypoint.sh

ENTRYPOINT ["/usr/bin/docker-entrypoint.sh"]
VOLUME ["/data"]
CMD ["minio"]
