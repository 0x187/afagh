#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════
 *  ساخت دادهٔ پایهٔ مرجع (Reference Data) — idempotent
 *
 *  چرا لازم است؟ روی نصب تازه (Docker)، migrator فقط جدول‌ها را می‌سازد
 *  (drizzle-kit push) و هیچ داده‌ای seed نمی‌کند؛ بنابراین:
 *   • degree_level_configs / educational_regulations خالی‌اند
 *   • حساب دموی دانشجو ساخته می‌شود ولی ردیف students نه
 *   → پورتال دانشجوی نمونه: «پروندهٔ دانشجویی یافت نشد.»
 *
 *  این اسکریپت همان دادهٔ پایهٔ seed فاز صفر را در PostgreSQL می‌سازد
 *  (نقش‌ها، مقاطع، آیین‌نامه‌ها، دانشکده/گروه/رشته). اجرای مجدد بی‌خطر است.
 *
 *  استفاده (در سرور):
 *    docker compose run --rm migrator node scripts/seed-base.mjs
 *  یا مستقیم با یک DATABASE_URL:
 *    DATABASE_URL=postgres://afagh:afagh@localhost:5432/afagh_db node scripts/seed-base.mjs
 * ══════════════════════════════════════════════════════════════════
 */
import pg from 'pg';
import { seedPermissions } from './seed-permissions.mjs';
import { decryptStoredSecret, encryptStoredSecret } from './lib/cron-secrets.mjs';
import { createRequire } from 'node:module';

const { Pool } = pg;
// برای import داینامیک ماژول‌های node در انتهای اسکریپت (بخش secrets)
const nodeRequire = createRequire(import.meta.url);
const fs = nodeRequire('node:fs');
const path = nodeRequire('node:path');
const crypto = nodeRequire('node:crypto');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db',
  max: 5,
});

const q = async (text, params = []) => (await pool.query(text, params)).rows;
const q1 = async (text, params = []) => (await q(text, params))[0];

const ROLES = [
  ['STUDENT', 'دانشجو'], ['PROFESSOR', 'استاد'], ['DEP_HEAD', 'مدیر گروه'],
  ['EDU_EXPERT', 'کارشناس آموزش'], ['VICE_EDU', 'معاون آموزشی'],
  ['FINANCE_EXPERT', 'کارشناس مالی'], ['ADMIN', 'مدیر سامانه'],
  ['ARCHIVE_EXPERT', 'کارشناس بایگانی'], ['MILITARY_OFFICER', 'کارشناس نظام وظیفه'],
  ['PROCTOR', 'مراقب امتحان'], ['VAULT_MANAGER', 'مسئول مخزن مدارک'],
  ['ATTENDANCE_CONTROLLER', 'کنترل‌کنندهٔ حضور و غیاب کلاس‌ها'],
];

const DEGREES = [
  ['کارشناسی پیوسته', 'BS', '10.00', '12.00', 20],
  ['کارشناسی ارشد', 'MS', '12.00', '14.00', 12],
  ['کاردانی پیوسته', 'AD', '10.00', '12.00', 18],
  ['دکتری حرفه‌ای', 'PHD', '14.00', '16.00', 12],
];

const REGULATION = {
  regular_term_rules: { minUnits: 12, maxUnits: 20, probationMaxUnits: 14, gpaA_MaxUnits: 24 },
  summer_term_rules: { defaultMaxUnits: 6, graduatingMaxUnits: 8 },
  graduating_term_rules: { canTakeWithProbation: true, maxUnits: 24 },
  quota_overrides: { SHAHED_ISARGAR: { summer_term_rules: { defaultMaxUnits: 8 }, probationMaxUnits: 14 } },
  failed_course_gpa_policy: 'EXCLUDE_IF_PASSED',
  unexcused_absence_policy: 'ZERO',
  probation_gpa_threshold: 12, max_allowed_probations: 3, max_study_semesters: 8, gpaA_threshold: 17,
};

const STRUCTURE = [
  // [دانشکده, کد, گروه, کدگروه, [[نامرشته, کدرشته, کدمقطع]...]]
  ['دانشکده فنی و مهندسی', '20', 'گروه مهندسی کامپیوتر', '1', [
    ['مهندسی نرم‌افزار', '412', 'BS'],
    ['مهندسی نرم‌افزار — انتقالی (تکمیل دوره)', '413', 'BS'],
    ['مهندسی کامپیوتر — هوش مصنوعی', '414', 'BS'],
    ['مهندسی کامپیوتر — ارشد', '113', 'MS'],
  ]],
  ['دانشکده فنی و مهندسی', '20', 'گروه مهندسی برق', '2', [
    ['مهندسی برق — مخابرات', '310', 'BS'],
  ]],
  ['دانشکده فنی و مهندسی', '20', 'گروه علوم کامپیوتر', '3', [
    ['علوم کامپیوتر', '201', 'BS'],
  ]],
  ['دانشکده اقتصاد و علوم انسانی', '30', 'گروه مدیریت', '4', [
    ['مدیریت کسب و کار (MBA)', '601', 'MS'],
  ]],
];

