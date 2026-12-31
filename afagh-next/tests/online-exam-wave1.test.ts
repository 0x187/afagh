/**
 * تست‌های موج ۱ حسابرسی آزمون آنلاین (P0/P1 امنیت + یکپارچگی آزمون):
 *   npx tsx tests/online-exam-wave1.test.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  EXAM_ENROLL_STATUSES, isEarlyStudentTimeout, matchesUploadMagic,
  normalizeAnswerSeq, normalizeStudentSubmitReason, orphanAnswerKeysToRemove,
} from '../src/lib/online-exam-wave1-policy.ts';
import { prepareClientEventBatch, CLIENT_ALLOWED_EVENT_TYPES } from '../src/lib/online-exam-integrity.ts';
import { parseFrozenPoolItems, pickPoolCandidates, buildQuestionSnapshot, type FrozenPoolSnapshot } from '../src/lib/online-exam-builder.ts';
import { readBodyWithLimit } from '../src/lib/api-validation.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const engine = read('src/lib/online-exam-attempt-engine.ts');
const actions = read('src/app/admin/online-exams/actions.ts');
const proctor = read('src/lib/online-exam-proctor.ts');
const builderPage = read('src/app/admin/online-exams/[id]/page.tsx');
const importRoute = read('src/app/api/admin/question-bank/import/route.ts');
const submitRoute = read('src/app/api/exam/attempt/[id]/submit/route.ts');
const eventsRoute = read('src/app/api/exam/attempt/[id]/events/route.ts');
const uploadRoute = read('src/app/api/exam/attempt/[id]/upload/route.ts');
const webcamRoute = read('src/app/api/exam/attempt/[id]/webcam/route.ts');
const monitorRoute = read('src/app/api/admin/online-exams/[id]/monitor/route.ts');
const runner = read('src/app/student/online-exams/attempt/[attemptId]/AttemptRunner.tsx');
const guard = read('src/app/student/online-exams/attempt/[attemptId]/ExamGuard.tsx');

async function main() {
  console.log('\n۱) وضعیت ثبت‌نام (DROPPED / WAITLISTED خارج از آزمون)');
  ok('فهرست وضعیت مجاز دقیقاً سه وضعیت فعال است',
    JSON.stringify(EXAM_ENROLL_STATUSES) === JSON.stringify(['REGISTERED', 'FINALIZED', 'PENDING_COUNCIL']));
  ok('startAttempt و listStudentExams و issueSebConfig همگی وضعیت ثبت‌نام را فیلتر می‌کنند',
    /en\."status" in/.test(engine)
    && /en3\."status" in \('REGISTERED', 'FINALIZED', 'PENDING_COUNCIL'\)/.test(engine)
    && /e\."status" in/.test(proctor));

  console.log('\n۲) مالکیت بانک و استخر + انجماد PER_STUDENT');
  const addFn = actions.split('export async function addExamQuestionsAction')[1]?.split('export async function createExamQuestionAction')[0] ?? '';
  ok('addExamQuestionsAction مدیر/کارشناس را رد می‌کند و فقط بانک خود استاد را می‌پذیرد',
    /if \(isPrivileged\(user\)\)/.test(addFn)
    && /eq\(question_bank_items\.ownerStaffId, staff\.id\)/.test(addFn));
  ok('کاندیداهای استخر در انتشار فقط از بانک استاد مالک‌اند (ownerStaffId یا -1)',
    /eq\(question_bank_items\.ownerStaffId, ctx\.poolOwnerStaffId \?\? -1\)/.test(actions));
  ok('استخر PER_STUDENT در انتشار با snapshot منجمد می‌شود و در startAttempt از آن خوانده می‌شود',
    /frozenPoolJson: frozen/.test(actions)
    && /parseFrozenPoolItems\(p\.frozenPoolJson\)/.test(engine));

  const frozen: FrozenPoolSnapshot = {
    ownerStaffId: 7,
    frozenAt: new Date().toISOString(),
    items: [1, 2, 3, 4].map(i => {
      const snap = buildQuestionSnapshot({ id: i, type: 'MCQ', stem: `صورت فروزشده ${i}`, stemFormat: 'TEXT', answerKeyJson: { kind: 'CHOICE', correctLabels: ['A'] }, explanation: null, partialCreditMode: null }, [{ label: 'A', body: `گزینه ${i}`, isCorrect: 1, matchKey: null }]);
      return { id: i, type: 'MCQ', difficulty: 3, topicTags: 'math', courseId: 9, snapshot: snap };
    }),
  };
  const parsedFrozen = parseFrozenPoolItems(frozen);
  ok('parseFrozenPoolItems ساختار معتبر را کامل برمی‌گرداند و خراب را رد می‌کند',
    parsedFrozen.length === 4
    && parseFrozenPoolItems({ items: [{ id: -1, snapshot: {} }] }).length === 0
    && parseFrozenPoolItems(null).length === 0);
  const drawFromFrozen = pickPoolCandidates(parsedFrozen, { drawCount: 3, typeFilter: 'MCQ' }, 'seed-1');
  ok('قرعه‌کشی از استخر منجمد حتی با تغییر بانک زنده فقط سؤال‌های snapshot‌شده را می‌دهد',
    drawFromFrozen.length === 3 && drawFromFrozen.every(q => parsedFrozen.some(f => f.id === q.id)));

  const approveFn = actions.split('export async function approveExamAction')[1]?.split('export async function closeExamAction')[0] ?? '';
  ok('approveExamAction snapshot بانک را بازنویسی نمی‌کند و publishedByUserId استاد حفظ می‌شود',
    /validateFrozenExam\(tx, exam,/.test(approveFn)
    && !/materializeAndValidateExam/.test(approveFn)
    && /publishedByUserId: exam\.publishedByUserId \?\? user\.id/.test(approveFn));
  ok('سازنده متن/گزینه‌ها را در صورت وجود snapshot از snapshot نشان می‌دهد نه بانک زنده',
    /snap\?\.stem \?\? q\.stem/.test(builderPage) && /snap\.options\.map/.test(builderPage));

  console.log('\n۳) سخت‌سازی ایمپورت');
  ok('ایمپورت فقط DRAFT را می‌پذیرد (PENDING_APPROVAL منجمد است)',
    /isExamEditableStatus\(exam\.status\)/.test(importRoute) && !importRoute.includes("exam.status !== 'PENDING_APPROVAL'"));
  ok('dedup و اتصال ایمپورت فقط در مالکیت همان استاد است',
    /eq\(question_bank_items\.ownerStaffId, staff\.id\)[\s\S]{0,120}ne\(question_bank_items\.status, 'RETIRED'\)/.test(importRoute)
    && /eq\(question_bank_items\.ownerStaffId, staff\.id\)/.test(importRoute.split('const wantedIds')[1] ?? ''));
  ok('احراز و سقف حجم بدنه پیش از پارس formData ایمپورت اجرا می‌شود',
    importRoute.indexOf('readBodyWithLimit(req') < importRoute.indexOf('.formData()')
    && importRoute.indexOf('getStaffByUser(user.id)') < importRoute.indexOf('readBodyWithLimit(req'));

  console.log('\n۴) قفل TIMEOUT زودهنگام و دلیل سابمیت دانشجو');
  const expMs = Date.UTC(2026, 11, 26, 12, 0, 0);
  ok('ارسال TIMEOUT دانشجو پیش از مهلت مسدود و پس از مهلت آزاد است',
    isEarlyStudentTimeout('TIMEOUT', 11, expMs - 60_000, expMs) === true
    && isEarlyStudentTimeout('TIMEOUT', 11, expMs + 1, expMs) === false
    && isEarlyStudentTimeout('TIMEOUT', null, expMs - 60_000, expMs) === false);
  ok('دلایل FORCED/PROCTOR از کلاینت به MANUAL نرمال می‌شوند',
    normalizeStudentSubmitReason('PROCTOR') === 'MANUAL'
    && normalizeStudentSubmitReason('FORCED') === 'MANUAL'
    && normalizeStudentSubmitReason('TIMEOUT') === 'TIMEOUT');
  ok('روت submit و submitAttempt و submitCore هر سه گارد را دارند',
    /normalizeStudentSubmitReason\(parsed\.data\.reason\)/.test(submitRoute)
    && /const safeReason: 'MANUAL' \| 'TIMEOUT' = reason === 'TIMEOUT'/.test(engine)
    && /isEarlyStudentTimeout\(reason, actor\.studentId/.test(engine));
  ok('رویداد ارسال خود دانشجو SUBMIT است نه FORCE_SUBMIT',
    /type: actor\.studentId == null && reason !== 'MANUAL' \? 'FORCE_SUBMIT' : 'SUBMIT'/.test(engine));

  console.log('\n۵) یکنواختی seq در سطح DB و نرمال‌سازی');
  ok('normalizeAnswerSeq فقط صحیح نامنفی را می‌پذیرد',
    normalizeAnswerSeq(0) === 0 && normalizeAnswerSeq(42) === 42
    && normalizeAnswerSeq(-1) === null && normalizeAnswerSeq(1.5) === null
    && normalizeAnswerSeq('abc') === null && normalizeAnswerSeq(null) === null);
  ok('CTE ذخیرهٔ پاسخ seq را در DB مقایسه و ذخیره می‌کند و قفل FOR UPDATE حفظ شده',
    /"answerSeq" = coalesce\(/.test(engine)
    && /coalesce\(aq\."answerSeq", 0\) <= \$\{seqVal\}::int/.test(engine)
    && /"status" = 'IN_PROGRESS'\s*for update/.test(engine));

  console.log('\n۶) سقف حجم بدنهٔ HTTP (readBodyWithLimit)');
  {
    const small = await readBodyWithLimit(new Request('http://x/api', { method: 'POST', body: 'سلام دنیا' }), 100);
    ok('بدنهٔ کوچک کامل خوانده می‌شود', small.ok && small.buffer.toString('utf8') === 'سلام دنیا');
    const big = await readBodyWithLimit(new Request('http://x/api', { method: 'POST', body: 'a'.repeat(50_000) }), 1000);
    ok('بدنهٔ بزرگتر از سقف (بدون اتکا به Content-Length) با ۴۱۳ رد می‌شود', !big.ok && big.status === 413);
    const lying = await readBodyWithLimit(new Request('http://x/api', {
      method: 'POST', headers: { 'content-length': '9999999' }, body: 'hi',
    }), 1000);
    ok('هدر Content-Length بیش از سقف پیش از خواندن رد می‌شود', !lying.ok && lying.status === 413);
  }

  console.log('\n۷) رخدادهای مراقبتی: سقف ۲۰ واقعی، فهرست مجاز و تلاش منجمد');
  {
    const flood: Array<{ type: string; severity?: string; payload: Record<string, unknown> }> = Array.from({ length: 15_000 }, (_, i) => ({
      type: i % 2 === 0 ? 'TAB_BLUR' : 'PROCTOR_NOTE',
      severity: 'INFO',
      payload: { deviceHash: i.toString(16).padStart(32, 'a') },
    }));
    flood.push({ type: 'FORCE_SUBMIT', payload: {} }, { type: 'PROCTOR_VOID', payload: {} }, { type: 'TIME_EXTENDED', payload: {} }, { type: 'DEVICE_CHANGE', payload: {} });
    const prep = prepareClientEventBatch(flood, 99, null);
    ok('سیل ۱۵۰۰۰ رخداد با deviceHash متفاوت حداکثر ۲۰ ردیف تولید می‌کند',
      prep.rows.length === 20 && prep.rows.every(r => r.attemptId === 99));
    ok('هیچ نوع ممنوعه‌ای (PROCTOR_*/FORCE_SUBMIT/TIME_EXTENDED/DEVICE_CHANGE ورودی) درج نمی‌شود',
      prep.rows.every(r => CLIENT_ALLOWED_EVENT_TYPES.has(r.type) || r.type === 'DEVICE_CHANGE')
      && prep.rows.filter(r => r.type === 'DEVICE_CHANGE').length <= 1
      && !prep.rows.some(r => ['PROCTOR_NOTE', 'FORCE_SUBMIT', 'PROCTOR_VOID', 'TIME_EXTENDED'].includes(r.type)));
    ok('قید اولین دستگاه و تشخیص تغییر دستگاه درست کار می‌کند',
      prepareClientEventBatch([{ type: 'TAB_BLUR', payload: { deviceHash: 'a'.repeat(32) } }], 1, null).deviceHashToBind === 'a'.repeat(32));
    const devChange = prepareClientEventBatch([
      { type: 'TAB_BLUR', payload: { deviceHash: 'b'.repeat(32) } },
      { type: 'TAB_BLUR', payload: { deviceHash: 'c'.repeat(32) } },
    ], 1, 'b'.repeat(32));
    ok('دستگاه متفاوت حداکثر یک DEVICE_CHANGE با شدت سرور تولید می‌کند',
      devChange.rows.filter(r => r.type === 'DEVICE_CHANGE').length === 1
      && devChange.rows.find(r => r.type === 'DEVICE_CHANGE')?.severity === 'HIGH');
    const sev = prepareClientEventBatch([{ type: 'TAB_BLUR', severity: 'INFO', payload: { big: 'x'.repeat(5000) } }], 1, null);
    ok('شدت رخداد را سرور تعیین می‌کند و payload بزرگ بریده می‌شود',
      sev.rows[0]?.severity === 'WARN' && (sev.rows[0]?.payloadJson as { truncated?: boolean })?.truncated === true);
  }
  ok('logEvents رخداد تلاش بسته‌شده را بدون تغییر integrity/heartbeat نادیده می‌گیرد',
    /if \(attempt\.status !== 'IN_PROGRESS'\) return \{ ok: true, ignored: true \};/.test(engine));

  console.log('\n۸) ریت‌لیمیت ضد NAT، آپلود و EXTEND_ALL');
  ok('سطل‌های ریت‌لیمیت مسیرهای حساس بر پایهٔ user.id (و attemptId) هستند نه IP خام',
    /rateLimit\(`exam:events:u\$\{user\.id\}:a\$\{attemptId\}`/.test(eventsRoute)
    && /rateLimit\(`exam:webcam:u\$\{user\.id\}:a\$\{attemptId\}`/.test(webcamRoute)
    && !/exam:webcam:\$\{await clientIp\(\)\}/.test(webcamRoute));
  ok('مسیرهای answer/submit/start/heartbeat همگی rateLimit دارند',
    read('src/app/api/exam/attempt/[id]/answer/route.ts').includes('rateLimit(`exam:answer:u')
    && read('src/app/api/exam/attempt/[id]/heartbeat/route.ts').includes('rateLimit(`exam:heartbeat:u')
    && submitRoute.includes('rateLimit(`exam:submit:u')
    && read('src/app/api/exam/start/route.ts').includes('rateLimit(`exam:start:u'));
  ok('آپلود سقف حجم پیش از بدنه + بررسی magic bytes + پاک‌سازی فایل قبلی دارد',
    uploadRoute.indexOf('readBodyWithLimit(') < uploadRoute.indexOf('.formData()')
    && /matchesUploadMagic\(buf, ext\)/.test(uploadRoute)
    && /orphanAnswerKeysToRemove\(aq\.answerJson/.test(uploadRoute)
    && /removeArchiveObject\(oldKey\)/.test(uploadRoute));
  ok('magic bytes فایل جعلی را رد می‌کند',
    matchesUploadMagic(Buffer.from('%PDF-1.7\n'), 'pdf')
    && matchesUploadMagic(Buffer.from('89504e470d0a1a0a00000000', 'hex'), 'png')
    && !matchesUploadMagic(Buffer.from('<?php echo 1; ?>'), 'jpg')
    && !matchesUploadMagic(Buffer.from('MZ900000', 'ascii'), 'pdf'));
  ok('orphanAnswerKeysToRemove فقط کلیدهای همان تلاش/سؤال و بدون تداخل را برمی‌گرداند',
    orphanAnswerKeysToRemove({ kind: 'FILE', fileId: 'exam-answers/1/2/a.pdf', files: [{ id: 'exam-answers/1/2/b.pdf' }, { id: 'exam-answers/1/99/x.pdf' }, { id: '../secret' }] }, 1, 2, 'exam-answers/1/2/a.pdf')
      .join(',') === 'exam-answers/1/2/b.pdf');
  ok('اکشن مراقب EXTEND_ALL در مسیر monitor نیز فعال شد و attemptId لازم ندارد',
    /case 'EXTEND_ALL':/.test(monitorRoute) && /input\.action !== 'EXTEND_ALL'/.test(monitorRoute));
  ok('سیاست SEB سختگیرانه قابل تنظیم و پیش‌فرضش سازگار (۰) است',
    read('src/lib/settings.ts').includes("key: 'ONLINE_EXAM_STRICT_SEB_REQUIRED'")
    && /ONLINE_EXAM_STRICT_SEB_REQUIRED/.test(proctor));

  console.log('\n۹) سازگاری کلاینت رانر و نگهبان با تمدید و قطعی شبکه');
  ok('flush قفل تک‌پروازی و keepalive دارد و تایمر مبنای یکنواخت با همگام‌سازی سرور است',
    /flushPromiseRef\.current/.test(runner) && /keepalive: true/.test(runner)
    && /deadlineMonoRef\.current = performance\.now\(\)/.test(runner)
    && /syncDeadline\(d\.remainingMs\)/.test(runner));
  ok('ارسال دستی با پاسخ ذخیره‌نشده متوقف می‌شود',
    /reason === 'MANUAL' && \(!flushed \|\| dirtyRef\.current\.size > 0\)/.test(runner));
  ok('ExamGuard صف تلاش مجدد سقف‌دار با Retry-After دارد',
    /eventQueueRef/.test(guard) && /retry-after/.test(guard) && /200/.test(guard));

  console.log('\n۱۰) مهاجرت پایگاه‌داده');
  const sql0192 = read('drizzle/0192_online_exam_wave1.sql');
  const journal = JSON.parse(read('drizzle/meta/_journal.json')) as { entries: { tag: string; idx: number; when: number }[] };
  const entry = journal.entries.find(e => e.tag === '0192_online_exam_wave1');
  const prev = journal.entries[journal.entries.indexOf(entry!) - 1];
  ok('مهاجرت 0192 ثبت‌شده، زمانی یکنواخت دارد و هر دو ستون را می‌سازد',
    !!entry && !!prev && entry.when > prev.when
    && /online_exam_pool_rules/.test(sql0192) && /"frozenPoolJson"/.test(sql0192)
    && /online_exam_attempt_questions/.test(sql0192) && /"answerSeq"/.test(sql0192));

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق\n`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
