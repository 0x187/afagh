#!/usr/bin/env node
/**
 * اصلاح امن کد ملی دانشجویان (مخصوص علامه) با الگوی «پیدا/ساخت user با کد ملی صحیح + اتصال مجدد student».
 *
 * چرا UPDATE مستقیم users.nationalCode نه؟
 *   در علامه چند student (کدهای سال ورود متفاوت، پسوند یکسان) به یک user مشترک وصل‌اند؛
 *   کد ملیِ صحیحِ هر student در student2.txt متفاوت است. UPDATE کدِ user مشترک، کدِ بقیه را خراب می‌کند.
 *   این اسکریپت برای هر student:
 *     - اگر user هم‌دانشگاه با blind کد ملی صحیح وجود داشته باشد → student به آن وصل می‌شود.
 *     - وگرنه user تازه (کپی نام/password/نقش از user فعلی) با کد ملی صحیح ساخته و student وصل می‌شود.
 *   userهای قبلی حذف/تغییر نمی‌کنند. idempotent: اجرای دوباره همه را already-correct می‌بیند.
 *
 * پیش‌فرض dry-run. برای اعمال: --apply
 *   node scripts/repair-national-codes-relink.mjs --dir /tmp/nc2 --uni 1,2,3,5
 *   node scripts/repair-national-codes-relink.mjs --dir /tmp/nc2 --apply
 */
import { createCipheriv, createHmac, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import readline from 'node:readline';
import pg from 'pg';

const { Pool } = pg;
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); args[k] = (process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) ? process.argv[++i] : 'true'; }
}
const DIR = args.dir || '/tmp/nc2';
const APPLY = args.apply === 'true';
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
function normalize(v) {
  const fa = '۰۱۲۳۴۵۶۷۸۹', ar = '٠١٢٣٤٥٦٧٨٩';
  return String(v ?? '')
    .replace(/[۰-۹]/g, d => String(fa.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(ar.indexOf(d)))
    .replace(/[\s​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[‐‑‒–—―−-]/g, '')
    .trim();
}
const BLIND_KEY = createHmac('sha256', key).update(`${SALT}:blind-index`).digest();
function blind(nc) {
  return createHmac('sha256', BLIND_KEY).update(`v1|users.nationalCode|${normalize(nc)}`, 'utf8').digest('hex');
}
function encrypt(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${enc.toString('hex')}`;
}
function ncValid(nc) {
  const n = normalize(nc);
  if (!/^\d{10}$/.test(n) || /^(\d)\1{9}$/.test(n)) return false;
  const c = Number(n[9]);
  const s = n.slice(0, 9).split('').reduce((a, d, i) => a + Number(d) * (10 - i), 0);
  const r = s % 11;
  return (r < 2 && c === r) || (r >= 2 && c === 11 - r);
}

async function loadNc(uni) {
  const file = `${DIR}/idno_${uni}.csv`;
  const map = new Map();
  if (!existsSync(file)) return map;
  const rl = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  let first = true;
  for await (const line of rl) {
    if (first) { first = false; continue; }
    const m = line.match(/^([^,]*),([^,]*)/);
    if (!m) continue;
    const stno = normalize(m[1]); const nc = normalize(m[2]);
    if (stno && ncValid(nc)) map.set(stno, nc);
  }
  return map;
}

async function main() {
  mkdirSync(`${DIR}/report`, { recursive: true });
  const grand = {};
  for (const uni of UNIS) {
    const ncByStno = await loadNc(uni);
    const stuRes = await pool.query(`
      SELECT s.id AS sid, s."studentCode" AS code, s."userId" AS uid,
             u."firstName" AS fn, u."lastName" AS ln, u."passwordHash" AS ph,
             u."nationalCodeBlindIndex" AS blind
      FROM students s JOIN users u ON u.id = s."userId"
      WHERE s."universityId" = $1`, [uni]);
    const userRes = await pool.query(
      `SELECT id, "nationalCodeBlindIndex" AS blind FROM users WHERE "universityId"=$1 AND "nationalCodeBlindIndex" IS NOT NULL`, [uni]);
    const blindToUser = new Map();
    const blindCollisions = [];
    for (const r of userRes.rows) {
      if (blindToUser.has(r.blind)) blindCollisions.push(r.blind);
      else blindToUser.set(r.blind, r.id);
    }

    const stats = { uni, students: stuRes.rowCount, ncSources: ncByStno.size, alreadyCorrect: 0, relinkExisting: 0, createAndRelink: 0, noSource: 0, errors: 0, applied: APPLY };
    const actions = [];
    for (const s of stuRes.rows) {
      const desired = ncByStno.get(normalize(s.code));
      if (!desired) { stats.noSource++; continue; }
      const db = blind(desired);
      if (s.blind === db) { stats.alreadyCorrect++; continue; }
      try {
        let targetUid = blindToUser.get(db) || null;
        let created = false;
        if (!targetUid) {
          if (!APPLY) {
            stats.createAndRelink++;
            actions.push({ sid: s.sid, code: s.code, fromUid: s.uid, desired, action: 'would-create-user' });
            continue;
          }
          const ins = await pool.query(
            `INSERT INTO users ("firstName","lastName","passwordHash","isAlive","mustChangePassword","universityId","nationalCodeEnc","nationalCodeBlindIndex")
             VALUES ($1,$2,$3,1,0,$4,$5,$6) RETURNING id`,
            [s.fn, s.ln, s.ph, uni, encrypt(desired), db]);
          targetUid = ins.rows[0].id;
          // copy roles
          const roles = await pool.query(`SELECT "roleId","validFrom","validUntil" FROM user_roles WHERE "userId"=$1`, [s.uid]);
          for (const rr of roles.rows) {
            await pool.query(
              `INSERT INTO user_roles ("userId","roleId","validFrom","validUntil") VALUES ($1,$2,$3,$4)
               ON CONFLICT ("userId","roleId") DO NOTHING`,
              [targetUid, rr.roleId, rr.validFrom, rr.validUntil]);
          }
          blindToUser.set(db, targetUid);
          created = true;
        }
        if (APPLY) {
          await pool.query(`UPDATE students SET "userId"=$1 WHERE id=$2`, [targetUid, s.sid]);
        }
        if (created) stats.createAndRelink++; else stats.relinkExisting++;
        actions.push({ sid: s.sid, code: s.code, fromUid: s.uid, toUid: targetUid, desired, action: created ? 'created-user-relinked' : 'relinked-existing' });
      } catch (e) {
        stats.errors++;
        actions.push({ sid: s.sid, code: s.code, error: String(e.message || e).slice(0, 200) });
      }
    }
    grand[uni] = stats;
    writeFileSync(`${DIR}/report/repair_nc_${uni}.json`, JSON.stringify(stats, null, 2), 'utf8');
    writeFileSync(`${DIR}/report/repair_nc_actions_${uni}.json`, JSON.stringify(actions, null, 2), 'utf8');
    console.log(`uni ${uni}:`, JSON.stringify(stats), 'blindCollisions=', new Set(blindCollisions).size);
  }
  writeFileSync(`${DIR}/report/repair_nc_summary.json`, JSON.stringify({ at: new Date().toISOString(), apply: APPLY, grand }, null, 2), 'utf8');
  console.log(APPLY ? 'APPLIED' : 'DRY-RUN');
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
