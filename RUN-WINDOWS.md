# اجرای روی ویندوز — `afagh.cmd`

روی **`afagh.cmd`** دابل‌کلیک کنید. اسکریپت کل پشته را با Docker Compose بالا می‌آورد
(PostgreSQL + Redis + MinIO + migrator Go + backend-go + frontend-react) و سامانه روی
**http://127.0.0.1:8090/app/** در دسترس است.

پیش‌نیاز: Docker Desktop در حال اجرا. بار اول `.env` از روی `.env.prod.example` ساخته
می‌شود؛ رمزهای `CHANGE_ME` را عوض کنید و دوباره اجرا کنید.

| کار | دستور |
|---|---|
| شروع | `afagh.cmd` یا `.\start.ps1` |
| توقف (داده حفظ می‌شود) | `.\stop-docker.ps1` |
| توقف + حذف داده | `.\stop-docker.ps1 -RemoveData` |
| به‌روزرسانی از گیت + بیلد | `.\update.ps1` |
| ساخت مدیر اولیه | `docker compose run --rm --no-deps migrator create-admin --show` |
| وضعیت | `docker compose ps` |

حساب دمو با رمز ثابت وجود ندارد؛ مدیر اولیه با دستور بالا ساخته می‌شود
(رمز تصادفی، تغییر اجباری در اولین ورود).
