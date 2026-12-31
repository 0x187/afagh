/**
 * رگرسیون cron.env: کلیدهای محرمانه در DB به‌صورت پاکت `v1:` ذخیره می‌شوند،
 * اما scheduler کلید رمزگشایی ندارد و باید متن ساده را در /secrets/cron.env
 * ببیند. این تست تضمین می‌کند seed-base پاکت را باز می‌کند و هرگز ciphertext
 * را به‌عنوان هدر x-cron-secret به scheduler نمی‌دهد.
 */
import { readFileSync } from 'node:fs';
import { encryptPii, isPiiCiphertext } from '../src/lib/pii.ts';
import {
  decryptStoredSecret,
  encryptStoredSecret,
  isSecretEnvelope,
} from '../scripts/lib/cron-secrets.mjs';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const KEY_A = '0123456789abcdef'.repeat(4);
const KEY_B = 'fedcba9876543210'.repeat(4);
const PLAIN = 'cron-secret-plain-1234567890';
const envOf = (vars: Record<string, string | undefined>): NodeJS.ProcessEnv =>
  vars as unknown as NodeJS.ProcessEnv;

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const before: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) before[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { return fn(); }
  finally {
    for (const k of Object.keys(vars)) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  }
}

console.log('\n۱) قرارداد پاکت مشترک با src/lib/pii.ts');
{
  const cipher = withEnv({ AFAGH_PII_KEY: KEY_A, NODE_ENV: 'test' }, () => encryptPii(PLAIN));
  ok('encryptPii پاکت v1 می‌سازد', isPiiCiphertext(cipher) && isSecretEnvelope(cipher));
  ok('پاکت با کلید درست به متن ساده برمی‌گردد',
    (() => {
      const r = decryptStoredSecret(cipher, envOf({ AFAGH_PII_KEY: KEY_A }));
      return r.ok && r.plain === PLAIN && r.wasEncrypted;
    })());
  ok('متن سادهٔ قدیمی بدون تغییر می‌ماند (سازگاری مهاجرت)', (() => {
    const r = decryptStoredSecret('legacy-plain', envOf({ AFAGH_PII_KEY: KEY_A }));
    return r.ok && r.plain === 'legacy-plain' && !r.wasEncrypted;
  })());
  ok('پاکت با کلید غلط باز نمی‌شود و fail-closed است', (() => {
    const r = decryptStoredSecret(cipher, envOf({ AFAGH_PII_KEY: KEY_B }));
    return !r.ok && typeof r.error === 'string' && !r.error.includes(PLAIN);
  })());
  ok('نبود کلید برای پاکت → خطای صریح (نه برگرداندن ciphertext)', (() => {
    const r = decryptStoredSecret(cipher, envOf({}));
    return !r.ok && /AFAGH_PII_KEY/.test(r.error ?? '');
  })());
  ok('گردش کلید: پاکت با کلید قبلی باز می‌شود', (() => {
    const r = decryptStoredSecret(cipher, envOf({ AFAGH_PII_KEY: KEY_B, AFAGH_PII_KEY_PREVIOUS: KEY_A }));
    return r.ok && r.plain === PLAIN;
  })());
  ok('رمزکردن مقدار تازه، پاکت سازگار با decryptPii می‌سازد', (() => {
    const enc = encryptStoredSecret(PLAIN, envOf({ AFAGH_PII_KEY: KEY_A }));
    const back = decryptStoredSecret(enc, envOf({ AFAGH_PII_KEY: KEY_A }));
    return isSecretEnvelope(enc) && enc !== PLAIN && back.ok && back.plain === PLAIN;
  })());
  ok('بدون کلید PII، رمزکردن به متن ساده برمی‌گردد (توسعه)', (() => {
    return encryptStoredSecret(PLAIN, envOf({})) === PLAIN;
  })());
  ok('رمزگذاری دوبارهٔ پاکت انجام نمی‌شود', (() => {
    const enc = encryptStoredSecret(PLAIN, envOf({ AFAGH_PII_KEY: KEY_A }));
    return encryptStoredSecret(enc, envOf({ AFAGH_PII_KEY: KEY_A })) === enc;
  })());
}

console.log('\n۲) seed-base دیگر ciphertext را در cron.env نمی‌نویسد');
{
  const seed = readFileSync(`${process.cwd()}/scripts/seed-base.mjs`, 'utf8');
  ok('seed-base از کمک‌تابع مشترک استفاده می‌کند',
    /decryptStoredSecret/.test(seed) && /encryptStoredSecret/.test(seed)
    && /scripts\/lib\/cron-secrets|\.\/lib\/cron-secrets\.mjs/.test(seed));
  ok('cron.env با متن سادهٔ رمزگشایی‌شده نوشته می‌شود (نه مقدار خام DB)',
    /outLines\.push\(`\$\{key\}=\$\{plain\}`\)/.test(seed)
    && !/outLines\.push\(`\$\{key\}=\$\{value\}`\)/.test(seed));
  ok('مقدار تازه پیش از ذخیره در DB رمز می‌شود',
    /dbValue = encryptStoredSecret\(plain\)/.test(seed));
  ok('خطای رمزگشایی کلید را از cron.env حذف و صریح گزارش می‌کند',
    /dec\.ok/.test(seed) && /fail-closed/.test(seed));
}

console.log('\n۳) پویش bypass-deadlines به scheduler منتقل شده است (نه crontab روت)');
{
  const root = `${process.cwd()}/..`;
  const seed = readFileSync(`${process.cwd()}/scripts/seed-base.mjs`, 'utf8');
  const scheduler = readFileSync(`${root}/deploy/scheduler.sh`, 'utf8');
  const compose = readFileSync(`${root}/docker-compose.yml`, 'utf8');
  const route = readFileSync(`${process.cwd()}/src/app/api/cron/bypass-deadlines/route.ts`, 'utf8');

  ok('seed-base کلید BYPASS_CRON_SECRET را در DB و cron.env می‌سازد',
    /\{\s*key:\s*'BYPASS_CRON_SECRET',\s*env:\s*process\.env\.BYPASS_CRON_SECRET\s*\}/.test(seed));
  ok('scheduler کلید BYPASS_CRON_SECRET را از cron.env می‌خواند',
    /BYPASS_SECRET="\$\{BYPASS_CRON_SECRET:-\}"/.test(scheduler));
  ok('scheduler پویش /api/cron/bypass-deadlines را فراخوانی می‌کند',
    /call bypass "\/api\/cron\/bypass-deadlines" "\$BYPASS_SECRET" next_bypass "\$BYPASS_MIN"/.test(scheduler));
  ok('فاصلهٔ پویش bypass از ENV خوانده می‌شود و پیش‌فرض معقولی دارد',
    /BYPASS_MIN="\$\(num "\$\{BYPASS_DEADLINES_INTERVAL_MIN:-10\}" 10\)"/.test(scheduler)
    && /BYPASS_DEADLINES_INTERVAL_MIN: \$\{BYPASS_DEADLINES_INTERVAL_MIN:-10\}/.test(compose));
  ok('در نبود کلید، scheduler هشدار می‌دهد و فراخوانی نمی‌کند (fail-closed)',
    /if \[ -z "\$BYPASS_SECRET" \]; then/.test(scheduler)
    && /if \[ -z "\$_secret" \]; then/.test(scheduler));
  ok('مسیر API فاقد کلیدهای سخت‌کد شده و fail-closed است',
    /getSetting\('BYPASS_CRON_SECRET'\)/.test(route) && /status: 401/.test(route)
    && !/x-cron-secret:\s*[0-9a-f]{16,}/.test(route));
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail) process.exit(1);
