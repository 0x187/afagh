import 'server-only';
import { inArray } from 'drizzle-orm';
import { toJalaliFromDate } from '@/lib/calendar';
import { db } from '@/db';
import { system_settings } from '@/db/schema';
import { decryptPii, encryptPii, isPiiCiphertext } from '@/lib/pii';

// ════════════════════════════════════════════════════════════════════
//  پیکربندی متمرکز سامانه — هیچ مقداری در کد هارد‌کد نیست
//
//  ترتیب اولویت خواندن هر مقدار:
//      ۱) جدول system_settings در دیتابیس   ← قابل تغییر از پنل مدیر (وب)
//      ۲) متغیر محیطی (ENV)                 ← قابل تغییر در .env / docker
//      ۳) مقدار پیش‌فرض تعریف‌شده در همین فایل
//
//  مقادیر «زیرساختی» (اتصال دیتابیس/Redis/MinIO) فقط از ENV خوانده می‌شوند،
//  چون پیش از برقراری اتصال به دیتابیس لازم‌اند.
// ════════════════════════════════════════════════════════════════════

export type SettingType = 'text' | 'textarea' | 'url' | 'number' | 'boolean' | 'secret' | 'image' | 'select';

export interface SettingDef {
  key: string;
  env: string;
  group: string;
  label: string;
  type: SettingType;
  default: string;
  help?: string;
  /** فقط از ENV خوانده می‌شود (در پنل وب فقط نمایش داده می‌شود) */
  envOnly?: boolean;
  /** گزینه‌های مجاز برای type === 'select' — مقدارِ خارج از این فهرست ذخیره نمی‌شود */
  options?: { value: string; label: string }[];
  /** کلید داخلی — در پنل «تنظیمات» نمایش داده نمی‌شود (مثل کلید شیء پس‌زمینهٔ کارت) */
  hidden?: boolean;
}

export const SETTING_GROUPS = [
  'عمومی و نشانی‌ها',
  'کلاس مجازی (BBB / Moodle)',
  'پیامک و ربات‌های پیام‌رسان',
  'درگاه پرداخت',
  'شهریه و امور مالی',
  'سرویس‌های استعلام دولتی',
  'فارغ‌التحصیلی و صدور مدارک',
  'پایان‌نامه و دفاع',
  'گردش کار و حق‌التدریس',
  'ارزشیابی و هوش تجاری',
  'حضور و غیاب کلاس‌ها',
  'ساعت کلاس و برنامه‌ریزی',
  'امضاکنندگان فرم‌ها و اسناد',
  'آزمون آنلاین',
  'طراحی کارت دانشجو',
  'زیرساخت (فقط ENV)',
] as const;

