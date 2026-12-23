// Code generated from afagh-next/src/lib/workflow-engine.ts BUILTIN_PROCESSES.
// Verbatim port: titles, fees, form schemas (JSON.stringify form) and steps
// must stay identical to Next so ensureDefaultProcesses sync is a no-op on a
// Next-seeded database. Regenerate from the reference, never hand-edit.
package workflow

const builtinProcessesJSON = `[
 {
  "code": "ENROLLMENT_CERT",
  "title": "گواهی اشتغال به تحصیل رسمی",
  "category": "گواهی و مدارک",
  "description": "صدور آنی و هوشمند گواهی اشتغال به تحصیل با مهر و بارکد رهگیری امنیتی وزارت علوم بدون نیاز به مراجعه حضوری.",
  "outputTemplate": "ENROLLMENT_CERT",
  "feeAmount": 0,
  "formSchema": "[{\"key\":\"recipientOrg\",\"label\":\"نام ارگان / سازمان مقصد\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: سازمان نظام وظیفه عمومی، شهرداری تهران، بانک ملی و...\",\"helperText\":\"نام دقیق دستگاه یا ارگانی که گواهی برای آن صادر می‌شود را وارد کنید.\"},{\"key\":\"purpose\",\"label\":\"علت و هدف درخواست\",\"type\":\"select\",\"required\":true,\"options\":[{\"value\":\"MILITARY\",\"label\":\"ارائه به حوزه نظام وظیفه (معافیت تحصیلی)\"},{\"value\":\"INSURANCE\",\"label\":\"ارائه به سازمان تأمین اجتماعی / بیمه درمانی\"},{\"value\":\"EMPLOYMENT\",\"label\":\"ارائه به محل کار / تسهیلات استخدامی\"},{\"value\":\"BANK\",\"label\":\"ارائه به بانک و موسسات مالی\"},{\"value\":\"OTHER\",\"label\":\"سایر مراجع اداری و رسمی\"}]},{\"key\":\"includeTermSchedule\",\"label\":\"درج جدول برنامه هفتگی ترم جاری\",\"type\":\"select\",\"options\":[{\"value\":\"YES\",\"label\":\"بله، جدول دروس ترم جاری اضافه شود\"},{\"value\":\"NO\",\"label\":\"خیر، تنها متن گواهی کفایت می‌کند\"}]}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "اعتبارسنجی خودکار وضعیت ثبت‌نام و تسویه مالی",
    "stepType": "AUTO_INTEGRATION",
    "roleCode": "SYSTEM_BOT",
    "slaHours": 1,
    "timeoutAction": "AUTO_APPROVE"
   },
   {
    "stepOrder": 2,
    "title": "صدور و الصاق امضای دیجیتال اداره کل آموزش",
    "stepType": "USER",
    "roleCode": "EDU_EXPERT",
    "slaHours": 24,
    "timeoutAction": "AUTO_APPROVE"
   }
  ]
 },
 {
  "code": "VALID_TRANSCRIPT",
  "title": "درخواست کارنامه معتبر (با رمز تایید QR)",
  "category": "گواهی و مدارک",
  "description": "درخواست کارنامهٔ تحصیلی دارای اعتبار اداری و رمز تایید (QR) پس از تأیید کارشناس آموزش. کارنامهٔ مشاهده‌ای پرتال فاقد اعتبار (غیرقابل استناد) است.",
  "outputTemplate": "VALID_TRANSCRIPT",
  "feeAmount": 0,
  "formSchema": "[{\"key\":\"recipientOrg\",\"label\":\"نام ارگان / موسسه مقصد (اختیاری)\",\"type\":\"text\",\"placeholder\":\"مثال: سازمان سنجش، وزارت علوم، کارفرما\",\"helperText\":\"در صورت نیاز به درج نام مقصد در مکاتبات کارشناسی وارد کنید.\"},{\"key\":\"purpose\",\"label\":\"علت درخواست\",\"type\":\"select\",\"required\":true,\"options\":[{\"value\":\"OFFICIAL\",\"label\":\"نیاز به کارنامهٔ معتبر اداری (ارائه به مراجع رسمی)\"},{\"value\":\"EMPLOYMENT\",\"label\":\"ارائه به محل کار / تسهیلات\"},{\"value\":\"CONTINUE\",\"label\":\"ادامه تحصیل در دانشگاه دیگر\"},{\"value\":\"OTHER\",\"label\":\"سایر\"}]}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "بررسی و تأیید صدور کارنامهٔ معتبر توسط کارشناس آموزش",
    "stepType": "USER",
    "roleCode": "EDU_EXPERT",
    "slaHours": 48,
    "timeoutAction": "NOTIFY"
   }
  ]
 },
 {
  "code": "FINANCE_STATEMENT",
  "title": "تأیید کارنامهٔ مالی برای چاپ معتبر (QR)",
  "category": "گواهی و مدارک",
  "description": "کارنامهٔ مالی مشاهده‌ای پرتال فاقد اعتبار اداری است. با تأیید کارشناس امور مالی، نسخهٔ دارای رمز استعلام (QR) برای چاپ معتبر فعال می‌شود.",
  "outputTemplate": "FINANCE_STATEMENT",
  "feeAmount": 0,
  "formSchema": "[{\"key\":\"recipientOrg\",\"label\":\"نام ارگان / موسسه مقصد (اختیاری)\",\"type\":\"text\",\"placeholder\":\"مثال: سفارت، دادگاه، کارفرما، بانک\",\"helperText\":\"در صورت نیاز به درج نام مقصد در سند، وارد کنید.\"},{\"key\":\"purpose\",\"label\":\"علت درخواست تأیید\",\"type\":\"select\",\"required\":true,\"options\":[{\"value\":\"OFFICIAL\",\"label\":\"ارائه به مراجع رسمی و اداری\"},{\"value\":\"EMPLOYMENT\",\"label\":\"ارائه به کارفرما / تسهیلات\"},{\"value\":\"BANK\",\"label\":\"ارائه به بانک / موسسه مالی\"},{\"value\":\"OTHER\",\"label\":\"سایر\"}]},{\"key\":\"note\",\"label\":\"توضیحات (اختیاری)\",\"type\":\"textarea\",\"placeholder\":\"هر توضیحی که کارشناس مالی لازم بداند...\"}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "بررسی وضعیت مالی و تأیید صدور کارنامهٔ معتبر توسط کارشناس امور مالی",
    "stepType": "USER",
    "roleCode": "FINANCE_EXPERT",
    "slaHours": 48,
    "timeoutAction": "NOTIFY"
   }
  ]
 },
 {
  "code": "COURSE_TRANSFER",
  "title": "تطبیق واحد و معادل‌سازی دروس",
  "category": "آموزش و سرفصل",
  "description": "معادل‌سازی دروس گذرانده‌شده در دانشگاه‌ها و موسسات آموزش عالی معتبر قبلی و ثبت نمره در کارنامه آفاق.",
  "outputTemplate": "TRANSFER_REPORT",
  "feeAmount": 50000,
  "formSchema": "[{\"key\":\"previousUniversity\",\"label\":\"نام دانشگاه یا موسسه قبلی\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: دانشگاه صنعتی شریف / دانشگاه تهران\"},{\"key\":\"sourceCourseTitle\",\"label\":\"عنوان دقیق درس گذرانده‌شده\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: ریاضی عمومی ۱\"},{\"key\":\"sourceGrade\",\"label\":\"نمره اخذشده (از ۲۰)\",\"type\":\"number\",\"required\":true,\"placeholder\":\"مثال: ۱۷.۵\"},{\"key\":\"sourceUnits\",\"label\":\"تعداد واحد گذرانده\",\"type\":\"number\",\"required\":true,\"placeholder\":\"مثال: ۳\"},{\"key\":\"targetCourseCode\",\"label\":\"کد درس مقصد در چارت دانشگاه آفاق\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: CS101\"},{\"key\":\"syllabusNote\",\"label\":\"توضیحات و هم‌پوشانی سرفصل\",\"type\":\"textarea\",\"placeholder\":\"سرفصل‌ها و توضیحات مدرس درس قبلی را در صورت لزوم شرح دهید...\"}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "بررسی علمی و انطباق سرفصل توسط مدیر گروه تخصصی",
    "stepType": "USER",
    "roleCode": "DEPARTMENT_HEAD",
    "slaHours": 48,
    "timeoutAction": "ESCALATE",
    "timeoutEscalateToRole": "VICE_CHANCELLOR"
   },
   {
    "stepOrder": 2,
    "title": "تأیید نهایی، صدور ابلاغیه و ثبت سیستمی در کارنامه کل",
    "stepType": "USER",
    "roleCode": "EDU_EXPERT",
    "slaHours": 24,
    "timeoutAction": "AUTO_APPROVE"
   }
  ]
 },
 {
  "code": "THESIS_DEFENSE",
  "title": "درخواست تعیین وقت و مجوز دفاع پایان‌نامه",
  "category": "تحصیلات تکمیلی و پژوهش",
  "description": "فرآیند احراز شرایط پژوهشی، تایید استاد راهنما، سالن و داوران جهت برگزاری جلسه دفاع پایان‌نامه کارشناسی ارشد.",
  "outputTemplate": "DEFENSE_MINUTES",
  "feeAmount": 0,
  "formSchema": "[{\"key\":\"thesisTitleFa\",\"label\":\"عنوان کامل پایان‌نامه (فارسی)\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: ارزیابی کارایی الگوریتم‌های یادگیری ماشین در سامانه‌های توزیع‌شده...\"},{\"key\":\"thesisTitleEn\",\"label\":\"عنوان کامل پایان‌نامه (انگلیسی)\",\"type\":\"text\",\"required\":true,\"placeholder\":\"Evaluation of ML Algorithms in Distributed...\"},{\"key\":\"supervisorName\",\"label\":\"استاد راهنمای اول\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: دکتر جمیل احمدی\"},{\"key\":\"advisorName\",\"label\":\"استاد مشاور (در صورت وجود)\",\"type\":\"text\",\"placeholder\":\"مثال: دکتر سهراب علوی\"},{\"key\":\"proposedDate\",\"label\":\"تاریخ پیشنهادی برگزاری دفاع\",\"type\":\"date\",\"required\":true},{\"key\":\"abstractText\",\"label\":\"چکیده پایان‌نامه\",\"type\":\"textarea\",\"required\":true,\"placeholder\":\"خلاصه دستاورد‌ها و روش پژوهش را در حداکثر ۲۰۰ کلمه بنویسید...\"}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "تأیید کفایت علمی و آمادگی دفاع توسط استاد راهنما",
    "stepType": "USER",
    "roleCode": "SUPERVISOR",
    "slaHours": 48,
    "timeoutAction": "ESCALATE",
    "timeoutEscalateToRole": "DEPARTMENT_HEAD"
   },
   {
    "stepOrder": 2,
    "title": "بررسی اتمام دروس تئوری و شرط معدل کل توسط کارشناس ارشد",
    "stepType": "USER",
    "roleCode": "EDU_EXPERT",
    "slaHours": 24,
    "timeoutAction": "ESCALATE",
    "timeoutEscalateToRole": "VICE_CHANCELLOR"
   },
   {
    "stepOrder": 3,
    "title": "تخصیص هیئت داوران، سالن و صدور آگهی دفاع رسمی",
    "stepType": "USER",
    "roleCode": "VICE_CHANCELLOR",
    "slaHours": 48,
    "timeoutAction": "NOTIFY"
   }
  ]
 },
 {
  "code": "GRADUATION_CHECKOUT",
  "title": "تسویه حساب جامع فارغ‌التحصیلی",
  "category": "دانش‌آموختگان و فراغت",
  "description": "تسویه حساب همزمان و موازی با بخش‌های مالی، کتابخانه، صندوق رفاه و آزمایشگاه‌ها جهت صدور مدرک موقت و دانشنامه.",
  "outputTemplate": "CHECKOUT_CLEARANCE",
  "feeAmount": 120000,
  "formSchema": "[{\"key\":\"destinationAddress\",\"label\":\"آدرس پستی جهت ارسال مدارک\",\"type\":\"textarea\",\"required\":true,\"placeholder\":\"نشانی دقیق پستی به‌همراه کد پستی ۱۰ رقمی...\"},{\"key\":\"postalCode\",\"label\":\"کد پستی ۱۰ رقمی\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: ۱۲۳۴۵۶۷۸۹۰\"},{\"key\":\"mobileContact\",\"label\":\"شماره همراه در دسترس\",\"type\":\"text\",\"required\":true,\"placeholder\":\"۰۹۱۲XXXXXXX\"}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "تسویه حساب موازی چندگانه (امور مالی، کتابخانه، رفاه، کارگاه)",
    "stepType": "PARALLEL_GATEWAY",
    "roleCode": "MULTI_CHECKPOINT",
    "slaHours": 72,
    "timeoutAction": "NOTIFY"
   },
   {
    "stepOrder": 2,
    "title": "تأیید نهایی، ابطال کارت و صدور گواهی موقت فارغ‌التحصیلی",
    "stepType": "USER",
    "roleCode": "GRADUATION_EXPERT",
    "slaHours": 48,
    "timeoutAction": "ESCALATE",
    "timeoutEscalateToRole": "EDU_EXPERT"
   }
  ]
 },
 {
  "code": "EMERGENCY_DROP",
  "title": "درخواست حذف اضطراری تک‌درس",
  "category": "آموزش و سرفصل",
  "description": "حذف یک عنوان درسی تئوری در بازه اضطراری پایان ترم با رعایت حداقل حدنصاب واحد‌های ترم (۱۲ واحد).",
  "outputTemplate": "DROP_REPORT",
  "feeAmount": 0,
  "formSchema": "[{\"key\":\"courseToDrop\",\"label\":\"نام و کد درس مورد نظر جهت حذف\",\"type\":\"text\",\"required\":true,\"placeholder\":\"مثال: ساختمان داده‌ها (CS204)\"},{\"key\":\"remainingUnits\",\"label\":\"تعداد واحد‌های باقی‌مانده پس از حذف\",\"type\":\"number\",\"required\":true,\"placeholder\":\"حداقل ۱۲ واحد\"},{\"key\":\"dropReason\",\"label\":\"علت حذف اضطراری\",\"type\":\"textarea\",\"required\":true,\"placeholder\":\"دلایل آموزشی یا شغلی/پزشکی خود را توضیح دهید...\"}]",
  "steps": [
   {
    "stepOrder": 1,
    "title": "موافقت و امضای الکترونیک استاد درس",
    "stepType": "USER",
    "roleCode": "PROFESSOR",
    "slaHours": 48,
    "timeoutAction": "AUTO_APPROVE"
   },
   {
    "stepOrder": 2,
    "title": "تأیید مدیر گروه و بررسی سقف حداقل واحد‌ها",
    "stepType": "USER",
    "roleCode": "DEPARTMENT_HEAD",
    "slaHours": 24,
    "timeoutAction": "AUTO_APPROVE"
   }
  ]
 }
]`
