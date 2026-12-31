/**
 * گارد F-P2-3: هماهنگی Service Worker با VersionGuard و محدودیت عمر اسنپ‌شات آفلاین.
 * اجرا: npx tsx tests/arch-pwa-ttl-sw.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOfflineSnapshotFresh, OFFLINE_SNAPSHOT_TTL_MS, parseOfflineSnapshot } from '../src/lib/offline-snapshot.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0;
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); pass++; };

function main() {
  const sw = read('public/sw.js');
  const vg = read('src/components/VersionGuard.tsx');
  const offline = read('public/offline.html');
  const sync = read('src/components/PwaOfflineSync.tsx');

  // ── ۱) هماهنگی skipWaiting ──
  ok(!/addAll\(\[OFFLINE\]\)\s*\)\s*\.then\(\(\)\s*=>\s*self\.skipWaiting\(\)\)/.test(sw),
    'نصب SW دیگر به‌طور خودکار skipWaiting فراخوانی نمی‌کند');
  ok(/event\.data\s*&&\s*event\.data\.type\s*===\s*'SKIP_WAITING'/.test(sw)
    && /self\.skipWaiting\(\)/.test(sw),
    'SW تنها با پیام SKIP_WAITING فعال‌سازی می‌شود');
  ok(/self\.clients\.claim\(\)/.test(sw), 'پس از activate کنترل تب‌ها را می‌گیرد');
  ok(/reloadWithFreshSw/.test(vg) && /SKIP_WAITING/.test(vg) && /controllerchange/.test(vg),
    'VersionGuard پیش از بازخوانی، فعال‌سازی SW تازه را هماهنگ می‌کند');

  // ── ۲) عمر اسنپ‌شات ──
  ok(OFFLINE_SNAPSHOT_TTL_MS === 4 * 60 * 60 * 1000, 'TTL اسنپ‌شات برابر ۴ ساعت (سقف نشست) است');
  const now = Date.now();
  ok(isOfflineSnapshotFresh({ generatedAt: new Date(now - 60_000).toISOString() }, now),
    'اسنپ‌شات تازه معتبر است');
  ok(!isOfflineSnapshotFresh({ generatedAt: new Date(now - 5 * 60 * 60_000).toISOString() }, now),
    'اسنپ‌شات قدیمی‌تر از ۴ ساعت منقضی است');
  ok(!isOfflineSnapshotFresh({ generatedAt: new Date(now + 10 * 60_000).toISOString() }, now),
    'اسنپ‌شات با زمان آیندهٔ نامعتبر رد می‌شود');
  ok(!isOfflineSnapshotFresh({ generatedAt: 'not-a-date' }, now), 'تاریخ نامعتبر رد می‌شود');

  const sample = (generatedAt: string) => JSON.stringify({
    version: 1, generatedAt,
    student: { name: 'دانشجو', studentCode: '1' },
    term: null, courses: [], exams: [],
  });
  ok(parseOfflineSnapshot(sample(new Date(now - 60_000).toISOString())) !== null,
    'parseOfflineSnapshot اسنپ‌شات تازه را می‌پذیرد');
  ok(parseOfflineSnapshot(sample(new Date(now - 5 * 60 * 60_000).toISOString())) === null,
    'parseOfflineSnapshot اسنپ‌شات منقضی را رد می‌کند');
  ok(/4 \* 60 \* 60 \* 1000/.test(offline) && /Date\.parse\(data\.generatedAt\)/.test(offline),
    'صفحهٔ آفلاین نیز TTL اسنپ‌شات را اعمال می‌کند');
  ok(/removeItem\(OFFLINE_SNAPSHOT_KEY\)/.test(sync),
    'همگام‌ساز اسنپ‌شات منقضی را پاک می‌کند');
  ok(/pathname !== '\/login'/.test(read('src/components/PwaRegister.tsx')),
    'پاک‌سازی مسیرمحور /login حفظ شده است');

  console.log(`✓ arch-pwa-ttl-sw — ${pass} ادعا`);
}

main();
