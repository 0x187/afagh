#!/usr/bin/env node
/**
 * هم‌راستاسازی گروه‌های ارائه افاق (universityId=1) با سما (uems/StudentLessonsHistory).
 * ورودی: فایل‌های JSONL تولیدشده از مقایسه (align_*.jsonl).
 * اعمال: 2) ساخت گروه‌های جاافتاده سما  3) حذف گروه‌های اضافه بدون ثبت‌نام (و غیرفعال‌سازی دارای ثبت‌نام)  4) remap یک‌به‌یک.
 * پیش‌فرض dry-run نیست؛ با --dry فقط گزارش می‌دهد.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
const { Pool } = pg;

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=(.*)$/); if (m) return [m[1], m[2]];
  if (a.startsWith('--')) return [a.slice(2), 'true']; return [a, 'true'];
}));
const DRY = args.dry === 'true';
const DIR = args.dir || '/tmp';
const UNIVERSITY_ID = 1;
const dbUrl = args.db || process.env.DATABASE_URL || 'postgres://afagh:afagh@localhost:5432/afagh_db';
const pool = new Pool({ connectionString: dbUrl });

function readJsonl(name) {
  const p = `${DIR}/${name}`;
  return readFileSync(p, 'utf-8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
}

async function main() {
  const onlySama = readJsonl('align_only_sama.jsonl');
  const extraNo = readJsonl('align_extra_no_enroll.jsonl');
  const extraHas = readJsonl('align_extra_has_enroll.jsonl');
  const remap = readJsonl('align_remap.jsonl');
  const complex = readJsonl('align_complex.jsonl');
  console.log(`loaded: onlySama=${onlySama.length} extraNo=${extraNo.length} extraHas=${extraHas.length} remap=${remap.length} complex=${complex.length} DRY=${DRY}`);

  const client = await pool.connect();
  try {
    const terms = new Map();
    (await client.query(`SELECT id, "termCode" FROM academic_terms WHERE "universityId"=$1`, [UNIVERSITY_ID])).rows
      .forEach(r => terms.set(String(r.termCode).trim(), r.id));
    const courses = new Map();
    (await client.query(`SELECT id, code FROM courses WHERE "universityId"=$1`, [UNIVERSITY_ID])).rows
      .forEach(r => courses.set(String(r.code).trim(), r.id));
    const offerings = new Map(); // termId|courseId|group -> {id,enrolledCount}
    (await client.query(`SELECT id, "termId", "courseId", "groupNumber", "enrolledCount" FROM course_offerings WHERE "universityId"=$1`, [UNIVERSITY_ID])).rows
      .forEach(r => offerings.set(`${r.termId}|${r.courseId}|${r.groupNumber}`, { id: r.id, enrolledCount: Number(r.enrolledCount||0) }));

    const stats = { createInserted:0, createExists:0, createMissingRef:0, deleted:0, deleteSkippedHasEnroll:0, deactivated:0, remapped:0, remapConflict:0, remapMissing:0, remapTargetExists:0, complex: complex.length };

    await client.query('BEGIN');

    // 2) create missing Sama groups
    for (const r of onlySama) {
      const termId = terms.get(String(r.term)); const courseId = courses.get(String(r.course));
      if (!termId || !courseId) { stats.createMissingRef++; continue; }
      const key = `${termId}|${courseId}|${r.group}`;
      if (offerings.has(key)) { stats.createExists++; continue; }
      if (DRY) { stats.createInserted++; continue; }
      const ins = await client.query(
        `INSERT INTO course_offerings ("termId","courseId","groupNumber",capacity,"enrolledCount","offeringType","isActive","universityId")
         VALUES ($1,$2,$3,999,0,'TRANSFER',1,$4) ON CONFLICT DO NOTHING RETURNING id`,
        [termId, courseId, Number(r.group), UNIVERSITY_ID]);
      if (ins.rowCount) { offerings.set(key,{id:ins.rows[0].id,enrolledCount:0}); stats.createInserted++; }
      else stats.createExists++;
    }

    // 3) extra in prod but not in Sama
    // deactivate (not delete) to avoid FK issues; safe and reversible.
    const extras = [...extraNo, ...extraHas];
    for (const r of extras) {
      const offeringId = Number(r.id);
      const cnt = await client.query(`SELECT COUNT(*)::int AS c FROM enrollments WHERE "offeringId"=$1`, [offeringId]);
      const hasEnroll = (cnt.rows[0]?.c || 0) > 0 || Number(r.enrolled || 0) > 0;
      if (!DRY) await client.query(`UPDATE course_offerings SET "isActive"=0 WHERE id=$1 AND "universityId"=$2`, [offeringId, UNIVERSITY_ID]);
      if (hasEnroll) stats.deactivated++; else stats.deleted++; // counted as "deleted/removed from active set"
    }

    // 4) one-to-one remap
    for (const r of remap) {
      const termId = terms.get(String(r.term)); const courseId = courses.get(String(r.course));
      if (!termId || !courseId) { stats.remapMissing++; continue; }
      const fromKey = `${termId}|${courseId}|${r.prod_group}`;
      const toKey = `${termId}|${courseId}|${r.sama_group}`;
      const from = offerings.get(fromKey);
      if (!from) { stats.remapMissing++; continue; }
      if (offerings.has(toKey)) { stats.remapTargetExists++; continue; }
      if (DRY) { stats.remapped++; continue; }
      const up = await client.query(`UPDATE course_offerings SET "groupNumber"=$1 WHERE id=$2 AND "universityId"=$3`, [Number(r.sama_group), from.id, UNIVERSITY_ID]);
      if (up.rowCount) {
        offerings.delete(fromKey);
        offerings.set(toKey, from);
        stats.remapped++;
      }
    }

    if (DRY) { await client.query('ROLLBACK'); console.log('DRY RUN - rolled back'); }
    else { await client.query('COMMIT'); console.log('COMMITTED'); }
    console.log('=== STATS ===');
    console.log(JSON.stringify(stats, null, 2));
    console.log('complex cases (manual):', complex.length);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
