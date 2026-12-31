/**
 * ════════════════════════════════════════════════════════════════════════
 *  دروازهٔ استقرار/عملیات (B-P1-4 / B-P1-5 / B-P2-1)
 *  صحت تغییرات migrator غیر-root، compose، Makefile، خوشه، کش نشست،
 *  دروازهٔ CI و ADR تصمیم‌های باز — همگی بر اساس فایل‌های محلی، بدون شبکه.
 * ════════════════════════════════════════════════════════════════════════
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NEXT = path.join(HERE, '..');
const ROOT = path.join(NEXT, '..');
const read = (p: string): string => readFileSync(p, 'utf8');

let pass = 0;
const fail: string[] = [];
const t = (name: string, fn: () => void): void => {
  try {
    fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e: any) {
    fail.push(name + ': ' + (e?.message ?? e));
    console.log('  ✗ ' + name + '\n      ' + (e?.message ?? e));
  }
};

const DOCKERFILE = path.join(NEXT, 'Dockerfile');
const COMPOSE = path.join(ROOT, 'docker-compose.yml');
const MAKEFILE = path.join(ROOT, 'Makefile');
const CLUSTER = path.join(NEXT, 'server-cluster.cjs');
const GATE = path.join(NEXT, 'scripts/ci-perf-gate.mjs');
const AUTH = path.join(NEXT, 'src/lib/auth.ts');
const ADR = path.join(ROOT, 'docs/architecture/adr-2026-12-24-audit-decisions.md');

console.log('\n══ ۱) Dockerfile — migrator غیر-root و fail-stop ══');
const docker = read(DOCKERFILE);
const migratorStage = (() => {
  const start = docker.indexOf('FROM base AS migrator');
  assert.ok(start >= 0, 'استیج migrator یافت نشد');
  const rest = docker.slice(start);
  const next = rest.indexOf('\nFROM ', 1);
  return next >= 0 ? rest.slice(0, next) : rest;
})();

t('migrator پس از chown ولوم‌ها USER afaghmig (غیر-root) دارد', () => {
  assert.match(migratorStage, /groupadd --gid 10001 afaghmig/);
  assert.match(migratorStage, /chown -R afaghmig:afaghmig \/backups \/secrets/);
  const chownAt = migratorStage.indexOf('chown -R afaghmig:afaghmig /backups /secrets');
  const userAt = migratorStage.search(/^USER afaghmig\s*$/m);
  assert.ok(userAt > chownAt, 'USER afaghmig باید پس از chown باشد');
  // هیچ USER root در استیج migrator نمانده باشد
  assert.doesNotMatch(migratorStage, /^USER root\s*$/m);
});

t('بیلد migrator چرخش بازگشتی مجوز روی /app ندارد (بهینه‌سازی ~۷ دقیقه‌ای)', () => {
  // chmod -R روی node_modules در overlayfs سرور کند است و مجوزی را عوض نمی‌کند؛
  // COPY/npm ci با umask ۰۲۲ خودش ۰۶۴۴/۰۷۵۵ می‌سازد. فقط خطوط دستور بررسی
  // می‌شوند تا متن توضیحیِ کامنت‌ها باعث مثبت کاذب نشود.
  const instructionLines = migratorStage
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  assert.doesNotMatch(instructionLines, /chmod\s+-R\s+a\+rX\s+\/app/);
  // اما مالکیت دایرکتوری /app برای نوشتن فایل credential باید حفظ شود.
  assert.match(instructionLines, /chown afaghmig:afaghmig \/app/);
});

t('گام verify-backup fail-stop است (بدون «|| echo» پوشاننده)', () => {
  assert.match(migratorStage, /AFAGH_REQUIRE_BACKUP=1/);
  assert.match(migratorStage, /set -e/);
  assert.match(migratorStage, /node scripts\/verify-backup\.mjs/);
  for (const line of migratorStage.split('\n')) {
    if (line.includes('verify-backup')) {
      assert.doesNotMatch(line, /\|\|\s*echo/, 'شکست verify-backup نباید با || echo پوشانده شود: ' + line);
    }
  }
});

console.log('\n══ ۲) docker-compose — پین MinIO، لنگرها و صحت YAML ══');
const compose = read(COMPOSE);

t('ایمیج MinIO به انتشار مشخص پین شده (نه :latest)', () => {
  const line = compose.split('\n').find((l) => /^\s*image:\s*\$\{MINIO_IMAGE/.test(l));
  assert.ok(line, 'تزریق MINIO_IMAGE یافت نشد');
  assert.match(line!, /RELEASE\.\d{4}-\d{2}-\d{2}T/);
  assert.doesNotMatch(line!, /:latest\b/);
});

t('جملهٔ نادرست «app رمز مالک اسکیما را نمی‌گیرد» به‌صورت ادعا وجود ندارد', () => {
  for (const line of compose.split('\n')) {
    if (/رمز مالک/.test(line) && /نمی[‌ ]گیرد/.test(line)) {
      assert.match(line, /برطرف|تناقض/, 'جملهٔ نادرستِ قدیمی بدون تصحیح باقی مانده: ' + line);
    }
  }
  assert.ok((compose.match(/<<: \[\*common-env, \*owner-db-env\]/g) || []).length >= 2,
    'ادغام هر دو لنگر باید هم در migrator و هم در app باشد');
});

t('YAML: سرویس‌های app و migrator به DATABASE_URL و DATABASE_URL_APP دسترسی دارند', () => {
  const req = createRequire(import.meta.url);
  let doc: any = null;
  for (const mod of ['js-yaml', 'yaml']) {
    try {
      const lib = req(mod);
      doc = typeof lib.load === 'function' ? lib.load(compose) : lib.parse(compose);
      break;
    } catch { /* پارسر محلی موجود نیست — مسیر تحلیلی جایگزین می‌شود */ }
  }
  if (doc?.services) {
    for (const svc of ['app', 'migrator']) {
      const env = doc.services[svc]?.environment ?? {};
      assert.ok(env.DATABASE_URL, `${svc}.DATABASE_URL غایب است`);
      assert.ok(env.DATABASE_URL_APP, `${svc}.DATABASE_URL_APP غایب است`);
    }
  } else {
    // بدون پارسر خارجی: خودِ لنگرها و ادغام صریحشان درستی ساختاری را تضمین می‌کنند
    assert.match(compose, /^x-common-env: &common-env\s*$/m);
    assert.match(compose, /^x-owner-db-env: &owner-db-env\s*$/m);
    const commonBlock = compose.slice(compose.indexOf('x-common-env: &common-env'), compose.indexOf('x-owner-db-env: &owner-db-env'));
    const ownerBlock = compose.slice(compose.indexOf('x-owner-db-env: &owner-db-env'), compose.indexOf('x-logging: &default-logging'));
    assert.match(commonBlock, /^\s*DATABASE_URL_APP:/m);
    assert.match(ownerBlock, /^\s*DATABASE_URL:/m);
    const headings = [...compose.matchAll(/^  ([A-Za-z0-9_-]+):/gm)];
    for (const name of ['migrator', 'app']) {
      const idx = headings.findIndex((m) => m[1] === name);
      assert.ok(idx >= 0, 'سرویس ' + name + ' یافت نشد');
      const start = headings[idx].index!;
      const end = idx + 1 < headings.length ? headings[idx + 1].index! : compose.length;
      const blk = compose.slice(start, end);
      assert.match(blk, /<<: \[\*common-env, \*owner-db-env\]/, 'ادغام لنگرها در ' + name + ' نیست');
    }
  }
});

