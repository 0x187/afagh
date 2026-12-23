# syntax=docker/dockerfile:1
# ════════════════════════════════════════════════════════════════════
#  ایمیج پروداکشن کالبد آفاق (Next.js standalone) — لیسن روی پورت ۸۰۸۰
#  ساخت:  docker build -t afagh-app ./afagh-next
#
#  روی سرورهای کم‌حافظه (بیلد با «exit code: 137» یا «Killed» می‌میرد = OOM):
#      ۱) swap بسازید:  sudo bash scripts/ensure-build-memory.sh
#      ۲) هیپ را کم کنید:  docker compose build --build-arg NODE_MAX_OLD_SPACE=1536
#         (یا در .env:  NODE_MAX_OLD_SPACE=1536)
#  اندازه‌گیری واقعی بیلد این پروژه: اوج ۴۱۲MB هیپ، ۲۲ ثانیه روی ۲ هسته.
#  پس سقف ۳۰۷۲ فقط روی سرورهای بزرگ لازم است و روی سرور ۲ گیگی باعث OOM می‌شود.
# ════════════════════════════════════════════════════════════════════
FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ── وابستگی‌ها ──
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --omit=optional

# ── مهاجرت/سخت‌سازی دیتابیس ──
# نیازی به بیلد Next ندارد؛ فقط drizzle-kit (devDependency) و اسکریپت‌ها.
# postgresql-client برای پشتیبان پیش از استقرار (backup-db.mjs) نصب می‌شود.
FROM base AS migrator
# AFAGH_REQUIRE_BACKUP=1 → نبودِ pg_dump در این ایمیج = توقف استقرار (fail-closed).
# (نصب کلاینت با `|| true` پوشانده شده تا بیلد نشکند؛ این گیتِ ران‌تایم جلوی
# «مهاجرتِ بدون پشتیبانِ بی‌صدا» را می‌گیرد — backup-db.mjs.)
ENV NODE_ENV=production \
    AFAGH_REQUIRE_BACKUP=1
# ⚠️ نسخهٔ pg_dump باید ≥ نسخهٔ سرور باشد.
#    Debian bookworm فقط postgresql-client-15 دارد ولی سرویس postgres در
#    docker-compose نسخهٔ ۱۶ است؛ pg_dump 15 با «server version mismatch»
#    شکست می‌خورد و چون پشتیبان‌گیری نخستین گام migrator است، کل استقرار با
#    exit 1 متوقف می‌شد (بدون آنکه هیچ‌کدام از پچ‌ها اجرا شود).
#    پس کلاینت ۱۶ را از مخزن رسمی PGDG نصب می‌کنیم.
# کلید امضای مخزن PGDG هرگز «کورکورانه» پذیرفته نمی‌شود: اثر انگشت (fpr) کلیدِ
# دانلودشده با اثر انگشت رسمی (B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8) مقایسه
# می‌شود و فقط در صورت تطابقِ کامل، مخزن ثبت و postgresql-client-16 نصب می‌گردد.
# اگر دانلود/تأییدِ کلید یا نصب از PGDG در هر مرحله شکست بخورد (مثلاً بیلد
# آفلاین/محدود)، به‌شکل کنترل‌شده به کلاینت توزیع برمی‌گردیم تا بیلد نشکند؛
# اما «مهاجرتِ بدون پشتیبانِ بی‌صدا» رخ نمی‌دهد، چون گیتِ ران‌تایم
# AFAGH_REQUIRE_BACKUP=1 با نبودِ pg_dump استقرار را fail-closed متوقف می‌کند
# (backup-db.mjs).
# 🔜 پیگیری (known follow-up): این استیج عمداً USER غیر-root ندارد، چون باید روی
#    ولوم‌های root-owned یعنی /backups و /secrets بنویسد؛ افزودن کاربر غیر-root
#    نیازمند بازطراحی مالکیت/دسترسی این ولوم‌هاست.
RUN set -eux; \
    apt-get update || true; \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg || true; \
    pgdg_ok=0; \
    if install -d /usr/share/postgresql-common/pgdg \
      && curl -fsSL --retry 3 --max-time 30 \
           https://www.postgresql.org/media/keys/ACCC4CF8.asc \
           -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
      && gpg --with-colons --import-options show-only --import \
           /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
         | awk -F: '$1 == "fpr" {print $10}' \
         | grep -qx B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8; then \
      echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
           > /etc/apt/sources.list.d/pgdg.list; \
      if apt-get update \
         && apt-get install -y --no-install-recommends postgresql-client-16; then \
        pgdg_ok=1; \
      fi; \
    fi; \
    if [ "$pgdg_ok" -ne 1 ]; then \
      echo '⚠ کلید PGDG تأیید نشد یا نصب از PGDG ناموفق بود — بازگشت کنترل‌شده به postgresql-client توزیع.' >&2; \
      rm -f /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc /etc/apt/sources.list.d/pgdg.list; \
      apt-get update || true; \
      apt-get install -y --no-install-recommends postgresql-client || true; \
    fi; \
    rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# ترتیب (P0-2 و P0-3 — بازبینی پروداکشن):
