# ════════════════════════════════════════════════════════════════════
#  میان‌بُرهای استقرار سامانه آفاق —  make help
# ════════════════════════════════════════════════════════════════════
SHELL := /bin/bash
DC    := docker compose
HTTPS := -f docker-compose.yml -f docker-compose.https.yml
STAMP := $(shell date +%Y-%m-%d_%H-%M)

.DEFAULT_GOAL := help
.PHONY: help up up-https build build-lowmem rebuild down stop restart logs logs-all ps health \
        migrate backup verify-backup drill copy-backups-to-host backup-offsite restore restore-dump admin \
        psql redis-cli shell update fresh clean env check-env swap mem

help: ## نمایش همین راهنما
	@echo ""
	@echo "  سامانه جامع آفاق — دستورهای آماده"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'
	@echo ""

env: ## ساخت فایل .env از روی نمونه (در صورت نبود)
	@test -f .env || (cp .env.prod.example .env && chmod 600 .env && echo "✓ فایل .env ساخته شد — رمزها را عوض کنید")
	@test -f .env && echo "✓ .env موجود است"
	@echo "⚠ سه سکرت POSTGRES_PASSWORD / AFAGH_APP_DB_PASSWORD / MINIO_ROOT_PASSWORD را از CHANGE_ME_* به مقادیر تصادفی تغییر دهید"

# P0-1: fail-fast روی سکرت‌های ناامن پیش از بالا آوردن سامانه.
# سیاست از یک جای واحد خوانده می‌شود: backend-go/internal/migrator (secretpolicy.go)
# (طول حداقل، مقدار نمونه، پیش‌فرض‌های ضعیفِ شناخته‌شده). گیت CI هم همین را می‌زند.
# توسعهٔ محلی: ALLOW_WEAK_SECRETS=1 make up
check-env: env ## بررسی سکرت‌های .env (سیاست پروداکشن — fail-fast)
	@$(DC) run --rm --no-deps migrator check-env


up: check-env ## بالا آوردن کل سامانه (بیلد در صورت نیاز)
	$(DC) up -d --build
	@echo "✓ سامانه روی http://localhost:$${BACKEND_GO_PORT:-8090}/app/ در حال اجراست (bind: $${BACKEND_GO_BIND:-127.0.0.1})"

up-https: check-env ## اجرا پشت Caddy با HTTPS خودکار (نیازمند DOMAIN در .env)
	$(DC) $(HTTPS) up -d --build

build: ## فقط ساخت ایمیج‌ها
	$(DC) build

mem: ## گزارش حافظه/swap سرور + سقف هیپ پیشنهادی بیلد (بدون تغییر سیستم)
	bash scripts/ensure-build-memory.sh --dry-run

swap: ## ساخت swap برای بیلد روی سرور کم‌حافظه (رفع «exit code: 137»)
	sudo bash scripts/ensure-build-memory.sh

build-lowmem: ## بیلد کم‌حافظه (Go-only؛ بیلد سبک است)
	$(DC) build

rebuild: ## ساخت ایمیج‌ها بدون کش و اجرای مجدد
	$(DC) build --no-cache
	$(DC) up -d

down: ## توقف و حذف کانتینرها (داده حفظ می‌شود)
	$(DC) down

stop: ## خاموش کردن موقت سرویس‌ها
	$(DC) stop

restart: ## ری‌استارت سرویس وب
	$(DC) restart backend-go

logs: ## لاگ زندهٔ سرویس وب
	$(DC) logs -f --tail=100 backend-go

logs-all: ## لاگ زندهٔ همهٔ سرویس‌ها
	$(DC) logs -f --tail=50

ps: ## وضعیت سرویس‌ها
	$(DC) ps

health: ## بررسی سلامت سامانه
	@$(DC) ps
	@echo -n "  HTTP /api/v2/health → "; curl -s -o /dev/null -w "%{http_code}\n" http://$${BACKEND_GO_BIND:-127.0.0.1}:$${BACKEND_GO_PORT:-8090}/api/v2/health

migrate: ## اجرای دوبارهٔ مهاجرت دیتابیس (بعد از تغییر schema) + تازه‌سازی کلیدهای scheduler
	$(DC) run --rm migrator
	$(DC) restart scheduler

backup: ## پشتیبان فشرده + امضای sha256 + کپی خودکار به میزبان/خارج از سرور
	$(DC) run --rm --no-deps -e AFAGH_BACKUP_DIR=/backups -e AFAGH_BACKUP_KEEP=$${AFAGH_BACKUP_KEEP:-14} migrator backup
	@$(MAKE) --no-print-directory backup-offsite

verify-backup: ## راستی‌آزمایی آخرین پشتیبان (sha256 + pg_restore --list)
	$(DC) run --rm --no-deps -e AFAGH_BACKUP_DIR=/backups migrator verify-backup