t('لنگر مالک، رمز نقش کم‌مجوز پشتیبان و DATABASE_URL_BACKUP را به app و migrator منتقل می‌کند', () => {
  const ownerStart = compose.indexOf('x-owner-db-env: &owner-db-env');
  const ownerEnd = compose.indexOf('x-logging: &default-logging', ownerStart);
  const ownerBlock = compose.slice(ownerStart, ownerEnd);
  assert.match(ownerBlock, /^\s*AFAGH_BACKUP_DB_PASSWORD:\s*\$\{AFAGH_BACKUP_DB_PASSWORD:-\}/m);
  assert.match(ownerBlock, /^\s*DATABASE_URL_BACKUP:\s*\$\{AFAGH_BACKUP_DB_PASSWORD:\+postgres:\/\/afagh_backup:/m);
});

console.log('\n══ ۳) Makefile — پشتیبان خارج از سرور و ON_ERROR_STOP ══');
const makefile = read(MAKEFILE);

t('backup به backup-offsite می‌رود و اهداف کپی/خارج از سرور موجوداند', () => {
  const backupBlock = makefile.slice(makefile.indexOf('\nbackup:'), makefile.indexOf('\nverify-backup:'));
  assert.match(backupBlock, /backup-offsite/);
  assert.match(makefile, /^copy-backups-to-host:/m);
  assert.match(makefile, /^backup-offsite:/m);
});

t('restore با psql -v ON_ERROR_STOP=1 اجرا می‌شود', () => {
  const restoreBlock = makefile.slice(makefile.indexOf('\nrestore:'), makefile.indexOf('\nrestore-dump:'));
  assert.match(restoreBlock, /psql -v ON_ERROR_STOP=1/);
});

console.log('\n══ ۳-ب) deploy-debian.sh — تازه‌سازی cron.env و ری‌استارت scheduler ══');
const DEPLOY = path.join(ROOT, 'deploy-debian.sh');
t('پس از migrator موفق، scheduler صریحاً ری‌استارت می‌شود تا cron.env تازه را بخواند', () => {
  const deploy = read(DEPLOY);
  const migAt = deploy.indexOf('MIG_EXIT=$(docker inspect');
  const appAt = deploy.indexOf('[ "$APP_OK" = "1" ]');
  const restartAt = deploy.indexOf('dc restart scheduler');
  assert.ok(migAt >= 0 && appAt > migAt && restartAt > appAt,
    'ری‌استارت scheduler باید پس از اتمام migrator و آماده شدن app باشد');
  const after = deploy.slice(restartAt - 300, restartAt + 300);
  assert.match(after, /if \[ "\$MIG_EXIT" = "0" \]/);
});

t('Makefile migrate پس از اجرای migrator، scheduler را ری‌استارت می‌کند', () => {
  const block = makefile.slice(makefile.indexOf('\nmigrate:'), makefile.indexOf('\nbackup:'));
  assert.match(block, /\$\(DC\) run --rm migrator/);
  assert.match(block, /\$\(DC\) restart scheduler/);
});

console.log('\n══ ۴) server-cluster.cjs — بودجه، crash-loop و بازیابی ══');
const cluster = read(CLUSTER);
const header = cluster.slice(0, cluster.indexOf("'use strict'"));

t('سرصفحهٔ بودجه با ۸ ورکر و ۶۴+۲۴=۸۸ سازگار است', () => {
  assert.match(header, /min\( cpus , 8 \)/);
  assert.match(header, /۶۴ اتصال اصلی \+ ۲۴ اتصال RLS = ۸۸/);
  assert.match(cluster, /Math\.min\(cpus,\s*8\)/);
  assert.match(cluster, /64 \/ workers/);
  assert.match(cluster, /24 \/ workers/);
});

t('هشدار ساختاریافتهٔ crash-loop، وب‌هوک، SIGUSR2 و پروفیل‌گیری وجود دارند', () => {
  for (const token of ['cluster_crash_loop', 'ALERT_WEBHOOK_URL', 'SIGUSR2', 'AFAGH_CPU_PROF_INTERVAL_MIN', 'degraded_crash_loop']) {
    assert.ok(cluster.includes(token), token + ' در server-cluster.cjs نیست');
  }
});

t('سینتکس server-cluster.cjs و ci-perf-gate.mjs سالم است', () => {
  for (const f of [CLUSTER, GATE]) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, path.basename(f) + ': ' + r.stderr);
  }
});

