#!/usr/bin/env node
/**
 * ممیزی/اصلاح کد ملی کاربران در برابر IDNO مبدأ سما (MAININFO).
 *
 * پیش‌فرض dry-run (فقط گزارش). برای اصلاح: --apply
 *
 * Usage (inside app container):
 *   node scripts/audit-fix-national-codes.mjs --dir /tmp/nc --uni 1,2,3,5
 *   node scripts/audit-fix-national-codes.mjs --dir /tmp/nc --apply
 *
 * منبع: فایل‌های idno_<uni>.csv با ستون‌های stno,idno,... (خروجی export_idno.ps1)
 * رمزنگاری/شاخص کور عیناً مطابق src/lib/pii.ts بازسازی شده است.
 */
import { createDecipheriv, createCipheriv, createHmac, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import readline from 'node:readline';
import pg from 'pg';

const { Pool } = pg;
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); args[k] = (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) ? process.argv[++i] : 'true'; }
}
const DIR = args.dir || '/tmp/nc';
const APPLY = args.apply === 'true';
const INCLUDE_INVALID = args['include-invalid'] === 'true';
const UNIS = (args.uni ? String(args.uni).split(',').map(s => Number(s.trim())).filter(Boolean) : [1, 2, 3, 5]);
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db' });

const SALT = 'afagh:pii:v1';
const OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function deriveKey(raw) {
  const v = String(raw || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(v)) return Buffer.from(v, 'hex');
  return scryptSync(v, SALT, 32, OPTS);
}
const key = deriveKey(process.env.AFAGH_PII_KEY || '');
const prevRaw = (process.env.AFAGH_PII_KEY_PREVIOUS || '').trim();
const prevKey = prevRaw ? deriveKey(prevRaw) : null;

function isEnvelope(v) {
  const p = String(v || '').split(':');
  return p.length === 4 && p[0] === 'v1' && /^[0-9a-f]{24}$/i.test(p[1]) && /^[0-9a-f]{32}$/i.test(p[2]);
}
function decWith(iv, tag, data, k) {
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'hex'));
  d.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString('utf8');
}
function decrypt(v) {
  if (!v) return '';
  if (!isEnvelope(v)) return { plain: '', error: 'not-envelope' };
  const [, iv, tag, data] = String(v).split(':');
  try { return { plain: decWith(iv, tag, data, key) }; } catch { if (prevKey) { try { return { plain: decWith(iv, tag, data, prevKey) }; } catch { /* */ } } }
  return { plain: '', error: 'decrypt-failed' };
}
function encrypt(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${enc.toString('hex')}`;
}
function normalize(v) {
  const fa = "??????????", ar = "??????????";
  return String(v ?? "")
    .replace(/[?-?]/g, d => String(fa.indexOf(d)))
    .replace(/[?-?]/g, d => String(ar.indexOf(d)))
    .replace(/[\s?-??-??-??]/g, "")
    .replace(/[???????-]/g, "")
    .trim();
}

const BLIND_KEY = createHmac('sha256', key).update(`${SALT}:blind-index`).digest();
function blind(nc) {
  const n = normalize(nc);
  return createHmac('sha256', BLIND_KEY).update(`v1|users.nationalCode|${n}`, 'utf8').digest('hex');
}
// Iranian national code checksum
function ncValid(nc) {
  const n = normalize(nc);
  if (!/^\d{10}$/.test(n)) return false;
  if (/^(\d)\1{9}$/.test(n)) return false;
  const c = Number(n[9]);
  const s = n.slice(0, 9).split('').reduce((a, d, i) => a + Number(d) * (10 - i), 0);
  const r = s % 11;
  return (r < 2 && c === r) || (r >= 2 && c === 11 - r);
}

async function loadIdno(uni) {
  const file = `${DIR}/idno_${uni}.csv`;
  const map = new Map();
  if (!existsSync(file)) return map;
  const rl = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  let first = true;
  for await (const line of rl) {
    if (first) { first = false; continue; }
    if (!line.trim()) continue;
    // first two CSV fields (stno,idno) — neither contains comma/quote
    const m = line.match(/^([^,]*),([^,]*)/);
    if (!m) continue;
    const stno = normalize(m[1]);
    const idno = normalize(m[2]);
    if (stno) map.set(stno, idno);
  }
  return map;
}

async function main() {
  mkdirSync(`${DIR}/report`, { recursive: true });
  const summary = {};
  const allChanges = [];
  for (const uni of UNIS) {
    const idno = await loadIdno(uni);
    const res = await pool.query(`
      SELECT s."studentCode" AS stno, s."userId" AS uid,
             u."nationalCodeEnc" AS enc, u."nationalCodeBlindIndex" AS blind
      FROM students s JOIN users u ON u.id = s."userId"
      WHERE s."universityId" = $1`, [uni]);

    let matched = 0, noSource = 0, sourceEmpty = 0;
    let same = 0, wrong = 0, missing = 0, invalidSource = 0, decryptErr = 0;
    let wouldUpdate = 0, updated = 0;
    const changes = [];
    for (const row of res.rows) {
      const stno = normalize(row.stno);
      if (!idno.has(stno)) { noSource++; continue; }
      const src = idno.get(stno);
      if (!src) { sourceEmpty++; continue; }
      matched++;
      const dec = decrypt(row.enc);
      if (dec.error === 'decrypt-failed') { decryptErr++; continue; }
      const cur = normalize(dec.plain);
      if (cur === src) { same++; continue; }
      const valid = ncValid(src);
      if (!valid && !INCLUDE_INVALID) {
        invalidSource++;
        changes.push({ uni, stno, uid: row.uid, current: cur, source: src, valid, action: 'skip-invalid-source' });
        continue;
      }
      if (!cur) missing++; else wrong++;
      wouldUpdate++;
      const rec = { uni, stno, uid: row.uid, current: cur, source: src, valid, hadEnc: !!row.enc, action: APPLY ? 'updated' : 'would-update' };
      changes.push(rec);
      allChanges.push(rec);
      if (APPLY) {
        await pool.query(
          `UPDATE users SET "nationalCodeEnc"=$1, "nationalCodeBlindIndex"=$2 WHERE id=$3`,
          [encrypt(src), blind(src), row.uid]
        );
        updated++;
      }
    }
    summary[uni] = {
      students: res.rowCount, sourceRows: idno.size,
      matched, noSource, sourceEmpty, same, wrong, missing, invalidSource, decryptErr,
      wouldUpdate, updated: APPLY ? updated : 0, mode: APPLY ? 'apply' : 'dry-run'
    };
    writeFileSync(`${DIR}/report/nc_changes_${uni}.json`, JSON.stringify(changes, null, 2), 'utf8');
    console.log(`uni ${uni}:`, JSON.stringify(summary[uni]));
  }
  writeFileSync(`${DIR}/report/nc_summary.json`, JSON.stringify({ at: new Date().toISOString(), apply: APPLY, summary }, null, 2), 'utf8');
  writeFileSync(`${DIR}/report/nc_changes_all.json`, JSON.stringify(allChanges, null, 2), 'utf8');
  console.log('TOTAL changes:', allChanges.length, APPLY ? 'APPLIED' : 'DRY-RUN');
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