drill: ## DR drill: بازگردانی پشتیبان در دیتابیس موقت + مقایسهٔ ردیف‌ها و RLS
	$(DC) run --rm --no-deps -e AFAGH_BACKUP_DIR=/backups migrator verify-backup --restore-db afagh_drill

copy-backups-to-host: ## کپی پشتیبان‌ها از volume به دیسک میزبان (برای NAS/آفلاین)
	@mkdir -p $${DEST:-backups}
	@bash -o pipefail -c '$(DC) run --rm --no-deps migrator sh -c "cd /backups && tar cf - ." | tar xf - -C $${DEST:-backups}'
	@test -n "$$(ls -A $${DEST:-backups})" || (echo "❌ مقصد $${DEST:-backups} خالی است — کپی پشتیبان ناموفق بود" ; exit 1)
	@echo "✓ پشتیبان‌ها در $${DEST:-backups}/ (حداقل یکی را بیرون از سرور نگه دارید)"

backup-offsite: copy-backups-to-host ## کپی به میزبان + rsync/scp به OFFSITE_SSH (OFFSITE_REQUIRED=1 = fail-fast)
	@if [ -n "$${OFFSITE_SSH:-}" ]; then \
	  echo "→ همگام‌سازی پشتیبان به $${OFFSITE_SSH} …"; \
	  if command -v rsync >/dev/null 2>&1; then \
	    rsync -az "$${DEST:-backups}/" "$${OFFSITE_SSH}/"; \
	  else \
	    scp -r "$${DEST:-backups}/." "$${OFFSITE_SSH}/"; \
	  fi; \
	  rc=$$?; \
	  if [ "$$rc" -ne 0 ]; then \
	    if [ "$${OFFSITE_REQUIRED:-0}" = "1" ]; then \
	      echo "❌ همگام‌سازی خارج از سرور شکست خورد (OFFSITE_REQUIRED=1) — پشتیبان خارجی تازه نشد" ; exit 1; \
	    else \
	      echo "⚠ همگام‌سازی خارج از سرور شکست خورد (غیربحرانی؛ با OFFSITE_REQUIRED=1 fail-fast می‌شود)" ; \
	    fi; \
	  else \
	    echo "✓ پشتیبان خارج از سرور به $${OFFSITE_SSH} همگام شد" ; \
	  fi; \
	else \
	  echo "✓ OFFSITE_SSH تنظیم نشده — فقط کپی محلی در $${DEST:-backups}/ (برای DR خارج از سرور OFFSITE_SSH=user@host:/path بگذارید)"; \
	fi

restore: ## بازگردانی پشتیبانِ plain SQL:  make restore FILE=backups/afagh_....sql
	@test -n "$(FILE)" || (echo "استفاده: make restore FILE=backups/afagh_....sql" ; exit 1)
	$(DC) exec -T postgres psql -v ON_ERROR_STOP=1 -U afagh -d afagh_db < $(FILE)
	@echo "✓ بازگردانی انجام شد — پس از آن make verify-backup و ری‌استارت backend-go را بزنید"

restore-dump: ## بازگردانی پشتیبان فشرده (dump):  make restore-dump FILE=backups/afagh_....dump
	@test -n "$(FILE)" || (echo "استفاده: make restore-dump FILE=backups/afagh_....dump" ; exit 1)
	cat $(FILE) | $(DC) exec -T postgres pg_restore -U afagh -d afagh_db --clean --if-exists --no-owner
	@echo "✓ بازگردانی dump انجام شد"

admin: ## ساخت/چرخش حساب مدیر اولیه (رمز تصادفی + تغییر اجباری در اولین ورود)
	$(DC) run --rm --no-deps -e AFAGH_CREDENTIAL_FILE=/backups/.afagh-admin-credential migrator create-admin --show

psql: ## کنسول تعاملی PostgreSQL
	$(DC) exec postgres psql -U afagh -d afagh_db

redis-cli: ## کنسول تعاملی Redis (با رمزِ REDIS_PASSWORD داخل کانتینر)
	$(DC) exec redis sh -c 'redis-cli -a "$$REDIS_PASSWORD" --no-auth-warning'

shell: ## ورود به کانتینر سرویس وب
	$(DC) exec backend-go sh

update: ## گرفتن آخرین کد، بیلد مجدد و ری‌استارت
	git pull --ff-only
	$(DC) build
	$(DC) up -d
	@echo "✓ به‌روزرسانی انجام شد"

fresh: ## ⚠️ حذف کامل کانتینرها و داده و نصب از صفر
	$(DC) down -v
	$(DC) up -d --build

clean: ## پاک‌سازی ایمیج‌ها و کش بلااستفادهٔ داکر
	docker image prune -f
	docker builder prune -f