console.log('\n══ ۵) دروازهٔ CI عملکرد ══');
t('ci-perf-gate.mjs --check-config با exit 0 می‌گردد', () => {
  assert.ok(existsSync(GATE), 'ci-perf-gate.mjs وجود ندارد');
  const r = spawnSync(process.execPath, [GATE, '--check-config'], { encoding: 'utf8' });
  assert.equal(r.status, 0, (r.stdout || '') + (r.stderr || ''));
});

console.log('\n══ ۶) auth.ts — TTL کران‌دار + ابطال Pub/Sub، کوکی دست‌نخورده ══');
const auth = read(AUTH);

t('TTL کش نشست پیش‌فرض ۳۰۰۰ms و کران ۱۰۰۰..۱۵۰۰۰ms است', () => {
  assert.match(auth, /AFAGH_SESSION_CACHE_TTL_MS/);
  assert.match(auth, /Math\.max\(1000,\s*Math\.min\(15000,/);
  assert.match(auth, /:\s*3000\b/);
});

t('ابطال میان‌ورکری Redis Pub/Sub فعال است', () => {
  for (const token of ['SESSION_INVALIDATION_CHANNEL', 'sub.subscribe', 'publishSessionInvalidation', 'evictSessionCache']) {
    assert.ok(auth.includes(token), token + ' در auth.ts نیست');
  }
  assert.ok((auth.match(/publishSessionInvalidation\(\{/g) || []).length >= 4,
    'فراخوانی‌های ابطال نشست کافی نیست');
});

t('گیت مهاجرت نام کوکی (__Host-) دست‌نخورده است', () => {
  for (const token of ['AFAGH_SESSION_COOKIE_PREFIX', '__Host-afagh_session', 'DUAL-READ']) {
    assert.ok(auth.includes(token), token + ' از auth.ts حذف شده');
  }
});

console.log('\n══ ۷) ADR تصمیم‌های باز و S9–S14 ══');
t('ADR هر ۵ تصمیم باز و S9–S14 را با برچسب صادقانه ثبت کرده است', () => {
  assert.ok(existsSync(ADR), 'فایل ADR یافت نشد');
  const adr = read(ADR);
  for (const id of ['D1', 'D2', 'D3', 'D4', 'D5', 'S9', 'S10', 'S11', 'S12', 'S13', 'S14']) {
    assert.match(adr, new RegExp('\\|\\s*' + id + '\\s*\\|'), id + ' در جدول ADR نیست');
  }
  for (const label of ['resolved-in-code', 'deferred-with-mitigation', 'accepted']) {
    assert.ok(adr.includes(label), 'برچسب وضعیت ' + label + ' غایب است');
  }
  assert.match(adr, /path:line/);
  // پاکی از کاراکترهای بیگانهٔ باقی‌مانده از ویرایش‌های پیشین
  assert.doesNotMatch(adr, /[\u4E00-\u9FFF]/, 'کاراکتر چینی/ژاپنی در متن فارسی ADR باقی مانده');
});

console.log(`\n🏁 arch-ops-migrator-cluster: ${pass} ✓ / ${fail.length} ✗`);
if (fail.length) process.exit(1);
