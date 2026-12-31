#!/usr/bin/env node
/**
 * تکمیل فیلدهای خالی پروندهٔ دانشجویان شمس از خروجی هم‌آوا.
 *
 * ایمپورت اولیهٔ شمس این ستون‌ها را خالی گذاشته بود:
 *   studyingMode (نوع دوره) · trainingMethod (شیوهٔ آموزشی) ·
 *   acceptanceType (نحوهٔ ورود) · birthProvince/birthCity (محل تولد ساختاریافته)
 *
 * ورودی: JSONL استخراج‌شده از بکاپ SQL Server هم‌آوا با این کلیدها:
 *   studentNumber, studyingModeCode, trainingMethodCode, entranceTypeCode,
 *   provinceTitle, cityTitle
 *
 * رفتار: فقط ستون‌های خالی را پر می‌کند؛ مقدار موجود را بازنویسی نمی‌کند
 * (idempotent). فقط ردیف‌های دانشگاه SHAMS را لمس می‌کند.
 *
 * اجرا:
 *   node scripts/backfill-shams-hamava-student-fields.mjs --file /tmp/hamava_students.jsonl --dry
 *   node scripts/backfill-shams-hamava-student-fields.mjs --file /tmp/hamava_students.jsonl
 *   node scripts/backfill-shams-hamava-student-fields.mjs --file ... --db postgres://...
 */
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import pg from 'pg';
import {
  hamavaStudyingModeToCourseType,
  hamavaTrainingMethodToStudyMode,
  hamavaEntranceTypeTitle,
} from './lib/hamava-student-fields-map.mjs';

const { Pool } = pg;

const raw = process.argv.slice(2);
const args = {};
for (let i = 0; i < raw.length; i++) {
  if (raw[i].startsWith('--')) {
    const key = raw[i].slice(2);
    args[key] = (raw[i + 1] && !raw[i + 1].startsWith('--')) ? raw[++i] : 'true';
  }
}

const FILE = args.file || '/tmp/hamava_students.jsonl';
const DRY = args.dry === 'true';
const dbUrl = args.db || process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

const clean = (v) => {
  const s = String(v ?? '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s === '-' || s === 'نامشخص' || s === 'NULL') return null;
  return s;
};

async function readRows(file) {
  const out = [];
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    let row;
    try { row = JSON.parse(t); } catch { continue; }
    const studentNumber = clean(row.studentNumber);
    if (!studentNumber) continue;
    out.push(row);
  }
  return out;
}

async function main() {
  const rows = await readRows(FILE);
  if (!rows.length) throw new Error(`فایل ورودی خالی/نامعتبر است: ${FILE}`);
  console.log(`ورودی هم‌آوا: ${rows.length} دانشجو از ${FILE}`);

  const client = await pool.connect();
  const stats = {
    updatedRows: 0, unmatched: 0, unchanged: 0,
    fields: { studyingMode: 0, trainingMethod: 0, acceptanceType: 0, birthProvince: 0, birthCity: 0 },
    unmapped: { studyingMode: new Set(), trainingMethod: new Set(), entranceType: new Set() },
  };
  try {
    const uniRes = await client.query(`SELECT id FROM universities WHERE code = 'SHAMS' LIMIT 1`);
    const universityId = Number(uniRes.rows[0]?.id);
    if (!universityId) throw new Error('دانشگاه شمس (SHAMS) یافت نشد.');

    const existing = new Map();
    const curRes = await client.query(
      `SELECT id, "studentCode", "studyingMode", "trainingMethod", "acceptanceType", "birthProvince", "birthCity"
         FROM students WHERE "universityId" = $1`,
      [universityId],
    );
    for (const r of curRes.rows) existing.set(String(r.studentCode || '').trim(), r);

    await client.query('BEGIN');
    for (const row of rows) {
      const code = clean(row.studentNumber);
      const cur = existing.get(code);
      if (!cur) { stats.unmatched++; continue; }

      const target = {};
      const smCode = clean(row.studyingModeCode);
      if (smCode) {
        const mapped = hamavaStudyingModeToCourseType(smCode);
        if (mapped) {
          if (!clean(cur.studyingMode)) target.studyingMode = mapped;
        } else stats.unmapped.studyingMode.add(smCode);
      }

      const tmCode = clean(row.trainingMethodCode);
      if (tmCode) {
        const mapped = hamavaTrainingMethodToStudyMode(tmCode);
        if (mapped) {
          if (!clean(cur.trainingMethod)) target.trainingMethod = mapped;
        } else stats.unmapped.trainingMethod.add(tmCode);
      }

      const etCode = clean(row.entranceTypeCode);
      if (etCode) {
        const mapped = hamavaEntranceTypeTitle(etCode);
        if (mapped) {
          if (!clean(cur.acceptanceType)) target.acceptanceType = mapped;
        } else stats.unmapped.entranceType.add(etCode);
      }

      const prov = clean(row.provinceTitle);
      const city = clean(row.cityTitle);
      if (prov && !clean(cur.birthProvince)) target.birthProvince = prov.slice(0, 100);
      if (city && !clean(cur.birthCity)) target.birthCity = city.slice(0, 100);

      const keys = Object.keys(target);
      if (!keys.length) { stats.unchanged++; continue; }

      const sets = keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ');
      const vals = [cur.id, ...keys.map((k) => target[k])];
      await client.query(`UPDATE students SET ${sets} WHERE id = $1`, vals);
      Object.assign(cur, target);
      stats.updatedRows++;
      for (const k of keys) stats.fields[k]++;
    }

    if (DRY) {
      await client.query('ROLLBACK');
      console.log('پیش‌نمایش (بدون تغییر در دیتابیس):');
    } else {
      await client.query('COMMIT');
      console.log('✅ تکمیل شد:');
    }
    console.log(`  ردیف‌های تغییرکرده: ${stats.updatedRows} | بدون تغییر: ${stats.unchanged} | بدون تطبیق در DB (حذف‌شده/ناموجود): ${stats.unmatched}`);
    console.log(`  studyingMode: ${stats.fields.studyingMode} · trainingMethod: ${stats.fields.trainingMethod} · acceptanceType: ${stats.fields.acceptanceType} · birthProvince: ${stats.fields.birthProvince} · birthCity: ${stats.fields.birthCity}`);
    for (const [k, set] of Object.entries(stats.unmapped)) {
      if (set.size) console.warn(`⚠ کدهای بدون نگاشت ${k}: ${[...set].join('، ')}`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

main()
  .catch((err) => {
    console.error('خطا در تکمیل فیلدهای دانشجویان شمس:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
