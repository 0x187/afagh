#!/bin/sh
set -e

# اصلاح دسترسی uploads volume (Docker volume به صورت root ساخته می‌شود)
chown -R nextjs:nodejs /app/public/uploads 2>/dev/null || true

# چند-پروسه‌ای: server-cluster.cjs خودش سرور standalone (server.js) را در
# N ورکر fork می‌کند. تعداد ورکر با AFAGH_WEB_CONCURRENCY تنظیم می‌شود
# (پیش‌فرض: min(هسته‌ها، ۸)). بودجهٔ پیش‌فرض اتصالات DB مجموع کلاستر: ۶۴ استخر
# اصلی + ۲۴ استخر RLS = ۸۸ اتصال. اگر فایل نبود، تک‌پروسه‌ای قبلی اجرا می‌شود.
if [ -f /app/server-cluster.cjs ]; then
  exec node /app/server-cluster.cjs
fi
exec node server.js
