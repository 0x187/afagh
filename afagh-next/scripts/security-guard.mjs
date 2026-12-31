#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  گارد استاتیک امنیتی (Batch 1) — سند مرجع: docs/SECURITY-TEST-CHECKLIST-20.md
 *
 *  اجرا: npm run security:guard   (یا node scripts/security-guard.mjs)
 *  خروجی ۰ = همهٔ شاهدها برقرارند؛ خروجی ۱ = حداقل یک شاهد امنیتی نقض شده.
 *
 *  این گارد مکمل ابزارهای موجود CI است و جایگزین آن‌ها نیست:
 *   • Gitleaks (.github/workflows/security.yml) → S01 تاریخچهٔ گیت
 *   • npm audit / scripts/ci-audit.mjs          → S02 وابستگی‌ها
 *   • scripts/audit-actions.mjs                  → S03 (در اینجا فراخوانی می‌شود)
 *   • scripts/rls-test.mjs                       → S11 جداسازی سطری
 *
 *  اصول طراحی:
 *   • بدون وابستگی خارجی، قطعی، سریع (< 2s) و مناسب برای هر PR.
 *   • هر چک دقیقاً به شناسهٔ Sxx در چک‌لیست ۲۰-test نگاشت می‌شود.
 *   • به‌جای «اسکن عمومی پر از مثبت کاذب»، شاهدهای سختِ سیاست امنیتی
 *     آزمون آنلاین و بانک سؤالات را در کد بررسی می‌کند.
 * ════════════════════════════════════════════════════════════════════════
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(ROOT, '..');
const CODE_EXTS = new Set(['.ts', '.tsx', '.mjs', '.js', '.css']);

const results = [];

function walk(absDir, filter = () => true) {
  if (!existsSync(absDir)) return [];
  const out = [];
  for (const entry of readdirSync(absDir)) {
    const full = path.join(absDir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry.startsWith('.') || entry === 'dist') continue;
      out.push(...walk(full, filter));
    } else if (filter(full)) {
      out.push(full);
    }
  }
  return out;
}

function read(rel) {
  const abs = path.resolve(ROOT, rel);
  return existsSync(abs) ? readFileSync(abs, 'utf8') : '';
}

function readRepo(rel) {
  const abs = path.resolve(REPO, rel);
  return existsSync(abs) ? readFileSync(abs, 'utf8') : '';
}

function codeFiles(relDir) {
  return walk(path.resolve(ROOT, relDir), f => CODE_EXTS.has(path.extname(f)));
}

function check(id, title, fn) {
  try {
    const problems = fn() || [];
    results.push({ id, title, problems });
  } catch (err) {
    results.push({ id, title, problems: [`خطای اجرای گارد: ${err instanceof Error ? err.message : String(err)}`] });
  }
}

function expectAll(rel, needles) {
  const src = read(rel);
  if (!src) return [`فایل یافت نشد: ${rel}`];
  return needles.filter(n => !src.includes(n)).map(n => `«${n}» در ${rel} یافت نشد`);
}

// ── S01: راز در کد/باندل کلاینت (تکمیل‌کنندهٔ Gitleaks) ──
check('S01', 'عدم نشت راز در NEXT_PUBLIC_* و الگوهای کلید سرویس', () => {
  const problems = [];
  const secretName = /NEXT_PUBLIC_[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PRIVATE|API_KEY|ACCESS_KEY)/i;
  const secretValue = /(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;
  for (const file of codeFiles('src')) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (secretName.test(line) || secretValue.test(line)) {
        problems.push(`${rel}:${i + 1} الگوی راز بالقوه`);
      }
    });
  }
  return problems;
});

// ── S03: همهٔ Server Actions گارددار ──
check('S03', 'هیچ Server Action بدون گارد دسترسی', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'audit-actions.mjs')], {
    cwd: ROOT, encoding: 'utf8', timeout: 60_000,
  });
  if (r.status !== 0) {
    return [(r.stdout || '') + (r.stderr || '') || `audit-actions.mjs با وضعیت ${r.status} خاتمه یافت`];
  }
  return [];
});