try {
  console.log('🌱 ساخت دادهٔ پایه…');

  // نقش‌ها
  for (const [code, title] of ROLES) {
    await q(`INSERT INTO roles (code, title, "isSystem") VALUES ($1,$2,1) ON CONFLICT (code) DO NOTHING`, [code, title]);
  }
  console.log(`  ✓ نقش‌ها (${ROLES.length})`);

  // ── کاتالوگ مجوزها + نگاشت پیش‌فرض نقش→مجوز (ماتریس RBAC) ──
  //  بدون این بخش، جدول‌های permissions/role_permissions روی نصب تازه خالی
  //  می‌مانند و صفحهٔ «ماتریس دسترسی‌ها» هیچ دادهٔ واقعی برای نمایش ندارد.
  //  منطق در scripts/seed-permissions.mjs است تا روی سرورِ در حال کار هم
  //  بتوان جداگانه (بدون بازتولید کلیدهای cron) اجرایش کرد.
  await seedPermissions(q, { log: (m) => console.log(m) });

  // مقاطع
  const degreeIds = {};
  // تعداد ترم چارت + تکمیلی‌بودن هر مقطع — [termCount, isGraduate].
  // COALESCE یعنی: اگر کاربر در مرکز کدها دستی عوض کرده باشد، seed هر استقرار بازنویسی نمی‌کند.
  const DEGREE_CHART_DEFAULTS = { BS: [8, 0], MS: [4, 1], AD: [4, 0], PHD: [4, 1] };
  for (const [title, code, passing, gpa, maxUnits] of DEGREES) {
    const [termCount, isGraduate] = DEGREE_CHART_DEFAULTS[code] ?? [null, null];
    const [row] = await q(
      `INSERT INTO degree_level_configs (title, code, "defaultPassingGrade", "conditionalGpaThreshold", "maxUnitsPerTerm", "termCount", "isGraduate")
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title,
       "termCount" = COALESCE(degree_level_configs."termCount", EXCLUDED."termCount"),
       "isGraduate" = COALESCE(degree_level_configs."isGraduate", EXCLUDED."isGraduate") RETURNING id`,
      [title, code, passing, gpa, maxUnits, termCount, isGraduate]);
    degreeIds[code] = row.id;
  }
  console.log(`  ✓ مقاطع (${DEGREES.length})`);

  // آیین‌نامه‌ها عمداً seed نمی‌شوند: فقط ۶ سند تجمیعی (۱۴۰۲/۱۳۹۳/۱۳۹۱/۱۳۹۴ ارشد/
  // دکتری/ماقبل ۱۳۹۱) معتبر است که ETL یا اسکریپت cleanup-regulations می‌سازد.
  // (seed قبلی «مصوب ۱۴۰۳ — X» لیست را شلوغ می‌کرد.)
  console.log(`  … آیین‌نامه‌ها seed نمی‌شوند (فقط اسناد تجمیعی)`);
  void REGULATION;

  // دانشکده/گروه/رشته
  // چنددانشگاهی: از این پس همهٔ ساختار پایه متعلق به دانشگاه AFAGH است
  // (قید یکتایی majors/departments/faculties از 0027 به (universityId, code) تغییر کرده).
  const afaghId = (await q1(`SELECT id FROM universities WHERE code = 'AFAGH'`))?.id ?? 1;
  for (const [facName, facCode, depName, depCode, majors] of STRUCTURE) {
    // ⚠️ q1 یک «ردیف» برمی‌گرداند نه آرایه — با [x] = ... باز نمی‌شود.
    //    (نسخهٔ قبلی این‌جا `[fac] = await q1(...)` داشت و به‌محض فعال‌شدن مسیرِ
    //     تعارض، خطای «undefined is not iterable» می‌داد.)
    // ردیف قدیمی NULL را به AFAGH نسبت بده (الگوی majors) — بدون ساخت تکراری.
    await q(
      `UPDATE faculties SET "universityId" = $1
       WHERE "universityId" IS NULL AND "facultyCode" = $2
         AND NOT EXISTS (SELECT 1 FROM faculties f2 WHERE f2."universityId" = $1 AND f2."facultyCode" = $2)`,
      [afaghId, facCode]);
    let fac = await q1(`SELECT id FROM faculties WHERE "facultyCode" = $1 LIMIT 1`, [facCode]);
    if (!fac) {
      fac = await q1(`INSERT INTO faculties (name, "facultyCode", "universityId") VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [facName, facCode, afaghId]);
      if (!fac) fac = await q1(`SELECT id FROM faculties WHERE "facultyCode" = $1 LIMIT 1`, [facCode]);
      if (!fac) fac = await q1(`SELECT id FROM faculties WHERE name = $1 LIMIT 1`, [facName]);
    }
    if (!fac) throw new Error(`ساخت دانشکده «${facName}» ممکن نشد`);

    // ردیف قدیمی گروه (NULL) را هم به AFAGH نسبت بده — پیش از SELECT تا ردیف واقعی برگردد.
    await q(
      `UPDATE departments SET "universityId" = $1
       WHERE "universityId" IS NULL AND "facultyId" = $2 AND "departmentCode" = $3
         AND NOT EXISTS (SELECT 1 FROM departments d2 WHERE d2."universityId" = $1 AND d2."departmentCode" = $3)`,
      [afaghId, fac.id, depCode]);

    // ── گروه آموزشی ──
    // «کد گروه» در کل سامانه یکتاست (ایندکس departments_departmentCode_uq).
    // روی سرورِ دارای دادهٔ واقعی ممکن است همین کد را از قبل گروهی *در دانشکدهٔ
    // دیگر* گرفته باشد. در آن حالت نباید گروه واقعی مشتری را تصاحب کنیم و نباید
    // هم کرش کنیم: گروهِ پایه را با همان نام و بدون کد می‌سازیم و هشدار می‌دهیم.
    let dep = await q1(`SELECT id FROM departments WHERE "facultyId" = $1 AND "departmentCode" = $2 LIMIT 1`, [fac.id, depCode]);
    if (!dep) dep = await q1(`SELECT id FROM departments WHERE "facultyId" = $1 AND name = $2 LIMIT 1`, [fac.id, depName]);
    if (!dep) {
      const owner = await q1(`SELECT id, "facultyId" FROM departments WHERE "departmentCode" = $1 LIMIT 1`, [depCode]);
      if (owner) {
        console.warn(`  ⚠ کد گروه «${depCode}» از قبل متعلق به گروه دیگری است — «${depName}» بدون کد ساخته شد؛ در /admin/codes کد بدهید.`);
        dep = await q1(`INSERT INTO departments (name, "facultyId", "universityId") VALUES ($1,$2,$3) RETURNING id`, [depName, fac.id, afaghId]);
      } else {
        dep = await q1(`INSERT INTO departments (name, "facultyId", "departmentCode", "universityId") VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, [depName, fac.id, depCode, afaghId]);
        if (!dep) dep = await q1(`SELECT id FROM departments WHERE "departmentCode" = $1 LIMIT 1`, [depCode]);
      }
    }
    if (!dep) throw new Error(`ساخت گروه «${depName}» ممکن نشد`);

    for (const [majName, majCode, degreeCode] of majors) {
      const levelId = degreeIds[degreeCode];
      if (!levelId) continue;
      // ردیف‌های قدیمی (قبل از 0027) دانشگاه‌شان NULL است؛ اگر همین رشته با همین کد
      // هنوز برای AFAGH ثبت نشده، همان ردیف را به AFAGH نسبت می‌دهیم (نه ردیف تکراری).
      await q(
        `UPDATE majors SET "universityId" = $1
         WHERE "universityId" IS NULL AND "majorCode" = $2 AND "name" = $3
           AND NOT EXISTS (SELECT 1 FROM majors m2 WHERE m2."universityId" = $1 AND m2."majorCode" = $2)`,
        [afaghId, majCode, majName]);
      // 0027: قید یکتای majors اکنون (universityId, majorCode) است.
      // حفاظت نام مشابه import-sama: نام واقعیِ واردشده (مثلاً از سما) بازنویسی نمی‌شود.
      await q(
        `INSERT INTO majors (name, "degreeLevelId", "departmentId", "facultyId", "majorCode", "isActive", "universityId")
         VALUES ($1,$2,$3,$4,$5,1,$6) ON CONFLICT ("universityId", "majorCode") DO UPDATE SET
           "departmentId" = COALESCE(majors."departmentId", EXCLUDED."departmentId"),
           "facultyId" = COALESCE(majors."facultyId", EXCLUDED."facultyId"),
           name = CASE WHEN majors.name LIKE '%سما%' OR majors.name IS NULL OR majors.name = '' THEN EXCLUDED.name ELSE majors.name END`,
        [majName, levelId, dep.id, fac.id, majCode, afaghId]);
    }
  }
  console.log(`  ✓ دانشکده/گروه/رشته (${STRUCTURE.length} دانشکده)`);

  // ═══ M-2: تضمین کلیدهای محرمانهٔ پویش‌های زمان‌بندی‌شده ═══
  // بدون این، scheduler هیچ پویشی را فراخوانی نمی‌کرد (خاموشی بی‌صدا).
  // هر مسیر /api/cron/* کلید اختصاصی خودش را می‌خواند (fail-closed، بدون fallback):
  //   FINANCE_CRON_SECRET        → یادآوری چک
  //   GRADUATION_SCAN_CRON_SECRET → پویش فارغ‌التحصیلی
  //   WORKFLOW_EVENTS_CRON_SECRET → رویدادهای گردش کار
  //   BI_CRON_SECRET             → تازه‌سازی BI
  //   GREETINGS_CRON_SECRET      → تبریک تولد + شروع ترم
  //   MSG_LINK_CRON_SECRET       → پاکسازی لینک اتصال پیام‌رسان
  //   SCHED_WARN_CRON_SECRET     → ارسال هشدارهای زمان‌بندی‌شده
  //   EXAM_WEBCAM_CRON_SECRET    → پاک‌سازی تصاویر وب‌کم آزمون (نگهداری ۳۰ روز)
  //   ONLINE_EXAM_FINALIZE_CRON_SECRET → خاتمهٔ خودکار تلاش‌های سررسیدشده
  //   BYPASS_CRON_SECRET         → پویش مهلت درخواست‌های بدون رعایت محدودیت
  // کلید قدیمیِ GRAD_CRON_SECRET (نسل اول: فارغ‌التحصیلی + BI + گردش کار) دیگر
  // هیچ مسیری را باز نمی‌کند؛ فقط برای مهاجرت ارزش خواندن دارد (پایین).
  // رفتار:
  //   • DB منبع حقیقت برای اپ است (getSetting اول DB را می‌خواند)؛
  //   • scheduler از فایل secrets.env در volume مشترک می‌خواند؛
  //   • این دو همیشه با هم همگام می‌شوند تا هر دو طرف یک کلید را ببینند.
  //   • اگر env ست شده → همان در DB ثبت می‌شود؛ اگر هیچ‌کس ست نکرده →
  //     یک کلید تصادفی ۴۸-کاراکتری تولید و در DB + فایل ثبت می‌شود.
  try {
    const CRON_SECRETS = [
      { key: 'FINANCE_CRON_SECRET', env: process.env.FINANCE_CRON_SECRET },                    // یادآوری چک
      { key: 'GRADUATION_SCAN_CRON_SECRET', env: process.env.GRADUATION_SCAN_CRON_SECRET, legacy: true }, // فارغ‌التحصیلی (مستقل)
      { key: 'WORKFLOW_EVENTS_CRON_SECRET', env: process.env.WORKFLOW_EVENTS_CRON_SECRET, legacy: true }, // رویدادهای گردش کار (مستقل)
      { key: 'BI_CRON_SECRET', env: process.env.BI_CRON_SECRET, legacy: true },                 // تازه‌سازی BI (مستقل)
      { key: 'GREETINGS_CRON_SECRET', env: process.env.GREETINGS_CRON_SECRET },                 // تبریک تولد + شروع ترم
      { key: 'MSG_LINK_CRON_SECRET', env: process.env.MSG_LINK_CRON_SECRET },                   // پاکسازی لینک پیام‌رسان
      { key: 'SCHED_WARN_CRON_SECRET', env: process.env.SCHED_WARN_CRON_SECRET },               // هشدارهای زمان‌بندی‌شده
      { key: 'EXAM_WEBCAM_CRON_SECRET', env: process.env.EXAM_WEBCAM_CRON_SECRET },             // پاک‌سازی تصاویر وب‌کم آزمون
      { key: 'ONLINE_EXAM_FINALIZE_CRON_SECRET', env: process.env.ONLINE_EXAM_FINALIZE_CRON_SECRET }, // خاتمهٔ خودکار تلاش‌های سررسیدشده
      { key: 'BYPASS_CRON_SECRET', env: process.env.BYPASS_CRON_SECRET },                         // پویش مهلت درخواست‌های بدون رعایت محدودیت
    ];
    // مهاجرت: نصب‌های پیشین فقط GRAD_CRON_SECRET دارند. اگر کلید اختصاصیِ
    // همان پویش هنوز ساخته نشده، همان مقدارِ قدیمی را به ارث می‌برد تا بعد از
    // ارتقا scheduler با کلیدی حرف بزند که اپ می‌پذیرد (وگرنه ۴۰۱ تا ابد).
    const [legacyRow] = await q(`SELECT value FROM system_settings WHERE key = $1`, ['GRAD_CRON_SECRET']);
    const legacyGrad = (legacyRow?.value || process.env.GRAD_CRON_SECRET || '').trim();

    const secretsDir = '/secrets';
    const secretsFile = path.join(secretsDir, 'cron.env');
    const writeable = fs.existsSync(secretsDir) ? secretsFile : null;

    const outLines = [];
    for (const { key, env, legacy } of CRON_SECRETS) {
      const [row] = await q(`SELECT value FROM system_settings WHERE key = $1`, [key]);
      const storedRaw = (row?.value || '').trim();
      const envVal = (env || '').trim();
      let plain = '';
      let dbValue = storedRaw;
      let from = '';

      if (storedRaw) {
        // مقدار DB ممکن است پاکت رمزشدهٔ v1: باشد (رمزنگاری در استراحت).
        // scheduler کلید رمزگشایی ندارد؛ باید متن ساده در cron.env بنشیند.
        const dec = decryptStoredSecret(storedRaw);
        if (!dec.ok) {
          console.error(`  ✖ ${key}: ${dec.error} — این کلید در cron.env نوشته نشد (fail-closed)`);
          continue;
        }
        plain = dec.plain;
        if (dec.wasEncrypted) {
          from = 'از DB (رمزگشایی‌شده)';
        } else {
          from = 'از DB (متن ساده)';
          // مهاجرت تدریجی: متن سادهٔ قدیمی را در DB رمز کن (idempotent)
          const enc = encryptStoredSecret(plain);
          if (enc !== plain) {
            dbValue = enc;
            await q(`UPDATE system_settings SET value = $2 WHERE key = $1`, [key, dbValue]);
          }
        }
      } else {
        if (envVal) {
          plain = envVal;
          from = 'از ENV';
        } else {
          const inherited = legacy && legacyGrad ? decryptStoredSecret(legacyGrad) : null;
          if (inherited?.ok && inherited.plain) {
            plain = inherited.plain;
            from = 'ارثی از GRAD_CRON_SECRET';
          } else {
            plain = crypto.randomBytes(24).toString('hex');
            from = 'تصادفی جدید';
          }
        }
        dbValue = encryptStoredSecret(plain);
        await q(
          `INSERT INTO system_settings (key, value) VALUES ($1,$2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [key, dbValue],
        );
      }

      if (writeable) outLines.push(`${key}=${plain}`);
      console.log(`  ✓ ${key} (${from} — در DB و ${writeable ? 'فایل secrets' : 'تنظیمات'} ثبت شد)`);
    }
    if (writeable) {
      fs.writeFileSync(secretsFile, outLines.join('\n') + '\n', { mode: 0o600 });
      console.log(`  ✓ فایل کلیدها برای scheduler: ${secretsFile}`);
    }
  } catch (err) {
    // شکست در secrets نباید نصب را متوقف کند؛ فقط هشدار واضح
    console.error('⚠️  هشدار (ساخت کلیدهای پویش):', err.message);
  }

  // P0-4: در پروداکشن نباید به اپراتور «با حساب دمو وارد شو» گفت — آن حساب‌ها در
  // ایمیج تولید قفل‌اند و رمز ثابت هم هیچ‌وقت قابل قبول نیست.
  const demoPossible = process.env.NODE_ENV !== 'production' ||
    (process.env.AFAGH_DEMO_MODE === '1' && process.env.AFAGH_ALLOW_INSECURE_DEMO === 'true'
      && process.env.NEXT_PUBLIC_AFAGH_DEMO_LOCK !== '1');
  console.log(demoPossible
    ? '\n🎉 دادهٔ پایه آماده است — محیط دمو فعال است: با حساب دمو (مثلاً 1010101010) وارد شوید.'
    : '\n🎉 دادهٔ پایه آماده است — حساب دمو ساخته/فعال نمی‌شود (پروداکشن).\n' +
      '   برای ورود اولیه، حساب مدیر بسازید:  node scripts/create-admin.mjs --show\n' +
      '   (یا روی سرور:  make admin) — رمز تصادفی است و در اولین ورود باید عوض شود.');
} catch (err) {
  console.error('❌ خطا:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