export const SETTING_DEFS: SettingDef[] = [
  // ── عمومی ──
  { key: 'UNIVERSITY_NAME', env: 'AFAGH_UNIVERSITY_NAME', group: 'عمومی و نشانی‌ها', label: 'نام دانشگاه', type: 'text', default: 'دانشگاه آفاق' },
  { key: 'UNIVERSITY_NAME_EN', env: 'AFAGH_UNIVERSITY_NAME_EN', group: 'عمومی و نشانی‌ها', label: 'نام انگلیسی دانشگاه', type: 'text', default: '', help: 'در سربرگ گواهینامه‌ها؛ خالی = نمایش داده نمی‌شود' },
  { key: 'ENROLLMENT_WINDOW_OPEN', env: 'AFAGH_ENROLLMENT_WINDOW_OPEN', group: 'عمومی و نشانی‌ها', label: 'باز بودن پنجرهٔ انتخاب واحد', type: 'boolean', default: 'true', help: 'کلید دستی مدیر — خاموش = دانشجو نمی‌تواند انتخاب واحد/حذف و اضافه کند (مستقل از تاریخ‌های ترم)' },
  { key: 'ENROLL_REQUIRE_CURRICULUM_CHART', env: 'AFAGH_ENROLL_REQUIRE_CURRICULUM_CHART', group: 'عمومی و نشانی‌ها', label: 'الزام چارت تحصیلی مصوب در انتخاب واحد', type: 'boolean', default: 'true', help: 'روشن = دانشجو فقط دروسِ چارت مصوب رشته/مقطع/ورودی خود را می‌بیند و اگر چارتی منتشر نشده باشد کاتالوگ خالی می‌شود (ارجاع به مدیر گروه). خاموش = کاتالوگ بر اساس هدف‌گیریِ رشته و ورودیِ هر ارائه نمایش داده می‌شود و در زمان ارائه، تعیین رشته و بازهٔ ورودیِ مجاز الزامی می‌گردد.' },
  { key: 'EMERGENCY_WITHDRAW_OPEN', env: 'AFAGH_EMERGENCY_WITHDRAW_OPEN', group: 'عمومی و نشانی‌ها', label: 'فعال بودن حذف اضطراری', type: 'boolean', default: 'false', help: 'کلید دستی مدیر — فقط در بازهٔ مجاز حذف اضطراری روشن شود (پیش‌فرض خاموش تا دکمهٔ «حذف اضطراری» همیشه در دسترس نباشد و سوءاستفاده نشود)' },
  { key: 'ENROLL_EXPERT_OVERRIDE', env: 'AFAGH_ENROLL_EXPERT_OVERRIDE', group: 'عمومی و نشانی‌ها', label: 'مجاز بودن نادیده‌گرفتن آیین‌نامه توسط کارشناس', type: 'boolean', default: 'true', help: 'کارشناس آموزش هنگام ثبت‌نام به‌جای دانشجو می‌تواند پیش‌نیاز/ظرفیت/سقف واحد را نادیده بگیرد (با ثبت دلیل)؛ خاموش = فقط ثبت بدون نادیده‌گرفتن' },
  { key: 'ENROLL_HIGHER_TERM_MIN_GPA', env: 'AFAGH_ENROLL_HIGHER_TERM_MIN_GPA', group: 'عمومی و نشانی‌ها', label: 'حداقل معدل کل برای درخواست اخذ درس از ترم بالاتر', type: 'number', default: '16', help: 'دانشجو برای درخواست اخذ درس از ترم بالاتر باید علاوه بر گذراندن کامل دروس ترم‌های قبل و اخذ تمام دروس ترم جاری، معدل کلِ دست‌کم این مقدار داشته باشد.' },
  { key: 'REVIEW_SHEET_WINDOW_TERMS', env: 'AFAGH_REVIEW_SHEET_WINDOW_TERMS', group: 'عمومی و نشانی‌ها', label: 'حداکثر فاصلهٔ نیمسال برای درخواست بازبینی برگه', type: 'number', default: '1', help: 'طبق آیین‌نامهٔ آموزشی، استاد موظف به نگهداری برگه تا یک نیمسال است؛ «درخواست بازبینی برگه» فقط برای نیمسال جاری و تا این تعداد نیمسال قبل مجاز است (۰ = فقط نیمسال جاری)؛ نیمسال تابستان در این شمارش لحاظ نمیشود. ادمین/کارشناس می‌تواند برای دانشجوی خاص در موارد خاص پنجرهٔ بازبینی باز کند (مدیریت: صفحهٔ اعتراض/بازبینی).' },
  { key: 'ENFORCE_TERM_ACTIVATION', env: 'AFAGH_ENFORCE_TERM_ACTIVATION', group: 'عمومی و نشانی‌ها', label: 'اجباری بودن «فعال‌سازی ترم» برای انتخاب واحد', type: 'boolean', default: 'false', help: 'روشن = دانشجو فقط اگر در student_term_states برای همان ترم ACTIVE باشد می‌تواند انتخاب واحد کند (اول باید توسط کارشناس/مدیر فعال شود)' },
  { key: 'UNIVERSITY_LOGO', env: 'AFAGH_UNIVERSITY_LOGO', group: 'عمومی و نشانی‌ها', label: 'ارم پیش‌فرض سراسری (لوگو)', type: 'image', default: '', help: 'فقط وقتی دانشگاهی ارم اختصاصی نداشته باشد — PNG/JPG تا ۲ مگابایت' },
  { key: 'PUBLIC_BASE_URL', env: 'AFAGH_PUBLIC_BASE_URL', group: 'عمومی و نشانی‌ها', label: 'نشانی عمومی سامانه', type: 'url', default: 'http://localhost:8080', help: 'مبنای لینک‌های استعلام مدرک، QR کارت ورود به جلسه و ایمیل‌ها' },
  { key: 'SUPPORT_EMAIL', env: 'AFAGH_SUPPORT_EMAIL', group: 'عمومی و نشانی‌ها', label: 'ایمیل پشتیبانی', type: 'text', default: 'support@example.ac.ir' },
  { key: 'SUPPORT_PHONE', env: 'AFAGH_SUPPORT_PHONE', group: 'عمومی و نشانی‌ها', label: 'تلفن پشتیبانی', type: 'text', default: '' },

  // ── امضاکنندگان فرم‌ها و اسناد ──
  // هر «فرم» جایگاه امضای خودش را دارد تا مدیر بتواند عناوین سازمانی
  // (مثلاً «معاون مالی» بهجای «مدیر مالی») را بدون تغییر کد عوض کند.
  // جداکننده: | یا ویرگول یا سطر جدید؛ خالی = بدون ردیف امضا.
  {
    key: 'SIGNERS_FINANCE_REPORTS', env: 'AFAGH_SIGNERS_FINANCE_REPORTS',
    group: 'امضاکنندگان فرم‌ها و اسناد', label: 'امضاکنندگان گزارش‌های مالی', type: 'text',
    default: 'تهیهکنندهٔ گزارش | تأیید حسابدار | مدیر مالی',
    help: 'عنوان جایگاه‌های امضای زیرِ برگه‌های گزارش‌های مالی — با | یا ویرگول جدا کنید (حداکثر ۶ جایگاه)؛ خالی = بدون امضا',
  },
  {
    key: 'SIGNERS_EDU_REPORTS', env: 'AFAGH_SIGNERS_EDU_REPORTS',
    group: 'امضاکنندگان فرم‌ها و اسناد', label: 'امضاکنندگان گزارش‌های آموزشی', type: 'text',
    default: 'تهیهکنندهٔ گزارش | کارشناس آموزش | معاون آموزشی',
    help: 'عنوان جایگاه‌های امضای زیرِ برگه‌های گزارش‌های آموزشی — با | یا ویرگول جدا کنید',
  },
  {
    key: 'SIGNERS_TRANSCRIPT', env: 'AFAGH_SIGNERS_TRANSCRIPT',
    group: 'امضاکنندگان فرم‌ها و اسناد', label: 'امضاکنندگان کارنامه / ریزنمرات', type: 'text',
    default: 'مسئول ثبت نمرات | کارشناس آموزش | معاون آموزشی',
    help: 'برای کارنامه‌ها و ریزنمرات چاپی — با | یا ویرگول جدا کنید',
  },
  {
    key: 'SIGNERS_CERTIFICATES', env: 'AFAGH_SIGNERS_CERTIFICATES',
    group: 'امضاکنندگان فرم‌ها و اسناد', label: 'امضاکنندگان گواهی‌ها و تاییدیه‌ها', type: 'text',
    default: 'کارشناس صدور مدرک | مدیر امور دانشجویی',
    help: 'برای گواهی اشتغال به تحصیل، تاییدیه تحصیلی و پایان تحصیلات — با | یا ویرگول جدا کنید',
  },
  {
    key: 'SIGNERS_CUSTOM_REPORTS', env: 'AFAGH_SIGNERS_CUSTOM_REPORTS',
    group: 'امضاکنندگان فرم‌ها و اسناد', label: 'امضاکنندگان گزارش‌های ساختهای گزارشساز', type: 'text',
    default: 'تهیهکنندهٔ گزارش | تأیید کارشناس | مدیر واحد',
    help: 'برای گزارش‌های دلخواه ساختهشده در «گزارشساز» و «گزارش‌های ذخیرهشده» — با | یا ویرگول جدا کنید',
  },
  {
    key: 'SIGNERS_CARDS', env: 'AFAGH_SIGNERS_CARDS',
    group: 'امضاکنندگان فرم‌ها و اسناد', label: 'امضاکنندگان کارت‌ها و صورت‌جلسه‌ها', type: 'text',
    default: 'مسئول صدور کارت | مدیر امور دانشجویی',
    help: 'برای کارت دانشجویی، کارت ورود به جلسه و صورت‌جلسه‌ها — با | یا ویرگول جدا کنید',
  },

  // ── کلاس مجازی ──
  { key: 'BBB_URL', env: 'BIGBLUEBUTTON_URL', group: 'کلاس مجازی (BBB / Moodle)', label: 'نشانی API بیگ‌بلوباتن', type: 'url', default: '', help: 'مثال: https://vc.example.ac.ir/bigbluebutton/api — خالی یعنی سرویس غیرفعال' },
  { key: 'BBB_SECRET', env: 'BIGBLUEBUTTON_SECRET', group: 'کلاس مجازی (BBB / Moodle)', label: 'کلید مخفی بیگ‌بلوباتن', type: 'secret', default: '', help: 'خروجی دستور bbb-conf --secret روی سرور BBB' },
  { key: 'BBB_MODERATOR_PW', env: 'BIGBLUEBUTTON_MODERATOR_PW', group: 'کلاس مجازی (BBB / Moodle)', label: 'رمز ورود مدرس (Moderator)', type: 'secret', default: '' },
  { key: 'BBB_ATTENDEE_PW', env: 'BIGBLUEBUTTON_ATTENDEE_PW', group: 'کلاس مجازی (BBB / Moodle)', label: 'رمز ورود دانشجو (Attendee)', type: 'secret', default: '' },
  { key: 'BBB_AUTO_RECORD', env: 'BIGBLUEBUTTON_AUTO_RECORD', group: 'کلاس مجازی (BBB / Moodle)', label: 'ضبط خودکار جلسات', type: 'boolean', default: 'false' },
  {
    key: 'BBB_CHECKSUM_ALGO', env: 'BIGBLUEBUTTON_CHECKSUM_ALGO', group: 'کلاس مجازی (BBB / Moodle)',
    label: 'الگوریتم چک‌سام (checksum)', type: 'text', default: 'SHA256',
    help: 'در Moodle «BigBlueButton server checksum algorithm» را ببینید: SHA1 / SHA256 / SHA512. BBB نسخهٔ ۲.۷ به بعد SHA256 است.',
  },
  { key: 'MOODLE_URL', env: 'MOODLE_URL', group: 'کلاس مجازی (BBB / Moodle)', label: 'نشانی سامانه Moodle', type: 'url', default: '' },
  { key: 'MOODLE_TOKEN', env: 'MOODLE_TOKEN', group: 'کلاس مجازی (BBB / Moodle)', label: 'توکن وب‌سرویس Moodle', type: 'secret', default: '' },
  { key: 'MOODLE_PULL_TOKEN', env: 'MOODLE_PULL_TOKEN', group: 'کلاس مجازی (BBB / Moodle)', label: 'توکن کشش مودل (LMS pull API)', type: 'secret', default: '', help: 'کلید هدر x-lms-token برای GET /api/lms/* — خالی یعنی API بسته است. این توکن را در پلاگین مودل بگذارید تا درس‌ها، کاربران، ثبت‌نامی‌ها و برنامهٔ کلاسی را بکشد' },

  // ── پیام‌رسان‌ها ──
  { key: 'SMS_PROVIDER', env: 'SMS_PROVIDER', group: 'پیامک و ربات‌های پیام‌رسان', label: 'سرویس‌دهندهٔ پیامک', type: 'text', default: '', help: 'مثال: KAVENEGAR / FARAPAYAMAK / SMSIR' },
  { key: 'SMS_API_KEY', env: 'SMS_API_KEY', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کلید API پیامک', type: 'secret', default: '' },
  { key: 'SMS_SENDER', env: 'SMS_SENDER', group: 'پیامک و ربات‌های پیام‌رسان', label: 'شمارهٔ فرستنده', type: 'text', default: '' },
  { key: 'BALE_TOKEN', env: 'BALE_BOT_TOKEN', group: 'پیامک و ربات‌های پیام‌رسان', label: 'توکن ربات بله', type: 'secret', default: '' },
  { key: 'BALE_CHANNEL', env: 'BALE_CHANNEL_ID', group: 'پیامک و ربات‌های پیام‌رسان', label: 'شناسهٔ کانال بله', type: 'text', default: '' },
  { key: 'EITAA_TOKEN', env: 'EITAA_BOT_TOKEN', group: 'پیامک و ربات‌های پیام‌رسان', label: 'توکن ربات ایتا', type: 'secret', default: '' },
  { key: 'EITAA_CHANNEL', env: 'EITAA_CHANNEL_ID', group: 'پیامک و ربات‌های پیام‌رسان', label: 'شناسهٔ کانال ایتا', type: 'text', default: '' },
  { key: 'SOROUSH_TOKEN', env: 'SOROUSH_BOT_TOKEN', group: 'پیامک و ربات‌های پیام‌رسان', label: 'توکن ربات سروش', type: 'secret', default: '' },
  { key: 'SOROUSH_CHANNEL', env: 'SOROUSH_CHANNEL_ID', group: 'پیامک و ربات‌های پیام‌رسان', label: 'شناسهٔ کانال سروش', type: 'text', default: '' },
  { key: 'IGAP_TOKEN', env: 'IGAP_BOT_TOKEN', group: 'پیامک و ربات‌های پیام‌رسان', label: 'توکن ربات ای‌گپ', type: 'secret', default: '' },
  { key: 'IGAP_CHANNEL', env: 'IGAP_CHANNEL_ID', group: 'پیامک و ربات‌های پیام‌رسان', label: 'شناسهٔ کانال ای‌گپ', type: 'text', default: '' },
  { key: 'TELEGRAM_TOKEN', env: 'TELEGRAM_BOT_TOKEN', group: 'پیامک و ربات‌های پیام‌رسان', label: 'توکن ربات تلگرام', type: 'secret', default: '' },
  { key: 'TELEGRAM_CHANNEL', env: 'TELEGRAM_CHANNEL_ID', group: 'پیامک و ربات‌های پیام‌رسان', label: 'شناسهٔ کانال تلگرام', type: 'text', default: '' },
  { key: 'TELEGRAM_BOT_USERNAME', env: 'TELEGRAM_BOT_USERNAME', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نام‌کاربری بات تلگرام (بدون @)', type: 'text', default: '', help: 'برای ساخت دیپ‌لینک اتصال؛ خالی = فقط دستور متنی /start CODE' },
  { key: 'SOROUSH_BOT_USERNAME', env: 'SOROUSH_BOT_USERNAME', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نام‌کاربری بات سروش (بدون @)', type: 'text', default: 'afaghbot', help: 'برای نمایش آدرس عضویت در بنر؛ خالی = فقط دستور متنی' },
  { key: 'BALE_BOT_USERNAME', env: 'BALE_BOT_USERNAME', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نام‌کاربری بات بله', type: 'text', default: '', help: 'برای ساخت دیپ‌لینک اتصال؛ خالی = فقط دستور متنی /start CODE' },
  { key: 'EITAA_BOT_USERNAME', env: 'EITAA_BOT_USERNAME', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نام‌کاربری بات ایتا', type: 'text', default: '', help: 'برای ساخت دیپ‌لینک اتصال؛ خالی = فقط دستور متنی /start CODE' },
  { key: 'TELEGRAM_WEBHOOK_SECRET', env: 'TELEGRAM_WEBHOOK_SECRET', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کلید وب‌هوک تلگرام', type: 'secret', default: '', help: 'حالت فقط-ارسال: قطع inbound با نشست ادمین: GET /api/telegram/webhook?setup=1' },
  { key: 'TELEGRAM_BOT_ENABLED', env: 'TELEGRAM_BOT_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'دریافت پیام تلگرام (inbound)', type: 'boolean', default: 'false', help: 'پیش‌فرض خاموش (فقط-ارسال). روشن‌کردن فقط جفت‌سازی توکن /start را فعال می‌کند؛ دستور تعاملی وجود ندارد' },
  { key: 'SOROUSH_BOT_ENABLED', env: 'SOROUSH_BOT_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'دریافت پیام سروش (جفت‌سازی توکن)', type: 'boolean', default: 'false', help: 'روشن = poll worker پیام /start توکن را می‌پذیرد؛ دستور تعاملی وجود ندارد' },
  { key: 'BALE_BOT_ENABLED', env: 'BALE_BOT_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'دریافت پیام بله (جفت‌سازی توکن)', type: 'boolean', default: 'false', help: 'روشن = poll worker پیام /start توکن را می‌پذیرد؛ دستور تعاملی وجود ندارد' },
  { key: 'EITAA_BOT_ENABLED', env: 'EITAA_BOT_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'دریافت پیام ایتا (جفت‌سازی توکن)', type: 'boolean', default: 'false', help: 'روشن = poll worker پیام /start توکن را می‌پذیرد؛ دستور تعاملی وجود ندارد' },
  { key: 'IGAP_BOT_ENABLED', env: 'IGAP_BOT_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'دریافت پیام ای‌گپ (inbound)', type: 'boolean', default: 'false', help: 'خاموش نگه دارید (فقط-ارسال؛ اتصال جدید ای‌گپ فریز است)' },
  { key: 'SMS_BASE_URL', env: 'SMS_BASE_URL', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نشانی سرویس پیامک', type: 'url', default: '', help: 'خالی = نشانی پیش‌فرض همان سرویس‌دهنده. برای CUSTOM از جای‌گاه‌های {to} {text} {sender} {key} استفاده کنید' },
  { key: 'TELEGRAM_API_BASE', env: 'TELEGRAM_API_BASE', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نشانی API تلگرام', type: 'url', default: 'https://api.telegram.org' },
  { key: 'BALE_API_BASE', env: 'BALE_API_BASE', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نشانی API بله', type: 'url', default: 'https://tapi.bale.ai' },
  { key: 'EITAA_API_BASE', env: 'EITAA_API_BASE', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نشانی API ایتا', type: 'url', default: 'https://eitaayar.ir/api' },
  { key: 'SOROUSH_API_BASE', env: 'SOROUSH_API_BASE', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نشانی API سروش', type: 'url', default: 'https://api.splus.ir' },
  { key: 'IGAP_API_BASE', env: 'IGAP_API_BASE', group: 'پیامک و ربات‌های پیام‌رسان', label: 'نشانی API ای‌گپ', type: 'url', default: 'https://igap.ai/api' },
  { key: 'NOTIFY_CHANNELS', env: 'NOTIFY_CHANNELS', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کانال‌های اعلان به کاربر', type: 'text', default: 'INAPP,SMS', help: 'با ویرگول: INAPP، SMS، TELEGRAM، BALE، EITAA' },
  { key: 'NOTIFY_ENABLED', env: 'NOTIFY_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'ارسال اعلان بیرونی (پیامک/پیام‌رسان)', type: 'boolean', default: 'true' },
  { key: 'NOTIFY_SIGNATURE', env: 'NOTIFY_SIGNATURE', group: 'پیامک و ربات‌های پیام‌رسان', label: 'امضای انتهای پیام', type: 'text', default: 'دانشگاه آفاق' },
  { key: 'LOGIN_OTP_ENABLED', env: 'LOGIN_OTP_ENABLED', group: 'پیامک و ربات‌های پیام‌رسان', label: 'ورود با کد یکبارمصرف', type: 'boolean', default: 'true', help: 'گزینهٔ «ورود با کد یکبارمصرف» در صفحهٔ ورود؛ کد فقط از پیام‌رسان‌های ثبت‌شده ارسال می‌شود (بدون پیامک)' },

  // ── پرداخت ──
  { key: 'PAY_PROVIDER', env: 'PAYMENT_PROVIDER', group: 'درگاه پرداخت', label: 'درگاه پرداخت', type: 'text', default: '', help: 'مثال: BEHPARDAKHT_MELLAT / SAMAN / PARSIAN' },
  { key: 'PAY_TERMINAL_ID', env: 'PAYMENT_TERMINAL_ID', group: 'درگاه پرداخت', label: 'شناسهٔ ترمینال', type: 'text', default: '' },
  { key: 'PAY_MERCHANT_ID', env: 'PAYMENT_MERCHANT_ID', group: 'درگاه پرداخت', label: 'شناسهٔ پذیرنده', type: 'text', default: '' },
  { key: 'PAY_MERCHANT_KEY', env: 'PAYMENT_MERCHANT_KEY', group: 'درگاه پرداخت', label: 'کلید پذیرنده', type: 'secret', default: '' },
  { key: 'PAY_CALLBACK_URL', env: 'PAYMENT_CALLBACK_URL', group: 'درگاه پرداخت', label: 'نشانی بازگشت از درگاه', type: 'url', default: '', help: 'خالی = «نشانی عمومی سامانه» + /api/payment/callback' },
  { key: 'PAY_SANDBOX', env: 'PAYMENT_SANDBOX', group: 'درگاه پرداخت', label: 'حالت آزمایشی (Sandbox)', type: 'boolean', default: 'true' },
  { key: 'PAY_WAGE_PERCENT', env: 'PAYMENT_WAGE_PERCENT', group: 'درگاه پرداخت', label: 'درصد کارمزد', type: 'number', default: '0' },

  // ── شهریه و امور مالی ──
  // آستانهٔ بدهی مجاز هنگام ثبت‌نامی نهایی — توسط موتور صف خوانده می‌شود
  // (src/lib/enroll-engine/submit.ts). پیش‌تر فقط خوانده می‌شد ولی تعریف نشده
  // بود → خطای «تنظیم ناشناخته» و شکست ثبت‌نامی دانشجویان تسویه‌شده.
  { key: 'ENROLLMENT_DEBT_THRESHOLD', env: 'AFAGH_ENROLLMENT_DEBT_THRESHOLD', group: 'شهریه و امور مالی', label: 'آستانهٔ بدهی مجاز در انتخاب واحد (ریال)', type: 'number', default: '0', help: 'حداکثر بدهی‌ای که با وجود آن دانشجو مجاز به ثبت‌نامی نهایی است؛ ۰ = تسویه‌کامل لازم است' },
  // سیاست قفل مالی انتخاب واحد — توسط src/lib/enrollment-payment-policy.ts خوانده می‌شود.
  // NONE = رفتار کلاسیک (تسویه‌حساب دستی ادمین + آستانهٔ بدهی)؛ سه مدل دیگر پرداختِ خودِ
  // دانشجو را ملاک قرار می‌دهند و الزامِ clearance دستی را برمی‌دارند.
  { key: 'ENROLLMENT_PAYMENT_POLICY', env: 'AFAGH_ENROLLMENT_PAYMENT_POLICY', group: 'شهریه و امور مالی', label: 'سیاست قفل مالی انتخاب واحد', type: 'text', default: 'NONE', help: 'NONE | FIXED_TUITION (شهریهٔ ثابت همان ترم) | ADVANCE_BY_DEGREE (علیالحسابِ مقطع) | PREVIOUS_DEBT_AND_NEW (بدهی قبلی + ثابت یا علیالحساب جدید) — مقدار ناشناخته = NONE' },
  // ── حذف و اضافه ──
  // سقف تعداد تغییرات (جمعِ حذف + اضافه) که یک دانشجو در بازهٔ حذف و اضافه می‌تواند
  // انجام دهد. صفر = نامحدود (رفتار پیشین، بدون سقف). معروف به «حذف و اضافه دو درس».
  { key: 'ADD_DROP_MAX_CHANGES', env: 'AFAGH_ADD_DROP_MAX_CHANGES', group: 'عمومی و نشانی‌ها', label: 'حداکثر تغییرات در حذف و اضافه (تعداد درس)', type: 'number', default: '2', help: 'جمعِ حذف + اضافهٔ مجاز یک دانشجو در بازهٔ حذف و اضافه؛ ۰ = بدون سقف' },
  // ── سیاست مردودی در پیش‌نیاز ──
  // STRICT          → پیش‌نیاز باید پاس شده باشد (رفتار فعلی)
  // COREQ_REQUIRED  → اگر دانشجو پیش‌نیاز را یک بار اخذ و مردود شده باشد، اخذ درس
  //                   فقط همراهِ همان پیش‌نیاز در همین ترم مجاز است (هم‌نیاز اخذ گردد)
  // WAIVED          → یک بار اخذِ مردودِ پیش‌نیاز، خودِ پیش‌نیاز را رفع می‌کند
  { key: 'PREREQ_FAIL_POLICY', env: 'AFAGH_PREREQ_FAIL_POLICY', group: 'عمومی و نشانی‌ها', label: 'سیاست پیش‌نیاز برای دانشجوی مردود در پیش‌نیاز', type: 'text', default: 'STRICT', help: 'STRICT = پیش‌نیاز باید پاس شده باشد؛ COREQ_REQUIRED = مردود بودن یک‌بارِ پیش‌نیاز، اخذ را فقط هم‌نیاز (در همان ترم) مجاز می‌کند؛ WAIVED = مردودی یک‌بار پیش‌نیاز را رفع می‌کند' },
  { key: 'EQUIV_FIXED_TUITION_MODE', env: 'AFAGH_EQUIV_FIXED_TUITION_MODE', group: 'شهریه و امور مالی', label: 'نحوهٔ محاسبهٔ شهریهٔ ثابت معادل‌سازی', type: 'text', default: 'ONCE', help: 'ONCE = یک بار به ازای هر دانشجو (روی اولین نیمسال معادل‌سازی)؛ PER_TERM = به ازای هر نیمسال معادل‌سازی (۰۰EQ)؛ NONE = بدون شهریهٔ ثابت. شهریهٔ متغیر همیشه به ازای هر واحد محاسبه می‌شود' },
  // ── شهریهٔ مرخصی و انصراف (فرمول‌بندی از پنل «تعاریف مالی») ──
  // مرخصی: معمولاً فقط شهریهٔ ثابت گرفته می‌شود (ضریب ۱، بدون واحد متغیر).
  // انصراف: به تفکیک مقطع، ضریبی از شهریهٔ ثابت + تعداد واحد شهریهٔ متغیر.
  { key: 'TUITION_LEAVE_RULE', env: 'AFAGH_TUITION_LEAVE_RULE', group: 'شهریه و امور مالی', label: 'شهریهٔ نیمسال مرخصی', type: 'text', default: '{"fixedCoefficient":1,"variableUnits":0}', help: 'JSON: {"fixedCoefficient":ضریب شهریهٔ ثابت, "variableUnits":تعداد واحد شهریهٔ متغیر}. پیش‌فرض ۱ و ۰ = فقط شهریهٔ ثابت کامل' },
  { key: 'TUITION_WITHDRAWAL_RULES', env: 'AFAGH_TUITION_WITHDRAWAL_RULES', group: 'شهریه و امور مالی', label: 'شهریهٔ انصراف (به تفکیک مقطع)', type: 'text', default: '[]', help: 'JSON آرایه: [{"degreeLevelId":۱,"fixedCoefficient":۰٫۵,"variableUnits":۳}]. هر مقطع می‌تواند ضریب ثابت و تعداد واحد متغیر متفاوت داشته باشد' },
  { key: 'CHEQUE_REMIND_DAYS', env: 'AFAGH_CHEQUE_REMIND_DAYS', group: 'شهریه و امور مالی', label: 'یادآوری چک — چند روز پیش از سررسید', type: 'text', default: '7', help: 'چند روز پیش از سررسید چک، پیام یادآوری به دانشجو برود. چکِ گذشته از سررسید هم یک بار یادآوری می‌شود' },
  { key: 'CHEQUE_REMIND_ENABLED', env: 'AFAGH_CHEQUE_REMIND_ENABLED', group: 'شهریه و امور مالی', label: 'یادآوری خودکار چک فعال باشد', type: 'text', default: '1', help: '۱ = پویش زمان‌بندی‌شدهٔ /api/cron/cheque-reminders پیام بفرستد؛ ۰ = فقط فهرست آماده شود، پیامی نرود' },
  { key: 'FINANCE_CRON_SECRET', env: 'FINANCE_CRON_SECRET', group: 'شهریه و امور مالی', label: 'کلید پویش زمان‌بندی‌شدهٔ مالی', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/cheque-reminders' },

  // ── سرویس‌های استعلام ──
  { key: 'IRANDOC_BASE_URL', env: 'IRANDOC_BASE_URL', group: 'سرویس‌های استعلام دولتی', label: 'نشانی API همانندجویی ایرانداک', type: 'url', default: '' },
  { key: 'IRANDOC_TOKEN', env: 'IRANDOC_TOKEN', group: 'سرویس‌های استعلام دولتی', label: 'توکن ایرانداک', type: 'secret', default: '' },
  { key: 'KYC_BASE_URL', env: 'KYC_BASE_URL', group: 'سرویس‌های استعلام دولتی', label: 'نشانی API احراز هویت (ثبت احوال/شاهکار)', type: 'url', default: '' },
  { key: 'KYC_API_KEY', env: 'KYC_API_KEY', group: 'سرویس‌های استعلام دولتی', label: 'کلید API احراز هویت', type: 'secret', default: '' },
  { key: 'SHAPARAK_BASE_URL', env: 'SHAPARAK_BASE_URL', group: 'سرویس‌های استعلام دولتی', label: 'نشانی API شاپرک', type: 'url', default: '' },
  { key: 'SAJJAD_BASE_URL', env: 'SAJJAD_BASE_URL', group: 'سرویس‌های استعلام دولتی', label: 'نشانی API سامانهٔ سجاد (وزارت علوم)', type: 'url', default: '' },
  { key: 'COMMISSION_PROCESS_CODE', env: 'COMMISSION_PROCESS_CODE', group: 'سرویس‌های استعلام دولتی', label: 'کد فرایند کمیسیون موارد خاص', type: 'text', default: 'COMMISSION_PERMIT', help: 'کد فرایند در «فرایند‌های اداری» که پروندهٔ خودکار سنوات/مشروطی در آن ساخته می‌شود' },
  { key: 'SAJJAD_PORTAL_URL', env: 'SAJJAD_PORTAL_URL', group: 'سرویس‌های استعلام دولتی', label: 'نشانی پرتال سجاد (لینک کاربران)', type: 'url', default: 'https://portal.saorg.ir' },
  { key: 'API_TIMEOUT_SECONDS', env: 'API_TIMEOUT_SECONDS', group: 'سرویس‌های استعلام دولتی', label: 'مهلت پاسخ سرویس‌ها (ثانیه)', type: 'number', default: '10' },

  // ── فارغ‌التحصیلی و صدور مدارک ──
  { key: 'GRAD_AUTO_SCAN', env: 'GRAD_AUTO_SCAN', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'شروع خودکار پروندهٔ فارغ‌التحصیلی', type: 'boolean', default: 'true', help: 'با قطعی‌شدن آخرین نمره، پرونده بدون درخواست دانشجو باز می‌شود' },
  { key: 'GRAD_SCAN_DAILY_AT', env: 'GRAD_SCAN_DAILY_AT', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'ساعت اجرای خودکار پویش روزانه (HH:MM)', type: 'text', default: '02:30', help: 'پویش زمان‌بندی‌شده فقط نزدیک این ساعت (به وقت سرور، منطقهٔ زمانی Asia/Tehran) اجرا می‌شود تا در ساعات کاری سامانه را سنگین نکند. نمونه: 02:30' },
  { key: 'GRAD_SCAN_FILTER_STATUS', env: 'GRAD_SCAN_FILTER_STATUS', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'دامنهٔ وضعیت دانشجو در پویش خودکار', type: 'select', default: 'ALL', options: [
    { value: 'ALL', label: 'فعال + در انتظار فارغ‌التحصیلی (پیش‌فرض)' },
    { value: 'ACTIVE', label: 'فقط دانشجویان فعال' },
    { value: 'PENDING_GRADUATION', label: 'فقط در انتظار فارغ‌التحصیلی' },
  ], help: 'پویش زمان‌بندی‌شده (کرون) فقط این گروه را بررسی می‌کند؛ پویش دستی از صفحهٔ فارغ‌التحصیلی می‌تواند فیلتر جداگانه داشته باشد.' },
  { key: 'GRAD_SCAN_FILTER_MAJOR_ID', env: 'GRAD_SCAN_FILTER_MAJOR_ID', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'محدودیت رشته در پویش خودکار (شناسهٔ رشته)', type: 'number', default: '0', help: '۰ = همهٔ رشته‌ها. برای محدود کردن پویش زمان‌بندی‌شده به یک رشته، شناسهٔ رشته را وارد کنید (از صفحهٔ فارغ‌التحصیلی هم قابل انتخاب است).' },
  { key: 'GRAD_SCAN_LAST_RUN_DATE', env: 'GRAD_SCAN_LAST_RUN_DATE', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'تاریخ آخرین اجرای شبانهٔ پویش (داخلی)', type: 'text', default: '', hidden: true, help: 'داخلی: تاریخ شبِ آخرین اجرای موفق کرون؛ جلوی اجرای تکراری پویش سنگین در یک شب را می‌گیرد.' },
  { key: 'GRAD_MIN_GPA', env: 'GRAD_MIN_GPA', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'حداقل معدل کل برای فراغت', type: 'number', default: '12' },
  { key: 'GRAD_THESIS_DEGREE_CODES', env: 'GRAD_THESIS_DEGREE_CODES', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'مقاطع دارای پایان‌نامه', type: 'text', default: 'MS,PHD', help: 'کد مقاطعی که استعلام ایرانداک برایشان الزامی است (با ویرگول). کارشناسی ارشد و دکتری به‌صورت پیش‌فرض و مستقل از این مقدار الزامی‌اند؛ این کلید فقط مقطع دیگری را اضافه می‌کند (MSC/MA/MENG هم معادل ارشد شناخته می‌شوند)' },
  { key: 'GRAD_IRANDOC_MAX_SIMILARITY', env: 'GRAD_IRANDOC_MAX_SIMILARITY', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'سقف مجاز همانندجویی (٪)', type: 'number', default: '20' },
  { key: 'GRAD_REQUIRE_SAJJAD', env: 'GRAD_REQUIRE_SAJJAD', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'الزام ثبت درخواست کد صحت در سجاد توسط دانشجو', type: 'boolean', default: 'true', help: 'پیش از ارجاع پرونده به کارشناس صدور مدرک، دانشجو باید در سامانهٔ سجاد درخواست کد صحت ثبت و کد رهگیری را وارد کند' },
  { key: 'GRAD_REQUIRE_PHOTO', env: 'GRAD_REQUIRE_PHOTO', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'الزام بارگذاری عکس ۴×۳', type: 'boolean', default: 'true' },
  { key: 'GRAD_STAMP_FEE', env: 'GRAD_STAMP_FEE', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'هزینهٔ تمبر ابطال (ریال)', type: 'number', default: '0', help: 'صفر یعنی این گام حذف می‌شود' },
  { key: 'GRAD_SERIAL_PREFIX', env: 'GRAD_SERIAL_PREFIX', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'پیشوند شمارهٔ سریال مدرک', type: 'text', default: 'AF' },
  { key: 'GRAD_CRON_SECRET', env: 'GRAD_CRON_SECRET', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'کلید قدیمیِ پویش فارغ‌التحصیلی (بدون مصرف)', type: 'secret', default: '', help: 'کلید مشترکِ نسل اول — هیچ مسیر /api/cron/* دیگری آن را نمی‌خواند. برای پویش فارغ‌التحصیلی از GRADUATION_SCAN_CRON_SECRET و برای رویداد‌های گردش‌کار از WORKFLOW_EVENTS_CRON_SECRET استفاده کنید' },
  { key: 'GRADUATION_SCAN_CRON_SECRET', env: 'GRADUATION_SCAN_CRON_SECRET', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'کلید اختصاصی پویش فارغ‌التحصیلی', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/graduation-scan (مستقل از GRAD_CRON_SECRET)' },
  { key: 'WORKFLOW_EVENTS_CRON_SECRET', env: 'WORKFLOW_EVENTS_CRON_SECRET', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'کلید اختصاصی رویداد‌های گردش‌کار', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/workflow-events' },
  { key: 'MSG_LINK_CRON_SECRET', env: 'MSG_LINK_CRON_SECRET', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کلید اختصاصی پاک‌سازی لینک پیام‌رسان', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/messenger-link-purge' },
  { key: 'BI_CRON_SECRET', env: 'BI_CRON_SECRET', group: 'فراغت‌التحصیلی و صدور مدارک', label: 'کلید فراخوانی تازه‌سازی BI', type: 'secret', default: '', help: 'مستقل از GRAD_CRON_SECRET (M-3): هدر x-cron-secret برای POST /api/cron/bi-refresh' },
  { key: 'GREETINGS_CRON_SECRET', env: 'GREETINGS_CRON_SECRET', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کلید تبریک‌های خودکار', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/greetings (تولد روزانه + شروع ترم)' },
  { key: 'SCHED_WARN_CRON_SECRET', env: 'SCHED_WARN_CRON_SECRET', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کلید ارسال هشدار‌های زمان‌بندی‌شده', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/scheduled-warnings — ارسال خودکار از پیام‌رسان‌ها در موعد' },
  { key: 'BYPASS_CRON_SECRET', env: 'BYPASS_CRON_SECRET', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کلید پویش مهلت درخواست‌های بدون رعایت محدودیت', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/bypass-deadlines — یادآوری‌ها، ارجاع به کارشناس و رد خودکار' },
  /* فاز ۵/۶: بدون ثبت در این فهرست، `getSetting` برای کلید ناشناخته پرتاب میکند
     و مسیر پاکسازی وبکم حتی با وجود ردیف در DB با ۵۰۰ میشکست. */
  { key: 'EXAM_WEBCAM_CRON_SECRET', env: 'EXAM_WEBCAM_CRON_SECRET', group: 'آزمون آنلاین', label: 'کلید پاکسازی تصاویر وبکم آزمون', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/exam-webcam-purge — حذف تصاویر قدیمیتر از ۳۰ روز' },
  { key: 'ONLINE_EXAM_FINALIZE_CRON_SECRET', env: 'ONLINE_EXAM_FINALIZE_CRON_SECRET', group: 'آزمون آنلاین', label: 'کلید خاتمهٔ خودکار تلاش‌های سررسیدشدهٔ آزمون', type: 'secret', default: '', help: 'هدر x-cron-secret برای POST /api/cron/online-exam-finalize — نهایی‌سازی تلاش IN_PROGRESS که مهلتش (با مهلت شبکه) گذشته است' },
  /* مهاجرت ۰۱۶۴: حق‌التدریس اصلاحِ مصحح دوم — هنگام تخصیص اسنپ‌شات میشود؛
     0 = غیرفعال (ادمین میتواند هر زمان خاموش کند). */
  { key: 'EXAM_REVIEW_GRADER_PAY_HOURS', env: 'AFAGH_EXAM_REVIEW_GRADER_PAY_HOURS', group: 'آزمون آنلاین', label: 'ساعت حق‌التدریس اصلاحِ مصحح دوم بازبینی', type: 'number', default: '2', help: 'ساعت حق‌التدریسِ ثبتشده هنگام تخصیص مصحح دوم برای بازبینی برگه؛ 0 = غیرفعال' },
  { key: 'ONLINE_EXAM_DASHBOARD_SHOW', env: 'AFAGH_ONLINE_EXAM_DASHBOARD_SHOW', group: 'آزمون آنلاین', label: 'نمایش دکمهٔ آزمون آنلاین در داشبورد استاد و دانشجو', type: 'boolean', default: '1', help: 'با خاموش کردن، لینک ورود به آزمون آنلاین از صفحهٔ اصلی کارتابل استاد و دانشجو پنهان می‌شود (منوی کامل همچنان قابل استفاده است).' },
  { key: 'ONLINE_EXAM_FORMAL_TYPES', env: 'AFAGH_ONLINE_EXAM_FORMAL_TYPES', group: 'آزمون آنلاین', label: 'انواع آزمون با قواعد قفل (رسمی)', type: 'text', default: 'FINAL,MIDTERM', help: 'کد انواع آزمون با ویرگول: QUIZ, MIDTERM, FINAL, MAKEUP, PLACEMENT, PRACTICE, COMPREHENSIVE, SKILLS. برای این انواع: تعداد تلاش=۱، شیوهٔ تحویل هم‌زمان و زمان پایان خودکار از مدت. خالی = هیچ نوعی قفل نمی‌شود.' },
  { key: 'ONLINE_EXAM_PLANNING_TYPES', env: 'AFAGH_ONLINE_EXAM_PLANNING_TYPES', group: 'آزمون آنلاین', label: 'انواع آزمونی که زمان شروعشان از جدول برنامه‌ریزی پیش‌پر شود', type: 'text', default: 'FINAL', help: 'کد انواع آزمون با ویرگول (مثلاً FINAL یا FINAL,MIDTERM). برای این انواع، زمان شروع از جدول برنامه‌ریزی امتحانات همان درس پیش‌پر می‌شود و استاد می‌تواند آن را ویرایش کند. خالی = غیرفعال (زمان دستی).' },
  { key: 'ONLINE_EXAM_MAX_DURATION_MINUTES', env: 'AFAGH_ONLINE_EXAM_MAX_DURATION_MINUTES', group: 'آزمون آنلاین', label: 'حداکثر مدت آزمون رسمی (دقیقه)', type: 'number', default: '120', help: 'فاصلهٔ شروع تا پایان آزمون‌های رسمی (پایان‌ترم/میان‌ترم) نباید از این مقدار بیشتر باشد.' },
  { key: 'ONLINE_EXAM_TARGET_TOTAL_SCORE', env: 'AFAGH_ONLINE_EXAM_TARGET_TOTAL_SCORE', group: 'آزمون آنلاین', label: 'نمرهٔ کل آزمون (مجموع بارم سؤالات)', type: 'number', default: '20', help: 'مجموع بارم سؤالات آزمون باید برابر این مقدار باشد؛ در غیر این صورت در بخش سؤالات هشدار داده می‌شود و انتشار انجام نمی‌شود. ۰ = بدون بررسی.' },
  { key: 'ONLINE_EXAM_STRICT_SEB_REQUIRED', env: 'AFAGH_ONLINE_EXAM_STRICT_SEB_REQUIRED', group: 'آزمون آنلاین', label: 'اجبار مرورگر امن (SEB) در آزمون‌های با قفل STRICT', type: 'boolean', default: '1', help: '۱ (پیش‌فرض/امن) = آزمون‌های STRICT بدون هدرهای معتبر SEB مسدود می‌شوند (دانشجو باید با Safe Exam Browser و فایل پیکربندی وارد شود). ۰ = فقط رخداد ناهم‌خوانی ثبت می‌شود و دسترسی ادامه می‌یابد (fallback سازگاری موبایل/استثنا). عدم تطابق کلید/امضای SEB در هر دو حالت مسدود است.' },
  { key: 'ONLINE_EXAM_WEBCAM_RETENTION_DAYS', env: 'AFAGH_ONLINE_EXAM_WEBCAM_RETENTION_DAYS', group: 'آزمون آنلاین', label: 'مدت نگهداشت تصاویر وب‌کم آزمون (روز)', type: 'number', default: '30', help: 'تصاویر وب‌کم بعد از این تعداد روز به‌صورت خودکار پاک می‌شوند (cron پاکسازی). عدد کمتر = حریم خصوصی بیشتر. روی تصاویر جدید اعمال می‌شود؛ تصاویر ثبت‌شده قبلی تاریخ انقضای خود را نگه می‌دارند.' },
  { key: 'SCHED_WARN_CHANNELS', env: 'SCHED_WARN_CHANNELS', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کانال‌های ارسال هشدار زمان‌بندی‌شده', type: 'text', default: '', help: 'با ویرگول (INAPP,SMS,TELEGRAM,BALE,EITAA,SOROUSH,IGAP)؛ خالی = همهٔ کانال‌های فعال' },
  { key: 'GREET_TERM_CHANNELS', env: 'GREET_TERM_CHANNELS', group: 'پیامک و ربات‌های پیام‌رسان', label: 'کانال‌های تبریک شروع ترم', type: 'text', default: 'INAPP', help: 'پیش‌فرض فقط داخل‌پورتال (بدون هزینهٔ پیامک برای ارسال انبوه)' },
  { key: 'GREET_BIRTHDAY_TEXT', env: 'GREET_BIRTHDAY_TEXT', group: 'پیامک و ربات‌های پیام‌رسان', label: 'متن تبریک تولد', type: 'textarea', default: '🎂 {name} عزیز، تولدت مبارک! دانشگاه آفاق برایت سالی سرشار از موفقیت آرزو می‌کند.', help: '{name} = نام کوچک؛ اگر نام ثبت نباشد «دوست عزیز» گذاشته می‌شود' },
  { key: 'GREET_TERM_TEXT', env: 'GREET_TERM_TEXT', group: 'پیامک و ربات‌های پیام‌رسان', label: 'متن تبریک شروع ترم', type: 'textarea', default: '🎓 سال تحصیلی جدید ({term}) آغاز شد! دانشگاه آفاق نیمسالی موفق برایتان آرزو می‌کند. برنامهٔ کلاسی خود را در پورتال ببینید.', help: '{term} = عنوان ترم (مثل نیمسال اول ۱۴۰۵)' },
  { key: 'ALUMNI_FEE_TRANSCRIPT', env: 'ALUMNI_FEE_TRANSCRIPT', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'هزینهٔ ریزنمرات رسمی (ریال)', type: 'number', default: '0' },
  { key: 'ALUMNI_FEE_RELEASE', env: 'ALUMNI_FEE_RELEASE', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'هزینهٔ آزادسازی مدرک (ریال)', type: 'number', default: '0' },
  { key: 'ALUMNI_FEE_TRANSLATION', env: 'ALUMNI_FEE_TRANSLATION', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'هزینهٔ تأییدیه برای دارالترجمه (ریال)', type: 'number', default: '0' },
  { key: 'ALUMNI_FEE_DUPLICATE', env: 'ALUMNI_FEE_DUPLICATE', group: 'فارغ‌التحصیلی و صدور مدارک', label: 'هزینهٔ صدور المثنی (ریال)', type: 'number', default: '0' },

  // ── پایان‌نامه و دفاع ──
  // این کلید‌ها رفتار جریان فعلی پایان‌نامه را تغییر نمی‌دهند مگر صریحاً
  // روشن شوند؛ پیش‌فرض همه «خاموش» است تا استقرار تدریجی ممکن باشد.
  { key: 'THESIS_QUOTA_ENABLED', env: 'THESIS_QUOTA_ENABLED', group: 'پایان‌نامه و دفاع', label: 'فعال‌بودن سهمیهٔ راهنمایی استاد', type: 'boolean', default: 'false', help: 'روشن = ظرفیت راهنمایی هر استاد در هر رشته/سال تحصیلی اعمال می‌شود و دانشجو فقط استاد دارای ظرفیت را می‌بیند' },
  { key: 'THESIS_REQUEST_ENABLED', env: 'THESIS_REQUEST_ENABLED', group: 'پایان‌نامه و دفاع', label: 'فعال‌سازی جریان درخواست/رزرو استاد راهنما', type: 'boolean', default: 'false', help: 'خاموش = انتخاب استاد مثل قبل آزاد است. روشن = دانشجو باید از مسیر درخواست/ظرفیت استاد را انتخاب کند و تأیید استاد/کارشناس الزامی می‌شود؛ رفتار قدیمی حفظ می‌شود تا زمان روشن شدن فلگ.' },
  { key: 'THESIS_QUOTA_YEAR_BASIS', env: 'THESIS_QUOTA_YEAR_BASIS', group: 'پایان‌نامه و دفاع', label: 'مبنای سال ظرفیت راهنمایی', type: 'select', default: 'ACADEMIC_YEAR', options: [
    { value: 'ACADEMIC_YEAR', label: 'سال تحصیلی' },
    { value: 'STUDENT_ENTRY_YEAR', label: 'سال ورود دانشجو' },
  ], help: 'ACADEMIC_YEAR = ظرفیت بر اساس سال تحصیلی ترم. STUDENT_ENTRY_YEAR = ظرفیت بر اساس سال ورود دانشجو؛ دانشجو سهمیهٔ ورودی خودش را می‌بیند.' },
  { key: 'THESIS_QUOTA_ALLOW_OTHER_ENTRY_YEARS', env: 'THESIS_QUOTA_ALLOW_OTHER_ENTRY_YEARS', group: 'پایان‌نامه و دفاع', label: 'اجازهٔ مشاهده/درخواست سهمیهٔ ورودی‌های دیگر', type: 'boolean', default: 'false', help: 'وقتی مبنا «سال ورود دانشجو» است: در صورت روشن بودن، ادمین می‌تواند اجازه دهد دانشجو سهمیهٔ ورودی‌های دیگر را هم ببیند/درخواست دهد.' },
  { key: 'THESIS_QUOTA_REQUIRE_APPROVAL', env: 'THESIS_QUOTA_REQUIRE_APPROVAL', group: 'پایان‌نامه و دفاع', label: 'الزام تأیید سهمیه توسط معاون آموزش', type: 'boolean', default: 'true', help: 'روشن = پیشنهاد مدیر گروه تا تأیید معاون آموزش قابل استفاده نیست؛ خاموش = پیشنهاد مدیر گروه مستقیماً معتبر می‌شود' },
  { key: 'THESIS_DEFAULT_SUPERVISOR_CAPACITY', env: 'THESIS_DEFAULT_SUPERVISOR_CAPACITY', group: 'پایان‌نامه و دفاع', label: 'ظرفیت پیشنهادی پیش‌فرض هر استاد', type: 'number', default: '5', help: 'فقط مقدار اولیهٔ فرم پیشنهاد مدیر گروه است؛ سقف نهایی را معاون آموزش تعیین می‌کند' },
  { key: 'THESIS_SUPERVISOR_DECISION_SLA_DAYS', env: 'THESIS_SUPERVISOR_DECISION_SLA_DAYS', group: 'پایان‌نامه و دفاع', label: 'مهلت پاسخ استاد به درخواست دانشجو (روز)', type: 'number', default: '7', help: 'پس از این مدت یادآوری ارسال می‌شود؛ ظرفیت به‌صورت خودکار آزاد نمی‌شود' },
  { key: 'THESIS_SUPERVISOR_ESCALATION_DAYS', env: 'THESIS_SUPERVISOR_ESCALATION_DAYS', group: 'پایان‌نامه و دفاع', label: 'مهلت ارجاع درخواست بی‌پاسخ به مدیر گروه (روز)', type: 'number', default: '14', help: 'پس از این مدت به مدیر گروه اطلاع داده می‌شود؛ تصمیم نهایی همچنان دستی است' },
  { key: 'THESIS_ENROLLMENT_GATE_MODE', env: 'THESIS_ENROLLMENT_GATE_MODE', group: 'پایان‌نامه و دفاع', label: 'نحوهٔ کنترل اخذ درس پایان‌نامه', type: 'select', default: 'STRICT', options: [
    { value: 'STRICT', label: 'سختگیرانه — بدون اخذ درس THESIS درخواست ثبت نمی‌شود' },
    { value: 'WARN', label: 'هشدار — ثبت می‌شود ولی به دانشجو و کارشناس هشدار داده می‌شود' },
    { value: 'OFF', label: 'خاموش — کنترل انجام نمی‌شود' },
  ], help: 'مبنای کنترل: وجود ثبت‌نام فعال در ترم جاری برای درس با نوع THESIS (یا نقش THESIS در چارت)' },
  { key: 'THESIS_RESEARCH_AREAS_ENABLED', env: 'THESIS_RESEARCH_AREAS_ENABLED', group: 'پایان‌نامه و دفاع', label: 'نمایش حوزه‌های پژوهشی استاد به دانشجو', type: 'boolean', default: 'true', help: 'انتخاب حوزه توسط دانشجو اختیاری است؛ خاموش = حوزه‌ها فقط در پنل استاد دیده می‌شوند' },
  { key: 'THESIS_REQUIRED_DOCUMENTS', env: 'THESIS_REQUIRED_DOCUMENTS', group: 'پایان‌نامه و دفاع', label: 'مدارک الزامی هنگام ثبت عنوان', type: 'text', default: 'PROPOSAL,SUPPORT_LETTER', help: 'کد‌های مدارک با ویرگول: PROPOSAL (پروپوزال)، SUPPORT_LETTER (حمایت سازمانی)، IP_ASSIGNMENT (واگذاری حقوق)، SIMILARITY (همانندجویی). خالی = بدون الزام' },
  { key: 'THESIS_SUPERVISION_REMUNERATION_RIALS', env: 'THESIS_SUPERVISION_REMUNERATION_RIALS', group: 'پایان‌نامه و دفاع', label: 'حق‌الزحمهٔ پایهٔ هر پایان‌نامه (ریال)', type: 'number', default: '0', help: 'مبلغِ پایه‌ای که بین اعضای تیمِ راهنمایی (راهنما/راهنمای دوم/مشاور) به نسبتِ درصدِ مشارکت تقسیم می‌شود و در فیشِ حقوقی ترمِ قطعی‌شدنِ درخواست می‌نشیند. صفر = ویژگی خاموش' },
  { key: 'THESIS_TRANSCRIPT_PRINT_TEAM', env: 'THESIS_TRANSCRIPT_PRINT_TEAM', group: 'پایان‌نامه و دفاع', label: 'چاپ کل تیم راهنمایی روی کارنامه', type: 'boolean', default: 'false', help: 'خاموش (پیش‌فرض) = فقط «استاد راهنمای اول» روی کارنامه چاپ می‌شود. روشن = راهنمای دوم و مشاوران هم با نقششان چاپ می‌شوند' },

  { key: 'DEFENSE_JURY_CONFIG_ENABLED', env: 'DEFENSE_JURY_CONFIG_ENABLED', group: 'پایان‌نامه و دفاع', label: 'فعال‌بودن پیکربندی ترکیب هیأت داوران', type: 'boolean', default: 'false', help: 'روشن = حداقل/حداکثر داور داخلی و خارجی از تنظیمات خوانده و هنگام زمان‌بندی اعتبارسنجی می‌شود' },
  { key: 'DEFENSE_JURY_MIN_INTERNAL', env: 'DEFENSE_JURY_MIN_INTERNAL', group: 'پایان‌نامه و دفاع', label: 'حداقل داور داخلی', type: 'number', default: '1' },
  { key: 'DEFENSE_JURY_MAX_INTERNAL', env: 'DEFENSE_JURY_MAX_INTERNAL', group: 'پایان‌نامه و دفاع', label: 'حداکثر داور داخلی', type: 'number', default: '3' },
  { key: 'DEFENSE_JURY_MIN_EXTERNAL', env: 'DEFENSE_JURY_MIN_EXTERNAL', group: 'پایان‌نامه و دفاع', label: 'حداقل داور خارجی', type: 'number', default: '1' },
  { key: 'DEFENSE_JURY_MAX_EXTERNAL', env: 'DEFENSE_JURY_MAX_EXTERNAL', group: 'پایان‌نامه و دفاع', label: 'حداکثر داور خارجی', type: 'number', default: '2' },
  { key: 'EXTERNAL_JUROR_ENABLED', env: 'EXTERNAL_JUROR_ENABLED', group: 'پایان‌نامه و دفاع', label: 'فعال‌بودن داور خارجی (حساب کاربری مستقل)', type: 'boolean', default: 'false', help: 'روشن = داور خارجی می‌تواند دعوت شود، حساب بسازد و فرم دفاع را امضا کند' },
  { key: 'DEFENSE_SIGNATURE_MODE', env: 'DEFENSE_SIGNATURE_MODE', group: 'پایان‌نامه و دفاع', label: 'روش احراز هویت امضای فرم دفاع', type: 'select', default: 'ACCOUNT_AND_OTP', options: [
    { value: 'ACCOUNT_AND_OTP', label: 'ورود به حساب + کد یکبارمصرف' },
    { value: 'ACCOUNT_OTP_AND_SESSION_CODE', label: 'ورود به حساب + کد یکبارمصرف + کد جلسهٔ دفاع' },
  ], help: 'برای داور خارجی و اعضای هیأت؛ کد جلسه توسط کارشناس در روز دفاع صادر می‌شود' },
  { key: 'DEFENSE_FORMS_ENABLED', env: 'DEFENSE_FORMS_ENABLED', group: 'پایان‌نامه و دفاع', label: 'فعال‌بودن فرم‌های الکترونیکی دفاع', type: 'boolean', default: 'false', help: 'روشن = صورت‌جلسه و فرم ارزشیابی از قالب‌های سیستمی ساخته و امضا می‌شوند' },
  { key: 'DEFENSE_DEFAULT_FORM_MODE', env: 'DEFENSE_DEFAULT_FORM_MODE', group: 'پایان‌نامه و دفاع', label: 'حالت پیش‌فرض فرم دفاع', type: 'select', default: 'DIGITAL', options: [
    { value: 'DIGITAL', label: 'دیجیتال — امضای الکترونیکی' },
    { value: 'HYBRID', label: 'ترکیبی — امضای دیجیتال + بارگذاری اسکن' },
    { value: 'MANUAL', label: 'دستی — فقط بارگذاری اسکن و تأیید کارشناس' },
  ] },
  { key: 'DEFENSE_OBSERVATION_ENABLED', env: 'DEFENSE_OBSERVATION_ENABLED', group: 'پایان‌نامه و دفاع', label: 'الزام شرکت در جلسات دفاع قبل از دفاع', type: 'boolean', default: 'false' },
  { key: 'DEFENSE_OBSERVATION_MIN_COUNT', env: 'DEFENSE_OBSERVATION_MIN_COUNT', group: 'پایان‌نامه و دفاع', label: 'حداقل تعداد جلسات دفاع مشاهده‌شده', type: 'number', default: '2' },
  { key: 'DEFENSE_OBSERVATION_SCOPE', env: 'DEFENSE_OBSERVATION_SCOPE', group: 'پایان‌نامه و دفاع', label: 'دامنهٔ پذیرش جلسات مشاهده‌شده', type: 'select', default: 'SAME_MAJOR', options: [
    { value: 'SAME_MAJOR', label: 'همان رشته' },
    { value: 'SAME_DEPARTMENT', label: 'همان گروه آموزشی' },
    { value: 'SAME_FACULTY', label: 'همان دانشکده' },
    { value: 'ANY', label: 'هر جلسهٔ دفاع دانشگاه' },
  ] },
  { key: 'THESIS_COMPENSATION_ENABLED', env: 'THESIS_COMPENSATION_ENABLED', group: 'پایان‌نامه و دفاع', label: 'فعال‌بودن دفتر حق‌الزحمهٔ پایان‌نامه', type: 'boolean', default: 'false', help: 'مستقل از حقوق و دستمزد؛ پرداخت داور/راهنما/مشاور با قواعد قابل تنظیم' },
  { key: 'THESIS_COMPENSATION_REQUIRE_IRANDOC', env: 'THESIS_COMPENSATION_REQUIRE_IRANDOC', group: 'پایان‌نامه و دفاع', label: 'الزام ایرانداک برای پرداخت نهایی راهنما', type: 'boolean', default: 'true', help: 'خاموش = پرداخت نهایی راهنما بدون انتظار برای تأیید ایرانداک ممکن است' },
  { key: 'THESIS_COMPENSATION_REQUIRE_CORRECTIONS', env: 'THESIS_COMPENSATION_REQUIRE_CORRECTIONS', group: 'پایان‌نامه و دفاع', label: 'الزام تأیید اصلاحات برای پرداخت نهایی راهنما', type: 'boolean', default: 'true' },

  // ── گردش کار و حق‌التدریس ──
  { key: 'WORKFLOW_WEBHOOK_URL', env: 'WORKFLOW_WEBHOOK_URL', group: 'گردش کار و حق‌التدریس', label: 'وب‌هوک رویداد‌های گردش کار', type: 'url', default: '', help: 'خالی = فقط هندلر‌های داخلی. در صورت پر بودن، خلاصهٔ هر رویداد به این نشانی POST می‌شود' },
  { key: 'REQ_TRACKING_PREFIX', env: 'REQ_TRACKING_PREFIX', group: 'گردش کار و حق‌التدریس', label: 'پیشوند کد رهگیری درخواست‌ها', type: 'text', default: 'REQ' },
  { key: 'FA_YEAR', env: 'FA_YEAR', group: 'گردش کار و حق‌التدریس', label: 'سال مالی/تحصیلی (شمسی)', type: 'text', default: '', help: 'خالی = محاسبهٔ خودکار از تاریخ روز؛ برای سال تحصیلی خاص عدد وارد کنید (مثلاً ۱۴۰۵)' },
  // نرخ پایهٔ ساعتی قرارداد حق‌التدریس. تا امروز این کلید در فهرست تنظیمات
  // *نبود* و contract-engine آن را صدا می‌زد؛ getSetting برای کلید ناشناخته
  // پرتاب می‌کند، پس مقدار پیش‌فرضِ کنارِ فراخوان هرگز اجرا نمی‌شد و صفحهٔ
  // «قرارداد من» برای هر استاد خطای ۵۰۰ می‌داد.
  { key: 'PREVIOUS_TICKET_TOKEN_SECRET', env: 'PREVIOUS_TICKET_TOKEN_SECRET', group: 'زیرساخت (فقط ENV)', label: 'کلید پیشین امضای بلیت (چرخش کلید)', type: 'secret', default: '', envOnly: true, help: 'هنگام تعویض کلید امضا، کلید قبلی اینجا می‌ماند تا بلیت‌های صادرشده تا پایان ترم معتبر بمانند' },
  { key: 'CONTRACT_TAX_PERCENT', env: 'AFAGH_CONTRACT_TAX_PERCENT', group: 'گردش کار و حق‌التدریس', label: 'درصد کسر مالیات قرارداد', type: 'number', default: '10' },
  { key: 'CONTRACT_INSURANCE_PERCENT', env: 'AFAGH_CONTRACT_INSURANCE_PERCENT', group: 'گردش کار و حق‌التدریس', label: 'درصد کسر بیمهٔ قرارداد', type: 'number', default: '7' },
  { key: 'HOURLY_RATE_TMN', env: 'AFAGH_HOURLY_RATE_TMN', group: 'گردش کار و حق‌التدریس', label: 'نرخ پایهٔ هر ساعت تدریس (تومان)', type: 'number', default: '850000', help: 'مبنای برآورد مبلغ قرارداد حق‌التدریس، وقتی نرخ اختصاصیِ مرتبهٔ علمی در جدول نرخ‌ها ثبت نشده باشد' },
  { key: 'CONTRACT_MINUTES_PER_UNIT', env: 'AFAGH_CONTRACT_MINUTES_PER_UNIT', group: 'گردش کار و حق‌التدریس', label: 'دقیقهٔ قابل‌احتساب هر واحد در هفته', type: 'number', default: '0', help: 'صفر = همان ساعت واقعی جدول (رفتار فعلی)؛ مثلاً ۶۰ یعنی هر واحد یک ساعت کامل برای استاد حساب می‌شود حتی اگر کلاس ۴۵ دقیقه برگزار شود' },
  { key: 'PAYROLL_TERM_SESSIONS', env: 'PAYROLL_TERM_SESSIONS', group: 'گردش کار و حق‌التدریس', label: 'جلسات مبنای ترم (حق‌التدریس)', type: 'number', default: '16', help: 'مبنای تناسب کسر غیبت، وقتی برای کلاس هیچ جلسه‌ای ثبت نشده باشد' },
  { key: 'PAYROLL_MIDTERM_PERCENT', env: 'PAYROLL_MIDTERM_PERCENT', group: 'گردش کار و حق‌التدریس', label: 'درصد علی‌الحساب میان‌ترم', type: 'number', default: '40' },
  { key: 'PAYROLL_CROWDED_THRESHOLD', env: 'PAYROLL_CROWDED_THRESHOLD', group: 'گردش کار و حق‌التدریس', label: 'حدنصاب کلاس پرجمعیت (نفر)', type: 'number', default: '40' },
  { key: 'PAYROLL_CROWDED_STEP', env: 'PAYROLL_CROWDED_STEP', group: 'گردش کار و حق‌التدریس', label: 'گام پلکانی پرجمعیت (نفر)', type: 'number', default: '25', help: 'به‌ازای هر این تعداد نفر بالای حدنصاب، یک پله به ضریب اضافه می‌شود؛ مثلاً ۲۵ یعنی ۶۵ نفر = ۱ پله، ۹۰ نفر = ۲ پله' },
  { key: 'PAYROLL_CROWDED_STEP_UP', env: 'PAYROLL_CROWDED_STEP_UP', group: 'گردش کار و حق‌التدریس', label: 'افزایش ضریب هر پلهٔ پرجمعیت', type: 'number', default: '0', help: 'صفر = رفتار فعلی (یک جهش ثابت)؛ مثلاً 0.05 یعنی هر پله ۵٪ به ضریب اضافه می‌کند' },
  { key: 'PAYROLL_RATE_FRACTION', env: 'PAYROLL_RATE_FRACTION', group: 'گردش کار و حق‌التدریس', label: 'سوییچ نرخ کسری از حکم (۱/N)', type: 'boolean', default: 'false', help: 'روشن = نرخ هر واحد از تقسیم مبنای حکم قرارداد بر مقسوم می‌آید؛ خاموش = جدول نرخ ثابت مرتبهٔ علمی. استاد بدون مبنای حکم همیشه از جدول می‌خواند' },
  { key: 'PAYROLL_RATE_DIVISOR', env: 'PAYROLL_RATE_DIVISOR', group: 'گردش کار و حق‌التدریس', label: 'مقسوم نرخ کسری (N)', type: 'number', default: '50', help: 'نرخ = مبنای حکم ÷ این عدد؛ مثلاً ۵۰ یعنی یک‌پنجاهم حکم' },
  { key: 'PAYROLL_COEF_PRACTICAL', env: 'PAYROLL_COEF_PRACTICAL', group: 'گردش کار و حق‌التدریس', label: 'نام ردیف ضریب درس عملی', type: 'text', default: 'ضریب درس عملی', help: 'نام ردیف در جدول teaching_coefficients؛ مقدار از همان جدول خوانده می‌شود' },
  { key: 'PAYROLL_COEF_MS_LEVEL', env: 'PAYROLL_COEF_MS_LEVEL', group: 'گردش کار و حق‌التدریس', label: 'نام ردیف ضریب مقطع ارشد', type: 'text', default: 'ضریب مقطع ارشد' },
  { key: 'PAYROLL_COEF_CROWDED', env: 'PAYROLL_COEF_CROWDED', group: 'گردش کار و حق‌التدریس', label: 'نام ردیف ضریب کلاس جمعی', type: 'text', default: 'ضریب کلاس جمعی (>۴۰ نفر)' },
  { key: 'PAYROLL_MS_COURSE_PREFIX', env: 'PAYROLL_MS_COURSE_PREFIX', group: 'گردش کار و حق‌التدریس', label: 'پیشوند کد دروس کارشناسی ارشد', type: 'text', default: '21', help: 'کد دروسی که با این رقم شروع می‌شوند مشمول ضریب مقطع ارشد‌اند (با ویرگول)' },

  // ── سردر برنامهٔ هفتگی ──
  { key: 'WEEKLY_BOARD_PROF_TITLE', env: 'WEEKLY_BOARD_PROF_TITLE', group: 'سردر برنامهٔ هفتگی', label: 'لقب احترام استاد در سردر', type: 'boolean', default: 'true', help: 'استادیار و بالاتر «دکتر» + مهندس برای فنی' },
  { key: 'WEEKLY_BOARD_GENDER_HONORIFIC', env: 'WEEKLY_BOARD_GENDER_HONORIFIC', group: 'سردر برنامهٔ هفتگی', label: 'پیشوند «جناب آقای / سرکار خانم» در سردر', type: 'boolean', default: 'false', help: 'خاموش = فقط مرتبه علمی (دکتر / مهندس) بدون پیشوند جنسیتی تا نام استاد در چاپ کامل جا شود. روشن = افزودن جناب آقای / سرکار خانم' },
  { key: 'WEEKLY_BOARD_SHOW_FIRSTNAME', env: 'WEEKLY_BOARD_SHOW_FIRSTNAME', group: 'سردر برنامهٔ هفتگی', label: 'چاپ نام کوچک استاد در سردر', type: 'boolean', default: 'true', help: 'خاموش = فقط نام خانوادگی (با لقب). مثلاً «دکتر میکی» به‌جای «دکتر مرضیه میکی»' },
  { key: 'WEEKLY_BOARD_SHORT_HONORIFIC', env: 'WEEKLY_BOARD_SHORT_HONORIFIC', group: 'سردر برنامهٔ هفتگی', label: 'لقب کامل در سردر (سرکار/جناب)', type: 'boolean', default: 'false', help: 'پیش‌فرض خاموش است: فقط «خانم/آقای» چاپ می‌شود (کوتاه و مناسب چاپ). روشن = «سرکار خانم/جناب آقای» (طولانی)' },
  { key: 'WEEKLY_BOARD_HOUR_FROM', env: 'WEEKLY_BOARD_HOUR_FROM', group: 'سردر برنامهٔ هفتگی', label: 'ساعتِ شروعِ محور زمانِ سردر (پیش‌فرض ۸)', type: 'number', default: '8', help: 'پیش‌فرضِ بازهٔ محور زمانِ پوستر درب کلاس. در خودِ صفحهٔ «تابلوی هفتگی» با انتخاب «محور زمان از/تا» قابل تغییر است و آن انتخاب بر این تنظیم مقدم است' },
  { key: 'WEEKLY_BOARD_HOUR_TO', env: 'WEEKLY_BOARD_HOUR_TO', group: 'سردر برنامهٔ هفتگی', label: 'ساعتِ پایانِ محور زمانِ سردر (پیش‌فرض ۲۰)', type: 'number', default: '20', help: 'اگر کلاس‌های دانشگاه تا ۱۸ است، ۱۸ بگذارید تا نیمهٔ شبِ پوستر فضای خالی نباشد. حداکثر بازه ۱۸ ساعت است' },

  // ── امنیت ورود و نظارت ──
  { key: 'SESSION_LOCK_MINUTES', env: 'SESSION_LOCK_MINUTES', group: 'امنیت ورود و نظارت', label: 'قفل خودکار بیکاری (دقیقه)', type: 'number', default: '15', help: 'پس از این مدت بی‌تعاملی، صفحه قفل و رمز دوباره خواسته می‌شود. ۰ = غیرفعال' },
  { key: 'SESSION_LOCK_MINUTES_ROLES', env: 'SESSION_LOCK_MINUTES_ROLES', group: 'امنیت ورود و نظارت', label: 'سقف قفل بیکاری به تفکیک نقش (JSON)', type: 'text', default: '', help: 'مثال: {"ADMIN":30,"FINANCE_EXPERT":15,"STUDENT":0} — مقدار هر نقش جای سقف عمومی را می‌گیرد و ۰ یعنی برای آن نقش هرگز قفل نشود.' },
  { key: 'SESSION_REAUTH_MINUTES', env: 'SESSION_REAUTH_MINUTES', group: 'امنیت ورود و نظارت', label: 'ورود مجدد پس از غیبت طولانی (دقیقه)', type: 'number', default: '30', help: 'اگر بیش از این مدت از آخرین فعالیت گذشته باشد، نشستِ همین دستگاه بسته و به صفحهٔ ورود هدایت می‌شود (نه صفحهٔ قفل روی دادهٔ کهنه). مقدار مؤثر حداقل «قفل بیکاری + ۵ دقیقه» است. ۰ = غیرفعال' },
  { key: 'SESSION_REMEMBER_DAYS', env: 'SESSION_REMEMBER_DAYS', group: 'امنیت ورود و نظارت', label: 'مدت «این دستگاه را به خاطر بسپار» (روز)', type: 'number', default: '30', help: 'در صفحهٔ ورود، گزینهٔ «این دستگاه را به خاطر بسپار» نشست را تا این مدت باز نگه می‌دارد؛ روی این دستگاه قفل بیکاری و ورود مجدد پس از غیبت اعمال نمی‌شود و ورود روی دستگاه دیگر آن را نمی‌بندد. حداکثر ۳۶۵ روز. ۰ = حذف گزینه از صفحهٔ ورود' },
  { key: 'STUDENT_FORCE_PASSWORD_CHANGE', env: 'STUDENT_FORCE_PASSWORD_CHANGE', group: 'امنیت ورود و نظارت', label: 'الزام تغییر رمز در اولین ورود دانشجو', type: 'boolean', default: 'true', help: 'روشن: دانشجوی تازه‌پذیرش‌شده تا تغییر رمز اولیه به کارتابل راه ندارد. خاموش: فقط برای دانشجویان اجبار برداشته می‌شود؛ کارکنان همیشه ملزم به تغییر رمز اولیه‌اند' },
  { key: 'GRADE_EDIT_NOTIFY_BOARD', env: 'GRADE_EDIT_NOTIFY_BOARD', group: 'امنیت ورود و نظارت', label: 'اعلام تغییر نمره در کارتابل ادمین', type: 'boolean', default: 'true', help: 'نوار «فعالیت زندهٔ نمرات» (۳۰ دقیقهٔ اخیر) بالای کارتابل ادمین نمایش داده می‌شود' },
  { key: 'GRADE_EDIT_NOTIFY_MSG', env: 'GRADE_EDIT_NOTIFY_MSG', group: 'امنیت ورود و نظارت', label: 'پیام‌رسانِ تغییر نمره به مدیران', type: 'boolean', default: 'false', help: 'با هر ثبت نمره توسط کارشناس/ادمین، به مدیران دانشگاه پیام‌رسان اطلاع داده می‌شود' },
  { key: 'GRADE_CHANGE_NOTIFY_PROF', env: 'GRADE_CHANGE_NOTIFY_PROF', group: 'امنیت ورود و نظارت', label: 'اطلاع به استاد از تغییر نمره در ترم جاری', type: 'boolean', default: 'true', help: 'اگر در ترم جاری نمره‌ای از درس استادی توسط کارشناس/ادمین تغییر کرد، به خود استاد پیام‌رسان اطلاع داده می‌شود' },

  // ── ارزشیابی و هوش تجاری ──
  { key: 'EVAL_FLAG_THRESHOLD', env: 'EVAL_FLAG_THRESHOLD', group: 'ارزشیابی و هوش تجاری', label: 'آستانهٔ بحرانی نمرهٔ ارزشیابی استاد', type: 'number', default: '3.5', help: 'استاد زیر این نمره در داشبورد مدیریتی علامت می‌خورد' },
  { key: 'EVAL_FACILITY_REPAIR_THRESHOLD', env: 'EVAL_FACILITY_REPAIR_THRESHOLD', group: 'ارزشیابی و هوش تجاری', label: 'آستانهٔ ارجاع کلاس به تعمیرات', type: 'number', default: '3', help: 'اگر میانگین هر شاخص امکانات زیر این عدد باشد، کلاس نیازمند تعمیر گزارش می‌شود' },
  { key: 'EVAL_TREND_TERMS', env: 'EVAL_TREND_TERMS', group: 'ارزشیابی و هوش تجاری', label: 'تعداد دورهٔ روند ارزشیابی', type: 'number', default: '3', help: 'چند دورهٔ اخیر در نمودار روند نمایش داده شود' },
  { key: 'BI_WORDCLOUD_LIMIT', env: 'BI_WORDCLOUD_LIMIT', group: 'ارزشیابی و هوش تجاری', label: 'تعداد واژه در ابر کلمات', type: 'number', default: '18' },
  { key: 'BI_WORDCLOUD_MIN_LEN', env: 'BI_WORDCLOUD_MIN_LEN', group: 'ارزشیابی و هوش تجاری', label: 'حداقل طول واژه در ابر کلمات', type: 'number', default: '3' },
  { key: 'BI_STOPWORDS', env: 'BI_STOPWORDS', group: 'ارزشیابی و هوش تجاری', label: 'واژه‌های توقف (با ویرگول)', type: 'text', default: 'و,به,از,که,در,این,آن,با,را,برای,است,بود,شد,هم,نیز,تا,یا,اما,خیلی,بسیار,بر,دارد,می,های,یک,دو,سه,من,او,ما,شما,باید,نمی,کنم,کرد,کردم,کنند,مورد,همه,چون,اگر,روی,بی,هر,چه,می‌شود,بودن,کلاس,استاد,درس' },
  { key: 'TICKET_TOKEN_SECRET', env: 'TICKET_TOKEN_SECRET', group: 'ارزشیابی و هوش تجاری', label: 'کلید امضای توکن کارت‌های آزمون', type: 'secret', default: '', help: 'برای امضای HMAC توکن کارت ورود به جلسه؛ بدون آن توکن صادر نمی‌شود' },
  { key: 'EXAM_TICKET_TTL_MINUTES', env: 'EXAM_TICKET_TTL_MINUTES', group: 'ارزشیابی و هوش تجاری', label: 'اعتبار توکن کارت آزمون (دقیقه)', type: 'number', default: '180' },
  { key: 'ENROLL_CONFIRM_TTL_MINUTES', env: 'ENROLL_CONFIRM_TTL_MINUTES', group: 'ارزشیابی و هوش تجاری', label: 'اعتبار توکن تأییدیه انتخاب واحد (دقیقه)', type: 'number', default: '20160', help: 'مدت اعتبار QR تأییدیهٔ انتخاب واحد؛ پیش‌فرض ۲۰۱۶۰ دقیقه (۱۴ روز)' },
  { key: 'FINANCE_STMT_TTL_MINUTES', env: 'FINANCE_STMT_TTL_MINUTES', group: 'ارزشیابی و هوش تجاری', label: 'اعتبار توکن کارنامهٔ مالی (دقیقه)', type: 'number', default: '10080', help: 'مدت اعتبار QR کارنامهٔ مالی دانشجو؛ پیش‌فرض ۱۰۰۸۰ دقیقه (۷ روز)' },
  { key: 'TRANSCRIPT_TTL_MINUTES', env: 'TRANSCRIPT_TTL_MINUTES', group: 'ارزشیابی و هوش تجاری', label: 'اعتبار توکن کارنامهٔ تحصیلی (دقیقه)', type: 'number', default: '10080', help: 'مدت اعتبار QR کارنامهٔ تحصیلی دانشجو؛ پیش‌فرض ۱۰۰۸۰ دقیقه (۷ روز)' },
  { key: 'EXAM_GRADE_DEADLINE_DAYS', env: 'EXAM_GRADE_DEADLINE_DAYS', group: 'ارزشیابی و هوش تجاری', label: 'مهلت ثبت نمرهٔ امتحان (روز)', type: 'number', default: '5' },
  { key: 'GRADE_OBJECTION_DEADLINE', env: 'GRADE_OBJECTION_DEADLINE', group: 'ارزشیابی و هوش تجاری', label: 'مهلت اعتراض به نمره (YYYY-MM-DD) — خالی = پنجره بسته', type: 'text', default: '', help: 'تا پایان این روز (به وقت محلی) دانشجو می‌تواند به نمرات قطعی اعتراض کند؛ خالی بودن یعنی پنجره بسته و دکمه‌های اعتراض قفل می‌مانند.' },
  // ── قاعدهٔ اختیاری بارم امتحان ──
  // این تنظیم «راز» نیست؛ فقط پیکربندی سیاست آموزشی است و در پنل مدیر
  // (گروه ارزشیابی و هوش تجاری) قابل تغییر است. موتور امتحان در حال حاضر
  // آن را نمی‌خواند؛ پس تغییرش امروز هیچ رفتاری را عوض نمی‌کند.
  //   ۰  = بررسی خاموش است (پیش‌فرض فعلی؛ دقیقاً همان رفتار امروز)
  //   >۰ = مجموع بارم «میان‌ترم + پایان‌ترم» باید دقیقاً برابر این عدد باشد
  //        ۱۵ = مطابق DEFAULT_RUBRIC فعلی (۵+۱۰)
  //        ۲۰ = انتظار رایج «میان‌ترم + پایان‌ترم = ۲۰» (بارم پیش‌فرض فعلی
  //             را رد می‌کند و پیش از فعال‌سازی نیاز به تصمیم محصولی دارد)
  // ⚠ تغییر این مقدار در میانهٔ ترم می‌تواند بارم و نمرات درس‌های در حال
  //   اجرا را نامعتبر کند؛ فقط پیش از شروع ترم تغییر دهید.
  { key: 'EXAM_MIDTERM_FINAL_TARGET', env: 'AFAGH_EXAM_MIDTERM_FINAL_TARGET', group: 'ارزشیابی و هوش تجاری', label: 'هدف مجموع بارم میان‌ترم + پایان‌ترم (۰ = خاموش)', type: 'number', default: '0', help: '۰ = بررسی خاموش و رفتار فعلی حفظ می‌شود؛ عدد مثبت = مجموع دو جزء میان‌ترم و پایان‌ترم باید دقیقاً برابر آن باشد. ۱۵ مطابق بارم پیش‌فرض سامانه (۵+۱۰) است؛ ۲۰ انتظار رایج است ولی بارم پیش‌فرض فعلی را رد می‌کند. تغییر میان ترم می‌تواند بارم و نمرات درس‌های جاری را نامعتبر کند.' },
  { key: 'STUDENT_CARD_VALID_DAYS', env: 'STUDENT_CARD_VALID_DAYS', group: 'ارزشیابی و هوش تجاری', label: 'اعتبار کارت دانشجویی (روز)', type: 'number', default: '365' },

  // ── طراحی کارت دانشجو ──
  // این هشت کلید را فرمِ «طراحی کارت» (/admin/student-cards/design) با
  // پیش‌نمایش زنده می‌نویسد؛ صفحهٔ چاپ کارت هم دقیقاً از همین‌ها می‌خواند تا
  // آنچه مدیر طراحی می‌کند همان چیزی باشد که چاپ می‌شود.
  { key: 'STUDENT_CARD_TEMPLATE', env: 'STUDENT_CARD_TEMPLATE', group: 'طراحی کارت دانشجو', label: 'قالب کارت', type: 'select', default: 'CLASSIC', options: [
    { value: 'CLASSIC', label: 'کلاسیک — سربرگ خاکستری، رسمی و ساده' },
    { value: 'MODERN', label: 'مدرن — نوار رنگی و عکس بزرگ' },
    { value: 'MINIMAL', label: 'مینیمال — سفید، خط‌کشی نازک' },
  ], help: 'قالب پایهٔ چیدمان؛ پیش‌نمایش زنده در «طراحی کارت»' },
  { key: 'STUDENT_CARD_ACCENT', env: 'STUDENT_CARD_ACCENT', group: 'طراحی کارت دانشجو', label: 'رنگ اصلی کارت (HEX)', type: 'text', default: '#1e3a8a', help: 'مثال: #1e3a8a — در قالب مدرن/مینیمال برای نوار و عنوان استفاده می‌شود' },
  { key: 'STUDENT_CARD_HEADER', env: 'STUDENT_CARD_HEADER', group: 'طراحی کارت دانشجو', label: 'عنوان بالای کارت', type: 'text', default: 'کارت شناسایی دانشجویی' },
  { key: 'STUDENT_CARD_FOOTER', env: 'STUDENT_CARD_FOOTER', group: 'طراحی کارت دانشجو', label: 'متن پانویس کارت', type: 'text', default: 'این کارت امانت است و در صورت درخواست مأموران باید ارائه شود.' },
  { key: 'STUDENT_CARD_FIELDS', env: 'STUDENT_CARD_FIELDS', group: 'طراحی کارت دانشجو', label: 'فیلد‌های چاپی (با کاما)', type: 'text', default: 'studentCode,nationalCode,major,degree,entryYear,status,validUntil', help: 'کلید‌های مجاز: studentCode, nationalCode, major, degree, entryYear, status, validUntil' },
  { key: 'STUDENT_CARD_SHOW_PHOTO', env: 'STUDENT_CARD_SHOW_PHOTO', group: 'طراحی کارت دانشجو', label: 'نمایش عکس دانشجو', type: 'boolean', default: 'true' },
  { key: 'STUDENT_CARD_SHOW_QR', env: 'STUDENT_CARD_SHOW_QR', group: 'طراحی کارت دانشجو', label: 'نمایش QR استعلام هویت', type: 'boolean', default: 'true' },
  { key: 'STUDENT_CARD_SHOW_LOGO', env: 'STUDENT_CARD_SHOW_LOGO', group: 'طراحی کارت دانشجو', label: 'نمایش آرم دانشگاه', type: 'boolean', default: 'true' },
  { key: 'STUDENT_CARD_LOGO_POS', env: 'STUDENT_CARD_LOGO_POS', group: 'طراحی کارت دانشجو', label: 'جای آرم در سربرگ', type: 'select', default: 'start', options: [
    { value: 'start', label: 'راست (ابتدای کارت — پیش‌فرض)' },
    { value: 'center', label: 'وسط سربرگ' },
    { value: 'end', label: 'چپ (انتهای کارت)' },
  ] },
  { key: 'STUDENT_CARD_LOGO_MM', env: 'STUDENT_CARD_LOGO_MM', group: 'طراحی کارت دانشجو', label: 'اندازهٔ آرم (میلی‌متر)', type: 'number', default: '10', help: '۱۰ میلی‌متر برای کارت ID-1 مناسب است؛ بازهٔ مجاز ۶ تا ۲۵' },
  { key: 'STUDENT_CARD_WIDTH_MM', env: 'STUDENT_CARD_WIDTH_MM', group: 'طراحی کارت دانشجو', label: 'عرض کارت (میلی‌متر)', type: 'number', default: '85.6', help: 'استاندارد ID-1: عرض ۸۵٫۶ و ارتفاع ۵۳٫۹۸ میلی‌متر' },
  { key: 'STUDENT_CARD_HEIGHT_MM', env: 'STUDENT_CARD_HEIGHT_MM', group: 'طراحی کارت دانشجو', label: 'ارتفاع کارت (میلی‌متر)', type: 'number', default: '53.98', help: 'برای کارت عمودی، عرض و ارتفاع را جابه‌جا کنید' },
  { key: 'STUDENT_CARD_BG_OVERLAY', env: 'STUDENT_CARD_BG_OVERLAY', group: 'طراحی کارت دانشجو', label: 'پوشش سفید روی تصویر پس‌زمینه (٪)', type: 'number', default: '65', help: '۰ = تصویر کاملاً واضح، ۱۰۰ = کاملاً سفید؛ برای خوانایی متن ۵۰ تا ۷۵ مناسب است' },
  { key: 'STUDENT_CARD_DESIGNS', env: 'STUDENT_CARD_DESIGNS', group: 'طراحی کارت دانشجو', label: 'طراحی‌های ذخیره‌شده (JSON — داخلی)', type: 'textarea', default: '', hidden: true },
  { key: 'STUDENT_CARD_DEFAULT_DESIGN_ID', env: 'STUDENT_CARD_DEFAULT_DESIGN_ID', group: 'طراحی کارت دانشجو', label: 'شناسهٔ طراحی پیش‌فرض (داخلی)', type: 'text', default: '', hidden: true },
  { key: 'PERF_SLA_TARGET', env: 'PERF_SLA_TARGET', group: 'ارزشیابی و هوش تجاری', label: 'هدف پایبندی به ضرب‌الاجل (SLA) استاد', type: 'number', default: '90', help: 'درصد؛ مبنای نشان عملکرد و پاداش بهره‌وری' },
  { key: 'PERF_EVAL_TARGET', env: 'PERF_EVAL_TARGET', group: 'ارزشیابی و هوش تجاری', label: 'هدف نمرهٔ ارزشیابی استاد', type: 'number', default: '4', help: 'از ۵؛ مبنای نشان عملکرد و پاداش بهره‌وری' },
  { key: 'PERF_SESSION_HOLD_TARGET', env: 'PERF_SESSION_HOLD_TARGET', group: 'ارزشیابی و هوش تجاری', label: 'هدف نرخ برگزاری جلسات کلاس', type: 'number', default: '90', help: 'درصد جلسات برگزارشده از کل جلسات' },
  { key: 'PERF_INCENTIVE_PERCENT', env: 'PERF_INCENTIVE_PERCENT', group: 'ارزشیابی و هوش تجاری', label: 'ضریب تشویقی حق‌التدریس (درصد)', type: 'number', default: '10', help: 'پاداش بهره‌وری برای اساتید واجد شرایط' },
  { key: 'BI_CACHE_TTL_SECONDS', env: 'BI_CACHE_TTL_SECONDS', group: 'ارزشیابی و هوش تجاری', label: 'عمر کش گزارش‌های BI (ثانیه)', type: 'number', default: '300', help: 'صفر = همیشه محاسبهٔ تازه. داشبورد مدیریتی و ابر کلمات از این کش می‌خوانند' },

  // ── حضور و غیاب کلاس‌ها ──
  // چه کسی «تشکیل کلاس» را ثبت کند؟ استاد با اسکنِ QRِ سردر، یا کنترل‌کنندهٔ
  // حضور و غیاب، یا هر دو. مقدار‌ها: PROFESSOR | CONTROLLER | BOTH
  { key: 'ATTENDANCE_RECORDER_MODE', env: 'AFAGH_ATTENDANCE_RECORDER_MODE', group: 'حضور و غیاب کلاس‌ها', label: 'چه کسی حضورِ کلاس را ثبت کند؟', type: 'select', default: 'BOTH', options: [
    { value: 'BOTH', label: 'هر دو — استاد و کنترل‌کنندهٔ حضور (پیش‌فرض)' },
    { value: 'PROFESSOR', label: 'فقط خودِ استاد (اسکن QR سردر)' },
    { value: 'CONTROLLER', label: 'فقط کنترل‌کنندهٔ حضور و غیاب' },
  ], help: 'تعیین می‌کند چه کسی می‌تواند «تشکیل کلاس» را ثبت کند. حالت «فقط کنترل‌کننده» برای دانشگاه‌هایی است که می‌خواهند ثبت حضور کاملاً مستقل از استاد باشد.' },
  { key: 'ATTENDANCE_CONTROLLER_ROOM_SCOPED', env: 'AFAGH_ATTENDANCE_CONTROLLER_ROOM_SCOPED', group: 'حضور و غیاب کلاس‌ها', label: 'محدود بودن کنترل‌کننده به اتاق‌های تخصیص‌یافته', type: 'boolean', default: 'true', help: 'روشن = کنترل‌کننده فقط در اتاق‌هایی که در «تخصیص کارشناس به اتاق‌ها» به او سپرده شده می‌تواند ثبت کند. خاموش = همهٔ اتاق‌های دانشگاه خودش (مناسب دانشگاه‌های کوچک)' },

  // ── ساعت کلاس و برنامه‌ریزی (زنگ‌های آموزشی) ──
  // این پنج کلید، هم ماتریس «اعلام حضور استاد» و هم ماتریس برنامه‌ریزی مدیر گروه را
  // از یک منبع تغذیه می‌کنند؛ تغییرشان هر دو صفحه را هم‌تراز می‌کند.
  { key: 'SCHEDULE_DAY_START', env: 'AFAGH_SCHEDULE_DAY_START', group: 'ساعت کلاس و برنامه‌ریزی', label: 'شروع روز آموزشی', type: 'text', default: '08:00', help: 'قالب ۲۴ ساعته مثل 07:00 یا 08:00 — اولین زنگ از این ساعت شروع می‌شود' },
  { key: 'SCHEDULE_DAY_END', env: 'AFAGH_SCHEDULE_DAY_END', group: 'ساعت کلاس و برنامه‌ریزی', label: 'پایان روز آموزشی', type: 'text', default: '19:30', help: 'آخرین زنگ حداکثر تا این ساعت تمام می‌شود (مثل 19:00 یا 20:00)' },
  { key: 'SCHEDULE_SLOT_MINUTES', env: 'AFAGH_SCHEDULE_SLOT_MINUTES', group: 'ساعت کلاس و برنامه‌ریزی', label: 'طول هر زنگ (دقیقه)', type: 'select', default: '120', options: [
    { value: '60', label: '۶۰ دقیقه (۱ ساعته)' },
    { value: '90', label: '۹۰ دقیقه (۱٫۵ ساعته)' },
    { value: '100', label: '۱۰۰ دقیقه' },
    { value: '120', label: '۱۲۰ دقیقه (۲ ساعته — پیش‌فرض)' },
    { value: '135', label: '۱۳۵ دقیقه' },
    { value: '150', label: '۱۵۰ دقیقه (۲٫۵ ساعته)' },
  ], help: 'دانشگاه‌های مختلف زنگ ۱٫۵ یا ۲ ساعته دارند؛ با این کلید کل زنگ‌ها بازتولید می‌شوند' },
  { key: 'SCHEDULE_GAP_MINUTES', env: 'AFAGH_SCHEDULE_GAP_MINUTES', group: 'ساعت کلاس و برنامه‌ریزی', label: 'استراحت بین دو زنگ (دقیقه)', type: 'select', default: '0', options: [
    { value: '0', label: 'بدون فاصله (پیش‌فرض)' },
    { value: '5', label: '۵ دقیقه' },
    { value: '10', label: '۱۰ دقیقه' },
    { value: '15', label: '۱۵ دقیقه' },
    { value: '20', label: '۲۰ دقیقه' },
    { value: '30', label: '۳۰ دقیقه' },
  ], help: 'بین دو کلاسِ پشت‌سرهم معمولا ۱۰–۱۵ دقیقه استراحت میدهند؛ زنگِ بعدی از «پایان قبلی + این فاصله» شروع میشود و برنامهٔ حضور استاد و ماتریس‌ها همه از همین پیروی میکنند' },
  { key: 'SCHEDULE_BREAK_START', env: 'AFAGH_SCHEDULE_BREAK_START', group: 'ساعت کلاس و برنامه‌ریزی', label: 'شروع استراحت (نماز و ناهار)', type: 'text', default: '12:00', help: 'خالی بگذارید اگر دانشگاه استراحت میان‌روز ندارد' },
  { key: 'SCHEDULE_BREAK_END', env: 'AFAGH_SCHEDULE_BREAK_END', group: 'ساعت کلاس و برنامه‌ریزی', label: 'پایان استراحت (نماز و ناهار)', type: 'text', default: '13:30', help: 'در این بازه هیچ زنگی گذاشته نمی‌شود' },
  { key: 'SCHEDULE_BREAK_LABEL', env: 'AFAGH_SCHEDULE_BREAK_LABEL', group: 'ساعت کلاس و برنامه‌ریزی', label: 'عنوان ستون استراحت', type: 'text', default: 'نماز و ناهار', help: 'متن نمایشی روی ستون استراحت در ماتریس‌ها' },

  // ── اعلام حضور استاد ──
  // کنترلِ ادمین: برای «درخواست اعلام حضور ترم آینده از اساتید» (درخواست ۱۴۰۵/۰۸/۲۸)
  { key: 'AVAILABILITY_TERM_MODE', env: 'AFAGH_AVAILABILITY_TERM_MODE', group: 'اعلام حضور استاد', label: 'ترمِ باز برای اعلام حضور', type: 'select', default: 'ACTIVE', options: [
    { value: 'ACTIVE', label: 'فقط ترمِ فعال (پیش‌فرض)' },
    { value: 'NEXT', label: 'ترمِ فعال + ترمِ بعدی (درخواست ترم آینده)' },
    { value: 'ALL', label: 'همهٔ ترم‌ها باز' },
  ], help: 'در حالت NEXT استاد میتواند برای ترمِ بعدِ ترمِ فعال هم ماتریس حضور را پر کند؛ مناسبِ زمانی که مدیریت از اساتید میخواهد حضورِ ترم آینده را اعلام کنند' },

  // ── زیرساخت (فقط ENV) ──
  // ⚠ هیچ پیش‌فرضی در کد نگه داشته نمی‌شود تا پنل مدیر مقدار واقعی‌نما (اعتبارنامهٔ
  //   پیش‌فرض ضعیف) نمایش ندهد؛ این مقادیر فقط از ENV (فایل .env / متغیر محیطی
  //   داکر) خوانده می‌شوند و در نبود آن‌ها خالی نمایش داده می‌شوند.
  { key: 'DATABASE_URL', env: 'DATABASE_URL', group: 'زیرساخت (فقط ENV)', label: 'اتصال PostgreSQL', type: 'secret', default: '', envOnly: true, help: 'اجباری — باید از طریق ENV تنظیم شود؛ پیش‌فرضی در کد وجود ندارد' },
  { key: 'REDIS_URL', env: 'REDIS_URL', group: 'زیرساخت (فقط ENV)', label: 'اتصال Redis', type: 'text', default: '', envOnly: true, help: 'باید از طریق ENV تنظیم شود؛ پیش‌فرضی در کد وجود ندارد' },
  { key: 'S3_ENDPOINT', env: 'S3_ENDPOINT', group: 'زیرساخت (فقط ENV)', label: 'میزبان Object Storage', type: 'text', default: '', envOnly: true, help: 'باید از طریق ENV تنظیم شود؛ پیش‌فرضی در کد وجود ندارد' },
  { key: 'S3_PORT', env: 'S3_PORT', group: 'زیرساخت (فقط ENV)', label: 'پورت Object Storage', type: 'number', default: '', envOnly: true, help: 'باید از طریق ENV تنظیم شود؛ پیش‌فرضی در کد وجود ندارد' },
  { key: 'S3_BUCKET', env: 'S3_BUCKET', group: 'زیرساخت (فقط ENV)', label: 'نام باکت بایگانی', type: 'text', default: '', envOnly: true, help: 'باید از طریق ENV تنظیم شود؛ پیش‌فرضی در کد وجود ندارد' },
  { key: 'APP_PORT', env: 'PORT', group: 'زیرساخت (فقط ENV)', label: 'پورت لیسن سرویس وب', type: 'number', default: '', envOnly: true, help: 'باید از طریق ENV (متغیر PORT) تنظیم شود؛ پیش‌فرضی در کد وجود ندارد' },
];

export const SETTING_BY_KEY: Record<string, SettingDef> = Object.fromEntries(SETTING_DEFS.map(d => [d.key, d]));

export type SettingSource = 'db' | 'env' | 'default';

// ── کش کوتاه‌مدت درون‌پردازه‌ای ──
const CACHE_TTL_MS = 15_000;
let cache: { at: number; rows: Record<string, string> } | null = null;

async function dbSettings(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.rows;
  const rows: Record<string, string> = {};
  try {
    const res = await db.select().from(system_settings);
    for (const r of res) rows[r.key] = r.value;
  } catch {
    // جدول هنوز ساخته نشده (قبل از migrate) — با ENV/پیش‌فرض ادامه می‌دهیم
  }
  cache = { at: Date.now(), rows };
  return rows;
}

export function invalidateSettingsCache() {
  cache = null;
}

function envOf(def: SettingDef): string | undefined {
  const v = process.env[def.env];
  return v === undefined || v === '' ? undefined : v;
}

/** آیا این تنظیم از نوع secret است؟ (رمزنگاری در حالت استراحت برای همین‌هاست) */
export function isSecretDef(def: SettingDef | undefined): def is SettingDef {
  return def?.type === 'secret';
}

export function encryptSettingValue(def: SettingDef, value: string): string {
  if (!isSecretDef(def)) return value;
  if (!value) return value;
  if (isPiiCiphertext(value)) return value;
  return encryptPii(value);
}

/**
 * Decrypt a DB-stored setting value for secret defs.
 * - legacy plaintext: returned as-is (transparent migration on next save)
 * - ciphertext: decrypted; on any decrypt failure treat as missing (never leak ciphertext)
 */
export function decryptSettingValue(def: SettingDef, value: string): string | undefined {
  if (!isSecretDef(def)) return value;
  if (!value) return value;
  if (!isPiiCiphertext(value)) return value; // legacy plaintext
  try {
    return decryptPii(value);
  } catch (err) {
    console.warn(`[settings] failed to decrypt secret setting "${def.key}"; treating as missing`, err);
    return undefined;
  }
}

/** مقدار یک تنظیم با ترتیب دیتابیس ← ENV ← پیش‌فرض */
export async function getSetting(key: string): Promise<string> {
  const def = SETTING_BY_KEY[key];
  if (!def) throw new Error('تنظیم ناشناخته: ' + key);
  if (def.envOnly) return envOf(def) ?? def.default;
  const rows = await dbSettings();
  const fromDb = rows[key];
  if (fromDb !== undefined && fromDb !== '') {
    const decoded = decryptSettingValue(def, fromDb);
    if (decoded !== undefined && decoded !== '') return decoded;
    // decrypted to empty/missing (corrupt/tampered in prod) -> fall back to env/default
  }
  return envOf(def) ?? def.default;
}

/** نگاشت «کد فرم» → کلید تنظیمات مربوط به جایگاه‌های امضای همان فرم */
const SIGNER_KEYS: Record<string, string> = {
  'finance-report': 'SIGNERS_FINANCE_REPORTS',
  'edu-report': 'SIGNERS_EDU_REPORTS',
  'custom-report': 'SIGNERS_CUSTOM_REPORTS',
  transcript: 'SIGNERS_TRANSCRIPT',
  certificate: 'SIGNERS_CERTIFICATES',
  card: 'SIGNERS_CARDS',
};

/**
 * برچسب‌های امضای یک فرم، از «تنظیمات سامانه».
 * فرم‌های تازه فقط کافی است یک کلید به `SIGNER_KEYS` و یک `SettingDef`
 * اضافه کنند؛ نیازی به دستکاری کامپوننت چاپ نیست.
 */
export async function getFormSigners(form: string): Promise<string[]> {
  const key = SIGNER_KEYS[form];
  if (!key) return [];
  const raw = await getSetting(key).catch(() => '');
  return raw.split(/[|\n\r,،]+/).map(s => s.trim()).filter(Boolean).slice(0, 6);
}

export async function getSettings<T extends readonly string[]>(keys: T): Promise<Record<T[number], string>> {
  const out = {} as Record<T[number], string>;
  await dbSettings();
  for (const k of keys) out[k as T[number]] = await getSetting(k);
  return out;
}

export async function getNumber(key: string, fallback = 0): Promise<number> {
  const n = Number(await getSetting(key));
  return Number.isFinite(n) ? n : fallback;
}

export async function getBool(key: string): Promise<boolean> {
  const v = (await getSetting(key)).trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

// ── مقطع دارای پایان‌نامه ──
// کد‌های واقعی مقاطع در `degree-configs.ts` این‌ها هستند: BS | MS | AD | PHD.
// کد‌های وارداتی/قدیمی هم با نام‌های MSC، MA و MENG می‌آیند؛ همهٔ آن‌ها یک
// «کارشناسی ارشد» هستند و باید پایان‌نامه/ایرانداک داشته باشند.
//
// ⚠ چرا این مجموعه در کد ثابت است: پیش‌فرض تنظیمات `MSC,PHD` بود و مقایسهٔ
//   خامِ رشته‌ای، دانشجوی `MS` را بی‌پایان‌نامه می‌کرد؛ یعنی `thesisRequired=0`
//   و `irandocStatus='SKIPPED'` و عبور بی‌قید از مرحلهٔ ایرانداک. این مجموعه
//   تضمین می‌کند پیش‌فرضِ امن حتی بدون تغییر تنظیمات برقرار باشد.
const THESIS_DEGREE_CODES = new Set(['MS', 'MSC', 'MA', 'MENG', 'PHD']);

/** نرمال‌سازی کد مقطع: trim + upper + حذف فاصله/نقطه/خط تیره (`M.Sc.` → `MSC`) */
function normalizeDegreeCode(code: string | null | undefined): string {
  return String(code ?? '').trim().toUpperCase().replace(/[\s.\-_]+/g, '');
}

/**
 * آیا این کد مقطع پایان‌نامه/استعلام ایرانداک دارد؟
 *
 * @param code کد مقطع دانشجو (`BS`، `MS`، `AD`، `PHD` یا معادل‌های قدیمی)
 * @param extraCodes مقدار تنظیمات `GRAD_THESIS_DEGREE_CODES` — فقط **افزودنی**؛
 *        مقدار پیش‌فرضِ امن را هرگز حذف نمی‌کند تا یک اشتباه تایپی در پنل مدیر،
 *        الزام پایان‌نامهٔ ارشد/دکتری را خاموش نکند.
 */
export function isThesisDegreeCode(code: string | null | undefined, extraCodes?: string): boolean {
  const norm = normalizeDegreeCode(code);
  if (!norm) return false;
  if (THESIS_DEGREE_CODES.has(norm)) return true;
  if (!extraCodes) return false;
  return extraCodes
    .split(/[,،|\s]+/)
    .map(normalizeDegreeCode)
    .some(c => c !== '' && c === norm);
}

export interface ResolvedSetting extends SettingDef {
  value: string;
  source: SettingSource;
  envValue: string | null;
  hasEnv: boolean;
}

/** همهٔ تنظیمات به‌همراه منبع هر مقدار — برای پنل مدیر */
export async function resolveAllSettings(): Promise<ResolvedSetting[]> {
  const rows = await dbSettings();
  return SETTING_DEFS.filter(def => !def.hidden).map(def => {
    const env = envOf(def);
    const rawDbv = def.envOnly ? undefined : rows[def.key];
    const dbv = rawDbv !== undefined && rawDbv !== '' ? decryptSettingValue(def, rawDbv) : undefined;
    const source: SettingSource = dbv !== undefined && dbv !== '' ? 'db' : env !== undefined ? 'env' : 'default';
    const value = source === 'db' ? (dbv as string) : source === 'env' ? (env as string) : def.default;
    return { ...def, value, source, envValue: env ?? null, hasEnv: env !== undefined };
  });
}

/** ذخیرهٔ گروهی تنظیمات (فقط کلید‌های شناخته‌شده و غیر envOnly) */
export async function saveSettings(entries: Record<string, string>): Promise<number> {
  let saved = 0;
  for (const [key, raw] of Object.entries(entries)) {
    const def = SETTING_BY_KEY[key];
    if (!def || def.envOnly) continue;
    let value = String(raw ?? '').trim();
    // select: فقط مقدار‌های مجاز ذخیره می‌شوند (خارج از فهرست → پیش‌فرض)
    if (def.type === 'select' && def.options?.length && !def.options.some(o => o.value === value)) {
      value = def.default;
    }
    const storedValue = encryptSettingValue(def, value);
    await db
      .insert(system_settings)
      .values({ key, value: storedValue })
      .onConflictDoUpdate({ target: system_settings.key, set: { value: storedValue } });
    saved++;
  }
  invalidateSettingsCache();
  return saved;
}

/** حذف مقدار دیتابیسی یک کلید → بازگشت به ENV/پیش‌فرض */
export async function resetSettings(keys: string[]): Promise<void> {
  const valid = keys.filter(k => SETTING_BY_KEY[k] && !SETTING_BY_KEY[k].envOnly);
  if (!valid.length) return;
  await db.delete(system_settings).where(inArray(system_settings.key, valid));
  invalidateSettingsCache();
}

// ════════ پیکربندی‌های ترکیبی پرکاربرد ════════

export async function getPublicBaseUrl(): Promise<string> {
  return (await getSetting('PUBLIC_BASE_URL')).replace(/\/+$/, '');
}

export async function getBbbConfig() {
  const [url, secret, moderatorPw, attendeePw, algo] = await Promise.all([
    getSetting('BBB_URL'),
    getSetting('BBB_SECRET'),
    getSetting('BBB_MODERATOR_PW'),
    getSetting('BBB_ATTENDEE_PW'),
    getSetting('BBB_CHECKSUM_ALGO').catch(() => 'SHA256'),
  ]);
  const norm = String(algo || 'SHA256').trim().toUpperCase();
  return {
    url: url.replace(/\/+$/, ''),
    secret,
    moderatorPw,
    attendeePw,
    // الگوریتم امضا: BBB نسخهٔ ۲.۷+ پیش‌فرض SHA256 است (SHA1 برای نصب‌های قدیمی)
    checksumAlgo: (norm === 'SHA1' || norm === 'SHA512' ? norm : 'SHA256') as 'SHA1' | 'SHA256' | 'SHA512',
    autoRecord: await getBool('BBB_AUTO_RECORD'),
    configured: Boolean(url && secret),
  };
}

export async function getPaymentCallbackUrl(): Promise<string> {
  const explicit = await getSetting('PAY_CALLBACK_URL');
  if (explicit) return explicit;
  return (await getPublicBaseUrl()) + '/api/payment/callback';
}

// ════════ سال تحصیلی/مالی شمسی ════════

/**
 * سال تحصیلی جاری:
 *   ۱) تنظیم FA_YEAR (دیتابیس/ENV) — اختیار کامل دست مدیر
 *   ۲) در غیر این صورت محاسبهٔ خودکار از تاریخ روز (تقویم جلالی)
 */
export async function getFiscalYear(): Promise<string> {
  const v = (await getSetting('FA_YEAR')).trim();
  if (v) return v;
  return String(toJalaliFromDate(new Date()).jy);
}
