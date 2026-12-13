#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  Seed آزمون آنلاین برای بار-آزمایی ۲۰۰۰ نفره (فاز ۶)
 *
 *  چه می‌سازد (همه در ترم جداگانهٔ LOE-1405 با isCurrent=0 — به دادهٔ
 *  آموزشی/مالی واقعی دست نمی‌زند):
 *    · ۲۰۰۰ کاربر/دانشجو با پیشوند قابل‌تشخیص (nationalCode=99xxxxxxxx،
 *      studentCode=LOE########)
 *    · یک درس/ارائه + ثبت‌نام همهٔ دانشجوها
 *    · یک آزمون آنلاین PUBLISHED با ۳ سؤال MCQ_SINGLE (lockdown=NONE تا بار
 *      روی گارد SEB تمرکز نداشته باشد؛ SEB جدا تست دودی دارد)
 *    · یک نشست (sessions) برای هر دانشجو + توکن خام در فایل نگاشت
 *
 *  چرا نشست مستقیم: ورود ۲۰۰۰ کاربر از /api/login هم به rate-limit و هم به
 *  scrypt (هزینهٔ CPU بالا) برخورد می‌کرد و بار اصلی را از مسیر آزمون منحرف
 *  می‌کرد. این‌جا فقط توکن نشست ساخته می‌شود و بقیه از HTTP واقعی می‌گذرد.
 *
 *  اجرا:
 *    DATABASE_URL=postgres://afagh:…@127.0.0.1:5432/afagh_db \
 *      node scripts/online-exam-load-seed.mjs [--students=2000] [--reset]
 *    DATABASE_URL=… node scripts/online-exam-load-seed.mjs --cleanup
 *
 *  خروجی نگاشت: /tmp/online-exam-load-sessions.json (توکن‌های خام — فقط
 *  برای همین تست؛ پس از پایان پاک شود).
 * ════════════════════════════════════════════════════════════════════════
 */
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';

const URL = process.env.DATABASE_URL;
if (!URL) {
  console.error('❌ DATABASE_URL الزامی است (نقش مالک اسکیما، نه afagh_app).');
  process.exit(2);
}

const argOf = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const STUDENTS = Math.max(1, Math.min(5000, Number(argOf('students', '2000')) || 2000));
const RESET = process.argv.includes('--reset');
const CLEANUP = process.argv.includes('--cleanup');
const MAP_FILE = argOf('map', process.env.LOAD_MAP || '/tmp/online-exam-load-sessions.json');

const TERM_CODE = 'LOE-1405';
const COURSE_CODE = 'LOE-101';
const EXAM_TITLE = 'LOAD — آزمون بار ۲۰۰۰ نفره';
const NC_PREFIX = '99';
const ST_PREFIX = 'LOE';

const c = new pg.Client({ connectionString: URL });

async function cleanup() {
  const term = (await c.query(`SELECT id FROM academic_terms WHERE "termCode"=$1`, [TERM_CODE])).rows[0];
  if (term) {
    // ترتیب: آزمون (کاسکید تلاش/رخداد/عکس) → ثبت‌نام → ارائه → درس → ترم
    await c.query(
      `DELETE FROM online_exam_defs WHERE "termId"=$1 OR "offeringId" IN
         (SELECT id FROM course_offerings WHERE "termId"=$1)`,
      [term.id],
    );
    await c.query(
      `DELETE FROM enrollments WHERE "offeringId" IN
         (SELECT id FROM course_offerings WHERE "termId"=$1)`,
      [term.id],
    );
    await c.query(`DELETE FROM course_offerings WHERE "termId"=$1`, [term.id]);
    await c.query(`DELETE FROM courses WHERE code=$1`, [COURSE_CODE]);
    await c.query(`DELETE FROM academic_terms WHERE id=$1`, [term.id]);
  }
  await c.query(
    `DELETE FROM sessions WHERE "userId" IN
       (SELECT id FROM users WHERE "nationalCode" LIKE $1 AND "firstName"='بار')`,
    [`${NC_PREFIX}%`],
  );
  await c.query(
    `DELETE FROM students WHERE "userId" IN
       (SELECT id FROM users WHERE "nationalCode" LIKE $1 AND "firstName"='بار')`,
    [`${NC_PREFIX}%`],
  );
  await c.query(
    `DELETE FROM users WHERE "nationalCode" LIKE $1 AND "firstName"='بار'`,
    [`${NC_PREFIX}%`],
  );
  console.log('🧹 دادهٔ بار-آزمایی آزمون آنلاین پاک شد.');
}

async function main() {
  await c.connect();
  const t0 = Date.now();

  if (RESET || CLEANUP) await cleanup();
  if (CLEANUP) return;

  // ── ترم جدا (isCurrent=0) ─────────────────────────────────────────────
  // ⚠ ON CONFLICT ("termCode") کار نمی‌کند: یکتایی واقعی (universityId, termCode)
  //   است و universityId این‌جا NULL ⇒ NULL هرگز تعارض نمی‌سازد. پس دستی upsert.
  const termRow = (await c.query(
    `SELECT id FROM academic_terms WHERE "termCode"=$1 LIMIT 1`, [TERM_CODE],
  )).rows[0];
  if (termRow) {
    await c.query(`UPDATE academic_terms SET title=$2 WHERE id=$1`, [termRow.id, 'نیمسال آزمون بار آنلاین']);
  } else {
    await c.query(
      `INSERT INTO academic_terms ("termCode",title,"termType","isCurrent")
       VALUES ($1,'نیمسال آزمون بار آنلاین', 'NORMAL', 0)`,
      [TERM_CODE],
    );
  }
  const termId = (await c.query(`SELECT id FROM academic_terms WHERE "termCode"=$1 LIMIT 1`, [TERM_CODE])).rows[0].id;

  // ── درس + ارائه ──────────────────────────────────────────────────────
  // یکتایی واقعی (universityId, code) است و universityId=NULL ⇒ همان داستان.
  let courseId = (await c.query(`SELECT id FROM courses WHERE code=$1 LIMIT 1`, [COURSE_CODE])).rows[0]?.id;
  if (!courseId) {
    courseId = (await c.query(
      `INSERT INTO courses (code,title,units,"courseType","gradingType")
       VALUES ($1,'درس بار-آزمایی آنلاین',3,'نظری','NUMERIC') RETURNING id`,
      [COURSE_CODE],
    )).rows[0].id;
  }

  const existingOffering = (await c.query(
    `SELECT id FROM course_offerings WHERE "termId"=$1 AND "courseId"=$2 LIMIT 1`,
    [termId, courseId],
  )).rows[0];
  if (existingOffering) {
    throw new Error('ارائه از قبل هست — برای ساخت دوباره --reset بزنید.');
  }
  const offeringId = (await c.query(
    `INSERT INTO course_offerings ("termId","courseId",capacity,"enrolledCount","offeringType","isActive")
     VALUES ($1,$2,$3,$4,'NORMAL',1) RETURNING id`,
    [termId, courseId, STUDENTS + 100, STUDENTS],
  )).rows[0].id;

  // ── مقطع/آیین‌نامهٔ موجود برای ردیف دانشجو (الزام NOT NULL) ────────────
  const deg = (await c.query(`SELECT id FROM degree_level_configs ORDER BY id LIMIT 1`)).rows[0];
  if (!deg) throw new Error('degree_level_configs خالی است — seed-base اجرا نشده؟');
  let reg = (await c.query(`SELECT id FROM educational_regulations ORDER BY id LIMIT 1`)).rows[0];
  if (!reg) {
    reg = (await c.query(
      `INSERT INTO educational_regulations (title,"degreeLevelId","effectiveFromYear","rulesConfig")
       VALUES ('آیین‌نامهٔ بار-آزمایی',$1,1403,'{}') RETURNING id`,
      [deg.id],
    )).rows[0];
  }

  // ── ۲۰۰۰ کاربر (رمز ساختگی معتبر؛ ورود از این حساب‌ها لازم نیست) ──────
  // users.nationalCode یکتا نیست؛ پس «فقط اگر هیچ‌کدام نیست» درج می‌کنیم تا
  // اجرای دوباره بدون --reset دادهٔ تکراری نسازد.
  const salt = crypto.randomBytes(16).toString('hex');
  const dummyHash = `${salt}:${crypto.scryptSync('load-only-not-a-login', salt, 32).toString('hex')}`;
  const haveUsers = Number((await c.query(
    `SELECT count(*)::int n FROM users WHERE "nationalCode" LIKE $1 AND "firstName"='بار'`,
    [`${NC_PREFIX}%`],
  )).rows[0].n);
  if (haveUsers === 0) {
    await c.query(
      `INSERT INTO users ("nationalCode","firstName","lastName","passwordHash","isActive","mustChangePassword")
       SELECT $1 || lpad(g::text, 8, '0'), 'بار', 'آزمون ' || g, $2, 1, 0
       FROM generate_series(1, $3::int) g`,
      [NC_PREFIX, dummyHash, STUDENTS],
    );
  }

  // ── دانشجو + ثبت‌نام ─────────────────────────────────────────────────
  // یکتایی (universityId, studentCode) با NULL هم تعارض نمی‌سازد؛ پس فقط وقتی
  // هیچ دانشجوی بار در DB نیست درج می‌کنیم.
  const haveStudents = Number((await c.query(
    `SELECT count(*)::int n FROM students WHERE "studentCode" LIKE $1`, [`${ST_PREFIX}%`],
  )).rows[0].n);
  if (haveStudents === 0) {
    await c.query(
      `INSERT INTO students ("userId","studentCode","degreeLevelId","regulationId","entryYear","status")
       SELECT u.id, $1 || lpad((row_number() OVER (ORDER BY u.id))::text, 8, '0'), $2, $3, 1404, 'ACTIVE'
       FROM users u
       WHERE u."nationalCode" LIKE $4 AND u."firstName"='بار'
       ORDER BY u.id`,
      [ST_PREFIX, deg.id, reg.id, `${NC_PREFIX}%`],
    );
  }

  await c.query(
    `INSERT INTO enrollments ("studentId","offeringId",status,"gradeStatus")
     SELECT s.id, $1, 'REGISTERED', 'PENDING'
     FROM students s
     WHERE s."studentCode" LIKE $2
     ON CONFLICT ("studentId","offeringId") DO NOTHING`,
    [offeringId, `${ST_PREFIX}%`],
  );

  const studentRows = (await c.query(
    `SELECT s.id, s."userId" FROM students s WHERE s."studentCode" LIKE $1 ORDER BY s.id`,
    [`${ST_PREFIX}%`],
  )).rows;
  if (studentRows.length < STUDENTS) {
    throw new Error(`فقط ${studentRows.length} دانشجو ساخته شد (انتظار ${STUDENTS}).`);
  }
  const picked = studentRows.slice(0, STUDENTS);

  // ── آزمون + ۳ سؤال MCQ_SINGLE ────────────────────────────────────────
  const examId = (await c.query(
    `INSERT INTO online_exam_defs
       ("termId","offeringId",title,description,"examType","deliveryMode","structureMode",
        "gradingMode","questionBehaviour","gradingMethod","startAt","endAt","durationMinutes",
        "graceSeconds","attemptsAllowed","shuffleQuestions","shuffleOptions","questionsPerPage",
        "lockdownLevel","webcamRequired",status,"publishedAt","resultPolicy","gradeComponent","gradeSyncMode")
     VALUES ($1,$2,$3,'آزمون بار-آزمایی فاز ۶','QUIZ','SCHEDULED','LINEAR',
             'AUTO','DEFERRED','HIGHEST', now() - interval '10 minutes', now() + interval '3 hours', 180,
             60, 1, 0, 0, 3,
             'NONE', 0, 'PUBLISHED', now(), 'AFTER_PUBLISH', 'NONE', 'REPORT_ONLY')
     RETURNING id`,
    [termId, offeringId, EXAM_TITLE],
  )).rows[0].id;

  const snapshots = [0, 1, 2].map((i) => ({
    type: 'MCQ_SINGLE',
    stem: `سؤال بار ${i + 1}: گزینهٔ درست کدام است؟`,
    stemFormat: 'PLAIN',
    options: ['A', 'B', 'C', 'D'].map((label) => ({
      label,
      body: `گزینهٔ ${label}`,
      isCorrect: label === 'A',
    })),
    answerKey: { kind: 'CHOICE', correctLabels: ['A'] },
    partialCreditMode: 'ALL_OR_NOTHING',
  }));
  for (let i = 0; i < snapshots.length; i++) {
    await c.query(
      `INSERT INTO online_exam_questions ("examId","order",score,"snapshotJson")
       VALUES ($1,$2,1,$3)`,
      [examId, i, JSON.stringify(snapshots[i])],
    );
  }

  // ── نشست‌های مستقیم + نگاشت توکن خام ─────────────────────────────────
  const expiresAt = new Date(Date.now() + 6 * 3600_000);
  const students = [];
  const CHUNK = 500;
  for (let b = 0; b < picked.length; b += CHUNK) {
    const slice = picked.slice(b, b + CHUNK);
    const values = [];
    const params = [];
    for (const s of slice) {
      const raw = crypto.randomBytes(32).toString('hex');
      const hash = crypto.createHash('sha256').update(raw).digest('hex');
      values.push(`($${params.length + 1},$${params.length + 2},$${params.length + 3})`);
      params.push(hash, s.userId, expiresAt);
      students.push({ studentId: Number(s.id), userId: Number(s.userId), token: raw });
    }
    await c.query(
      `INSERT INTO sessions (token,"userId","expiresAt") VALUES ${values.join(',')}
       ON CONFLICT (token) DO NOTHING`,
      params,
    );
  }

  fs.writeFileSync(
    MAP_FILE,
    JSON.stringify({
      examId: Number(examId),
      termCode: TERM_CODE,
      offeringId: Number(offeringId),
      createdAt: new Date().toISOString(),
      students,
    }) + '\n',
    { mode: 0o600 },
  );

  console.log('════════ seed بار-آزمایی آزمون آنلاین ════════');
  console.log(`   ترم=${TERM_CODE} (id=${termId}) · ارائه=${offeringId} · آزمون=${examId}`);
  console.log(`   دانشجو=${students.length} · سؤال=3 · lockdown=NONE`);
  console.log(`   نگاشت نشست: ${MAP_FILE} (حالت 0600)`);
  console.log(`✅ در ${((Date.now() - t0) / 1000).toFixed(1)} ثانیه`);
}

try {
  await main();
} catch (e) {
  console.error('❌ خطا:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await c.end().catch(() => {});
}