// ── S04: اجرای پویای ناامن ──
check('S04', 'عدم وجود eval / new Function / execSync در کد اپلیکیشن', () => {
  const problems = [];
  const bad = /(?<![.\w])\beval\s*\(|\bnew Function\s*\(|\bexecSync\s*\(|\bchild_process\.exec\s*\(/;
  for (const dir of ['src/app', 'src/lib']) {
    for (const file of codeFiles(dir)) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (bad.test(line)) problems.push(`${rel}:${i + 1} اجرای پویا: ${line.trim().slice(0, 90)}`);
      });
    }
  }
  return problems;
});

// ── S05: پارامتری‌سازی SQL در حوزه آزمون ──
check('S05', 'کوئریهای پارامتری در ماژول آزمون آنلاین', () => {
  const problems = [];
  const dirs = ['src/app/api/exam', 'src/app/admin/online-exams', 'src/app/student/online-exams'];
  const files = dirs.flatMap(d => codeFiles(d));
  files.push(...walk(path.resolve(ROOT, 'src/lib'), f =>
    path.basename(f).startsWith('online-exam-') && CODE_EXTS.has(path.extname(f))));
  const bad = /\bsql\.raw\s*\(|["']\s*(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*["']\s*\+/i;
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (bad.test(line)) problems.push(`${rel}:${i + 1} SQL ناپارامتری: ${line.trim().slice(0, 90)}`);
    });
  }
  return problems;
});

// ── S06: محرمانگی بانک سؤالات اساتید ──
check('S06', 'انحصار مالکیت و محرمانگی بانک سؤالات برای استاد', () => {
  return [
    ...expectAll('src/app/admin/question-bank/page.tsx', ['isPrivileged(user)', 'redirect(', 'question_bank_items.ownerStaffId, staff.id']),
    ...expectAll('src/app/admin/question-bank/actions.ts', ['requireProfessorStaff', 'ownerStaffId']),
    ...expectAll('src/app/api/admin/question-bank/import/route.ts', ['isPrivileged(user)', 'ownerStaffId: number | null = staff.id', 'isExamEditableStatus(exam.status)']),
    ...expectAll('src/app/admin/online-exams/[id]/page.tsx', ['const bank = contentLocked || !staff ? []', 'eq(question_bank_items.ownerStaffId, staff.id)']),
    // موج ۱: بستن IDOR افزودن سؤال و محدودسازی/انجماد استخر + عدم بازنویسی snapshot در تأیید
    ...expectAll('src/app/admin/online-exams/actions.ts', [
      'if (isPrivileged(user))',
      'eq(question_bank_items.ownerStaffId, staff.id)',
      'eq(question_bank_items.ownerStaffId, ctx.poolOwnerStaffId ?? -1)',
      'frozenPoolJson: frozen',
      'validateFrozenExam(tx, exam,',
    ]),
    // موج ۲/۳: تصاویر سؤال فقط از آرشیو استاد مالک و با بررسی magic bytes
    ...expectAll('src/app/api/admin/question-bank/media/route.ts', [
      'isPrivileged(user)', 'matchesUploadMagic', "exam-media/${staff.id}/", 'readBodyWithLimit',
    ]),
    ...expectAll('src/app/api/exam/file/route.ts', [
      'MEDIA_RE', "'Cache-Control': 'no-store'", 'X-Content-Type-Options',
    ]),
    ...expectAll('src/lib/question-media.ts', ['MEDIA_KEY_RE', 'normalizeQuestionMedia']),
    ...expectAll('src/app/admin/question-bank/actions.ts', ['normalizeQuestionMedia(input.mediaJson)', 'ownPrefix']),
    ...expectAll('src/app/api/admin/question-bank/import/route.ts', ['mediaJson: q.media?.length ? q.media : null', 'courseIdByQ']),
  ];
});