#   مهاجرت نسخه‌دار (که نخستین کارش پشتیبان fail-closed است) → پچ‌ها → دادهٔ پایه
#   → سید کدهای سهام (وابسته به دانشکده‌های seed-base) → سخت‌سازی و RLS → راستی‌آزمایی پشتیبان.
# چرا نه `drizzle-kit push --force`؟ push «اسکیمای فعلی کد» را روی دیتابیس می‌ریزد:
#   · غیرتعیینی و غیرقابل audit است (برای ERP مالی/آموزشی قابل قبول نیست)؛
#   · می‌تواند ستون/ایندکسی را که در schema.ts نیامده حذف کند؛
#   · با همان مسیری که CI تست می‌کند فرق داشت. از این دور، پروداکشن دقیقاً همان
#   scripts/migrate-db.mjs را می‌زند که CI می‌زند (drizzle/*.sql با دفتر مهاجرت).
# اگر هر مرحله شکست بخورد، exit-code غیرصفر → اپ (depends_on مخصوص) استارت نمی‌شود.
CMD ["sh", "-c", "set -e; \
  echo '=== گام ۱/۶: پشتیبان + مهاجرت نسخه‌دار (drizzle/*.sql) ==='; node scripts/migrate-db.mjs; \
  echo '=== گام ۲/۶: پچ‌های اسکیما ==='; node scripts/apply-patches.mjs; \
  echo '=== گام ۳/۶: دادهٔ پایه ==='; node scripts/seed-base.mjs; \
  echo '=== گام ۴/۶: سید کدهای سهام (بعد از دانشکده‌ها — وگرنه saham_institute_codes_facultyId_fkey می‌شکند) ==='; node scripts/seed-saham-codes.mjs; \
  echo '=== گام ۵/۶: سخت‌سازی و RLS ==='; node scripts/hardening.mjs; \
  echo '=== گام ۶/۶: راستی‌آزمایی پشتیبان ==='; node scripts/verify-backup.mjs || echo '⚠ راستی‌آزمایی پشتیبان غیربحرانی — ادامه…'; \
  echo '=== ✅ migrator با موفقیت تمام شد ==='"]

# ── بیلد ──
# NEXT_PUBLIC_AFAGH_DEMO_LOCK=1 در build تزریق می‌شود: Next این متغیر را در
# باندل جای‌گذاری می‌کند → «کد دمو در بیلد تولید اساساً غیرفعال است» (بازبینی بند ۵)،
# نه صرفاً با ENV قابل خاموش‌کردن.
FROM base AS builder
ARG NODE_MAX_OLD_SPACE=2048
# آرگومان‌های اضافهٔ «next build» — مثلاً «--webpack» اگر Turbopack روی سرور
# شما حافظهٔ زیادی گرفت:  docker compose build --build-arg NEXT_BUILD_ARGS=--webpack
ARG NEXT_BUILD_ARGS=""
# P0-4: حساب‌های دمو (رمز شناخته‌شدهٔ ۱۲۳۴۵۶) فقط در ایمیجی زنده می‌شوند که
# صریحاً بخواهیم:  docker build --build-arg AFAGH_DEMO_LOCK=0 …
# پیش‌فرض = قفل (کد دمو در بیلد تولید اساساً غیرفعال است).
ARG AFAGH_DEMO_LOCK=1
# RUM/CWV (مرحلهٔ ۴): NEXT_PUBLIC_* توسط Next در باندل جایگذاری میشود، پس
# فعالسازی باید در زمان build باشد. پیشفرض 0 = هیچ سنجهای جمع نمیشود؛
# با 1، جمعآورنده فقط route/lcp/cls/inp/mobile/ts را بیصدا به /api/perf میفرستد.
ARG NEXT_PUBLIC_RUM_ENABLED=0
ENV NODE_ENV=production \
    NEXT_PUBLIC_AFAGH_DEMO_LOCK=${AFAGH_DEMO_LOCK} \
    NEXT_PUBLIC_RUM_ENABLED=${NEXT_PUBLIC_RUM_ENABLED} \
    NODE_OPTIONS=--max-old-space-size=${NODE_MAX_OLD_SPACE} \
    NEXT_SKIP_TYPE_CHECK=1 \
    AFAGH_STANDALONE=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# تایپ‌چک داخل ایمیج اجرا نمی‌شود (حافظه‌بر است و در CI/توسعه با npm run typecheck انجام می‌شود)
RUN npm run build ${NEXT_BUILD_ARGS}

# ── اجرا ──
FROM base AS runner
ENV NODE_ENV=production \
    PORT=8080 \
    HOSTNAME=0.0.0.0
RUN groupadd --gid 1001 nodejs && useradd --uid 1001 --gid nodejs --create-home nextjs
RUN mkdir -p /app/public/uploads && chown nextjs:nodejs /app/public/uploads
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
RUN chown -R nextjs:nodejs /app/public/uploads
# راه‌انداز چند-پروسه‌ای (cluster): یک event loop تک‌رشته‌ای برای ۲۰۰۰ دانشجوی
# هم‌زمان کافی نیست؛ این فایل چند ورکر server.js را fork می‌کند.
COPY --chown=nextjs:nodejs server-cluster.cjs /app/server-cluster.cjs
COPY --chown=nextjs:nodejs docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh
USER nextjs
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:8080/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/docker-entrypoint.sh"]