// ── S07: یکپارچگی چرخهٔ تلاش آزمون ──
check('S07', 'قفل پاسخ، تکمیل خودکار و Cron امن تلاشها', () => {
  const scheduler = readRepo('deploy/scheduler.sh');
  return [
    ...expectAll('src/lib/online-exam-attempt-engine.ts', [
      'for update', 'finalizeExpiredAttempts', 'finalizeExamOpenAttempts', "'IN_PROGRESS'",
      'coalesce(aq."answerSeq", 0) <=', 'isEarlyStudentTimeout(', 'EXAM_ENROLL_STATUSES',
      'prepareClientEventBatch(', 'parseFrozenPoolItems(p.frozenPoolJson)',
    ]),
    ...expectAll('src/lib/online-exam-integrity.ts', ['CLIENT_ALLOWED_EVENT_TYPES', 'MAX_CLIENT_EVENTS_PER_BATCH']),
    ...expectAll('src/app/api/exam/attempt/[id]/events/route.ts', ['readBodyWithLimit(req', 'exam:events:u${user.id}:a${attemptId}']),
    ...expectAll('src/app/api/exam/attempt/[id]/submit/route.ts', ['normalizeStudentSubmitReason']),
    ...expectAll('src/app/api/cron/online-exam-finalize/route.ts', ['ONLINE_EXAM_FINALIZE_CRON_SECRET']),
    ...(scheduler.includes('/api/cron/online-exam-finalize') ? [] : ['deploy/scheduler.sh فاقد فراخوان /api/cron/online-exam-finalize است']),
    ...expectAll('src/app/admin/online-exams/actions.ts', [
      'finalizeExamOpenAttempts',
      'formalTypes.includes(input.examType as ExamType)',
      'requireEduApproval: isPrivileged(user)',
      'استخرهای «هر دانشجو جداگانه» هم‌پوشان‌اند',
    ]),
    // موج ۲/۳: یکپارچگی نمره و پارس امن Moodle/XML
    ...expectAll('src/lib/online-exam-grading.ts', ['negativeOf(snapshot)', 'negativeScore: negative']),
    ...expectAll('src/lib/online-exam-grading-engine.ts', [
      'notifyStudent: beforePending > 0 && pending === 0',
      'تصحیح دستی سؤالات عینی فقط توسط استاد',
      'ONLINE_EXAM_GRADE_SYNC_UPDATE',
    ]),
    ...expectAll('src/lib/moodle-xml-import.ts', ['processEntities: false', 'decodeXmlEntities', 'decodeXmlBuffer']),
  ];
});

// ── S08: هدرهای امنیتی و no-store ──
check('S08', 'هماهنگی هدرهای لبه، CSP و عدم کش پاسخ آزمون', () => {
  const problems = [
    ...expectAll('next.config.mjs', [
      "X-Frame-Options', value: 'SAMEORIGIN",
      "frame-ancestors 'self'",
      "'/api/exam/attempt',",
      "'/api/exam/file',",
      "'/student/online-exams',",
      'no-store',
    ]),
    ...(readRepo('caddy/Caddyfile').includes('X-Frame-Options "SAMEORIGIN"') ? [] : ['caddy/Caddyfile فاقد X-Frame-Options SAMEORIGIN است']),
    ...(readRepo('caddy/Caddyfile').includes("frame-ancestors 'self'") ? [] : ['caddy/Caddyfile فاقد frame-ancestors self است']),
  ];
  const next = read('next.config.mjs');
  if (/frame-ancestors[^;"']*\*/i.test(next)) problems.push('wildcard frame-ancestors در next.config.mjs');
  return problems;
});

// ── S14: CSRF و احراز هویت در API آزمون ──
check('S14', 'احراز هویت و CSRF در تمام Route Handlerهای آزمون', () => {
  const problems = [];
  const routes = walk(path.resolve(ROOT, 'src/app/api/exam'), f => path.basename(f) === 'route.ts');
  if (routes.length === 0) problems.push('هیچ مسیر API آزمون یافت نشد');
  for (const file of routes) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const src = readFileSync(file, 'utf8');
    if (!src.includes('getSessionUser(')) problems.push(`${rel}: فاقد getSessionUser`);
    const mutating = /\bexport\s+(?:async\s+)?function\s+(POST|PATCH|PUT|DELETE)\b/.test(src);
    if (mutating && !src.includes('assertCsrf(')) problems.push(`${rel}: متد تغییردهنده بدون assertCsrf`);
    if (src.includes("dynamic = 'force-static'")) problems.push(`${rel}: force-static ممنوع است`);
  }
  return problems;
});

// ── گزارش ──
let failed = 0;
console.log('\nگارد امنیتی استاتیک آفاق (Batch 1) — docs/SECURITY-TEST-CHECKLIST-20.md\n');
for (const r of results) {
  if (r.problems.length) {
    failed++;
    console.log(`✗ ${r.id}  ${r.title}`);
    for (const p of r.problems) console.log(`    - ${p}`);
  } else {
    console.log(`✓ ${r.id}  ${r.title}`);
  }
}
console.log(`\nنتیجه: ${results.length - failed}/${results.length} گارد گذشت`);
process.exit(failed ? 1 : 0);
