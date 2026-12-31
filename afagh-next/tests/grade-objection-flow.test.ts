/**
 * تستِ جریان «کارتابل اعتراض/بازبینی نمره» — بدون DB
 * اجرا: npx tsx tests/grade-objection-flow.test.ts
 *
 * چه چیزی را قفل می‌کند:
 *   ۱) اعتبارسنجی ورودی‌ها (دلیل اعتراض، پاسخ استاد، یادداشت تصمیم، نمره).
 *   ۲) قواعد مجوزدهی و دامنهٔ دانشگاهی (استاد صاحب اعتراض، مدیرگروه/ادمین،
 *      مصحح دوم تخصیص‌یافته، اختلاف دانشگاه).
 *   ۳) پایش وضعیت برای دانشجو (باز/بسته، برچسب وضعیت، مالکیت پرونده).
 *   ۴) audit بدون PII: allowlist دقیق کلیدها و حذف نام/کد/متن‌ها.
 *   ۵) اتصال سورس به audit و نمایش دلیل/نتیجه در پنل دانشجو.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLOSED_REVIEW_STATUSES,
  OBJECTION_AUDIT_ACTIONS,
  OPEN_REVIEW_STATUSES,
  REVIEW_STATUS_LABELS_FA,
  buildGradeObjectionAuditDetails,
  buildObjectionAuditDetails,
  canAnswerObjectionRule,
  canManageReviewRule,
  canStudentViewRequest,
  canSubmitRegradeRule,
  hasPrivilegedObjectionRole,
  isOpenReviewStatus,
  isUniversityCompatible,
  reviewStatusLabel,
  validateDecisionNote,
  validateNewObjectionGrade,
  validateObjectionReason,
  validateProfessorReply,
  validateProposedGrade,
} from '../src/lib/grade-objection-core';

let n = 0;
const eq = (name: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, name);
  n++;
  console.log(`ok ${n} - ${name}`);
};
const ok = (name: string, cond: boolean) => {
  assert.equal(cond, true, name);
  n++;
  console.log(`ok ${n} - ${name}`);
};

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/* ─────────────────────────── ۱) اعتبارسنجی ─────────────────────────── */

eq('دلیل اعتراض کوتاه رد می‌شود', validateObjectionReason('کوتاه').ok, false);
eq('دلیل اعتراض خالی رد می‌شود', validateObjectionReason('   ').ok, false);
eq('دلیل اعتراض معتبر trim می‌شود',
  validateObjectionReason('  نمرهٔ سؤال ۳ اشتباه تصحیح شده است  '),
  { ok: true, value: 'نمرهٔ سؤال ۳ اشتباه تصحیح شده است' });
eq('دلیل بیش از ۴۰۰۰ نویسه رد می‌شود', validateObjectionReason('ا'.repeat(4001)).ok, false);

eq('پاسخ استاد کوتاه رد می‌شود', validateProfessorReply('باشه').ok, false);
eq('پاسخ استاد معتبر پذیرفته می‌شود',
  validateProfessorReply('  بازبینی شد و نمره اصلاح شد  '),
  { ok: true, value: 'بازبینی شد و نمره اصلاح شد' });
eq('پاسخ استاد بیش از ۴۰۰۰ نویسه رد می‌شود', validateProfessorReply('ب'.repeat(4001)).ok, false);

eq('یادداشت تصمیم کوتاه رد می‌شود', validateDecisionNote('  ', 'دلیل رد').ok, false);
const shortNote = validateDecisionNote('a', 'دلیل رد');
ok('پیام خطای یادداشت، برچسب را دارد', !shortNote.ok && shortNote.error.includes('دلیل رد'));
eq('یادداشت تصمیم معتبر trim می‌شود',
  validateDecisionNote('  مدرک کافی نیست  ', 'دلیل رد'),
  { ok: true, value: 'مدرک کافی نیست' });

eq('نمرهٔ پیشنهادی منفی رد می‌شود', validateProposedGrade(-1, 20).ok, false);
eq('نمرهٔ پیشنهادی بالای سقف رد می‌شود', validateProposedGrade(20.5, 20).ok, false);
eq('نمرهٔ پیشنهادی NaN رد می‌شود', validateProposedGrade(Number.NaN, 20).ok, false);
eq('نمرهٔ پیشنهادی معتبر پذیرفته می‌شود', validateProposedGrade(18.25, 20), { ok: true, value: 18.25 });
eq('سقف نامعتبر رد می‌شود', validateProposedGrade(5, 0).ok, false);

eq('نمرهٔ جدید خالی رد می‌شود', validateNewObjectionGrade(null).ok, false);
eq('نمرهٔ جدید بالای ۲۰ رد می‌شود', validateNewObjectionGrade(21).ok, false);
eq('نمرهٔ جدید دو رقم اعشار می‌شود', validateNewObjectionGrade('18.256'), { ok: true, value: '18.26' });

/* ─────────────────────────── ۲) مجوزدهی/دامنه ─────────────────────────── */

ok('نقش‌های ممتاز شناسایی می‌شوند', hasPrivilegedObjectionRole(['PROFESSOR', 'ADMIN']));
eq('نقش غیرممتاز رد می‌شود', hasPrivilegedObjectionRole(['PROFESSOR', 'STUDENT']), false);
eq('نقش خالی رد می‌شود', hasPrivilegedObjectionRole(null), false);

eq('دانشگاه یکسان سازگار است', isUniversityCompatible(1, 1), true);
eq('دانشگاه متفاوت ناسازگار است', isUniversityCompatible(1, 2), false);
eq('حساب بدون دانشگاه محدود نمی‌شود (actor null)', isUniversityCompatible(null, 2), true);
eq('رکورد قدیمی بدون دانشگاه محدود نمی‌شود (request null)', isUniversityCompatible(1, null), true);
eq('هر دو null سازگار است', isUniversityCompatible(undefined, undefined), true);

// پاسخ به اعتراض: فقط استادِ صاحب همان OBJECTION و در وضعیت PENDING
eq('استاد درست می‌تواند پاسخ دهد',
  canAnswerObjectionRule({ kind: 'OBJECTION', status: 'OBJECTION_PENDING', professorStaffId: 10, actorStaffId: 10 }),
  { ok: true });
eq('استاد دیگر نمی‌تواند پاسخ دهد',
  canAnswerObjectionRule({ kind: 'OBJECTION', status: 'OBJECTION_PENDING', professorStaffId: 10, actorStaffId: 11 }).ok,
  false);
eq('پاسخ دوم به اعتراض پاسخ‌داده‌شده رد می‌شود',
  canAnswerObjectionRule({ kind: 'OBJECTION', status: 'OBJECTION_ANSWERED', professorStaffId: 10, actorStaffId: 10 }).ok,
  false);
eq('پاسخ به REVIEW از مسیر اعتراض رد می‌شود',
  canAnswerObjectionRule({ kind: 'REVIEW', status: 'OBJECTION_PENDING', professorStaffId: 10, actorStaffId: 10 }).ok,
  false);
eq('کاربر بدون پروندهٔ استاد رد می‌شود',
  canAnswerObjectionRule({ kind: 'OBJECTION', status: 'OBJECTION_PENDING', professorStaffId: 10, actorStaffId: null }).ok,
  false);

// مدیریت بازبینی: مدیرگروهِ همان پرونده یا نقش ممتاز همان دانشگاه
eq('مدیرگروه صاحب پرونده می‌تواند تخصیص دهد',
  canManageReviewRule({
    status: 'PENDING_HEAD', headStaffId: 20, actorStaffId: 20, privileged: false,
    actorUniversityId: 1, requestUniversityId: 1, allowedStatuses: ['PENDING_HEAD'],
  }),
  { ok: true });
eq('استاد غیرمدیرگروه نمی‌تواند تخصیص دهد',
  canManageReviewRule({
    status: 'PENDING_HEAD', headStaffId: 20, actorStaffId: 21, privileged: false,
    actorUniversityId: 1, requestUniversityId: 1, allowedStatuses: ['PENDING_HEAD'],
  }).code,
  'FORBIDDEN');
eq('مدیرگروه دانشگاه دیگر رد می‌شود (UNIVERSITY)',
  canManageReviewRule({
    status: 'PENDING_HEAD', headStaffId: 20, actorStaffId: 20, privileged: false,
    actorUniversityId: 2, requestUniversityId: 1, allowedStatuses: ['PENDING_HEAD'],
  }).code,
  'UNIVERSITY');
eq('ادمین دانشگاه دیگر هم رد می‌شود (UNIVERSITY)',
  canManageReviewRule({
    status: 'PENDING_HEAD', headStaffId: null, actorStaffId: null, privileged: true,
    actorUniversityId: 2, requestUniversityId: 1,
  }).code,
  'UNIVERSITY');
eq('ادمین همان دانشگاه در وضعیت نامناسب رد می‌شود (STATUS)',
  canManageReviewRule({
    status: 'RESOLVED', headStaffId: null, actorStaffId: null, privileged: true,
    actorUniversityId: 1, requestUniversityId: 1, allowedStatuses: ['PENDING_HEAD', 'ASSIGNED'],
  }).code,
  'STATUS');
eq('ادمین بدون دانشگاه (پلتفرمی) مجاز است',
  canManageReviewRule({
    status: 'ASSIGNED', headStaffId: null, actorStaffId: null, privileged: true,
    actorUniversityId: null, requestUniversityId: 1, allowedStatuses: ['PENDING_HEAD', 'ASSIGNED'],
  }),
  { ok: true });

// مصحح دوم
eq('مصحح دوم تخصیص‌یافته در وضعیت ASSIGNED می‌تواند پیشنهاد دهد',
  canSubmitRegradeRule({ status: 'ASSIGNED', assignedStaffId: 30, actorStaffId: 30 }),
  { ok: true });
eq('استاد دیگر نمی‌تواند پیشنهاد دهد',
  canSubmitRegradeRule({ status: 'ASSIGNED', assignedStaffId: 30, actorStaffId: 31 }).ok,
  false);
eq('پیشنهاد پس از خروج از ASSIGNED رد می‌شود',
  canSubmitRegradeRule({ status: 'COUNCIL', assignedStaffId: 30, actorStaffId: 30 }).ok,
  false);

/* ─────────────────────────── ۳) پایش وضعیت دانشجو ─────────────────────────── */

ok('وضعیت‌های باز درست تشخیص داده می‌شوند',
  OPEN_REVIEW_STATUSES.every(s => isOpenReviewStatus(s)) && !isOpenReviewStatus(null));
ok('وضعیت‌های بسته باز محسوب نمی‌شوند',
  CLOSED_REVIEW_STATUSES.every(s => !isOpenReviewStatus(s)));
for (const status of [...OPEN_REVIEW_STATUSES, ...CLOSED_REVIEW_STATUSES]) {
  ok(`برچسب فارسی برای ${status}`, typeof REVIEW_STATUS_LABELS_FA[status] === 'string');
  eq(`reviewStatusLabel(${status})`, reviewStatusLabel(status), REVIEW_STATUS_LABELS_FA[status]);
}
eq('برچسب خالی → خط تیره', reviewStatusLabel(null), '—');
eq('برچسب ناشناخته → خود وضعیت', reviewStatusLabel('UNKNOWN'), 'UNKNOWN');
eq('دانشجو فقط پروندهٔ خودش را می‌بیند', canStudentViewRequest(5, 5), true);
eq('دانشجو پروندهٔ دیگری را نمی‌بیند', canStudentViewRequest(5, 6), false);
eq('بدون پروندهٔ دانشجو دسترسی نیست', canStudentViewRequest(5, null), false);

/* ─────────────────────────── ۴) audit بدون PII ─────────────────────────── */

const PII = {
  studentName: 'سارا محمدی',
  studentCode: '4021251015',
  reasonText: 'متن محرمانهٔ اعتراض',
  professorReply: 'متن محرمانهٔ پاسخ استاد',
  councilNote: 'یادداشت محرمانهٔ شورا',
  regradeNote: 'یادداشت محرمانهٔ مصحح',
  note: 'یادداشت آزاد',
  reply: 'پاسخ آزاد',
  email: 'student@example.com',
  phone: '09121234567',
};

const detailsRaw = buildObjectionAuditDetails({
  requestId: 77,
  universityId: 3,
  kind: 'REVIEW',
  source: 'ONLINE',
  status: 'RESOLVED',
  previousStatus: 'COUNCIL',
  oldTotal: '14.5',
  proposedTotal: 17,
  decision: 'APPLY_CHANGE',
  graderPayHours: '2.5',
  gradeChanged: true,
  hasReply: false,
  ...PII,
});
const details = JSON.parse(detailsRaw) as Record<string, unknown>;
eq('کلیدهای audit فقط از allowlist هستند',
  Object.keys(details).sort(),
  ['decision', 'gradeChanged', 'graderPayHours', 'hasReply', 'kind', 'oldTotal',
    'previousStatus', 'proposedTotal', 'requestId', 'source', 'status', 'universityId']);
for (const [key, value] of Object.entries(PII)) {
  ok(`فیلد ${key} در audit نیست`, !(key in details) && !detailsRaw.includes(value));
}
eq('مقادیر مجاز audit درست حفظ می‌شوند',
  { requestId: details.requestId, oldTotal: details.oldTotal, proposedTotal: details.proposedTotal, graderPayHours: details.graderPayHours },
  { requestId: 77, oldTotal: 14.5, proposedTotal: 17, graderPayHours: 2.5 });

const legacyRaw = buildGradeObjectionAuditDetails({
  objectionId: 9,
  universityId: 2,
  status: 'ACCEPTED',
  previousStatus: 'PENDING',
  decision: 'ACCEPTED',
  gradeChanged: true,
  oldGrade: '12',
  newGrade: '15.5',
  ...PII,
});
const legacy = JSON.parse(legacyRaw) as Record<string, unknown>;
eq('audit مسیر قدیمی هم PII ندارد',
  [legacy.requestId, legacy.kind, legacy.source, legacy.status, legacy.previousStatus, legacy.oldTotal, legacy.proposedTotal, legacy.gradeChanged],
  [9, 'OBJECTION', 'LEGACY', 'ACCEPTED', 'PENDING', 12, 15.5, true]);
for (const [key, value] of Object.entries(PII)) {
  ok(`فیلد ${key} در audit قدیمی نیست`, !(key in legacy) && !legacyRaw.includes(value));
}

eq('نام اکشن‌های audit یکتا هستند',
  new Set(Object.values(OBJECTION_AUDIT_ACTIONS)).size,
  Object.values(OBJECTION_AUDIT_ACTIONS).length);

/* ─────────────────────────── ۵) اتصال سورس ─────────────────────────── */

const reviewLib = read('src/lib/online-exam-review.ts');
for (const action of ['CREATE', 'ANSWER', 'ASSIGN_GRADER', 'REJECT', 'REGRADE', 'COUNCIL_DECISION'] as const) {
  ok(`سورس کارتابل audit اکشن ${OBJECTION_AUDIT_ACTIONS[action]} را می‌نویسد`,
    reviewLib.includes(`OBJECTION_AUDIT_ACTIONS.${action}`));
}
ok('audit پاسخ/تصمیم‌ها داخل تراکنش نوشته می‌شود',
  reviewLib.includes('writeAuditEntry(tx,') && reviewLib.includes('db.transaction'));
ok('صف کارتابل با دانشگاه فیلتر می‌شود',
  reviewLib.includes('uniFilter') && reviewLib.includes('r."universityId" is null or r."universityId" = ${uni}'));
ok('فهرست اساتید قابل تخصیص با دانشگاه فیلتر می‌شود',
  reviewLib.includes('listProfessorsForAssignment(universityId?: number | null)'));

const legacyLib = read('src/app/admin/grade-objections/page.tsx');
ok('مسیر قدیمی audit تصمیم (پذیرش/رد) را ثبت می‌کند',
  legacyLib.includes('OBJECTION_AUDIT_ACTIONS.LEGACY_DECIDE') && legacyLib.includes('writeAuditEntry(tx,'));
const legacySubmit = read('src/app/student/requests/actions.ts');
ok('مسیر قدیمی audit ثبت اعتراض را نیز دارد',
  legacySubmit.includes('OBJECTION_AUDIT_ACTIONS.CREATE') && legacySubmit.includes('writeAuditEntry(tx,'));

const profActions = read('src/app/professor/grades/actions.ts');
ok('پاسخ استاد به اعتراض (grade_appeals) audit دارد و داخل تراکنش است',
  profActions.includes('OBJECTION_AUDIT_ACTIONS.PROFESSOR_APPEAL_RESOLVE') && profActions.includes('writeAuditEntry(tx,'));

const panel = read('src/app/student/transcript/GradeObjectionPanel.tsx');
ok('پنل دانشجو دلیل رد و نتیجهٔ بازبینی را نشان می‌دهد',
  panel.includes('دلیل رد:') && panel.includes('نتیجهٔ بازبینی مصحح دوم:') && panel.includes('regradeNote'));
const transcript = read('src/app/student/transcript/TranscriptView.tsx');
ok('کوئری کارنامه regradeNote را می‌خواند', transcript.includes('regradeNote: online_exam_review_requests.regradeNote'));
const examsClient = read('src/app/student/online-exams/StudentExamsClient.tsx');
ok('پس از بسته‌شدن اعتراض، دکمهٔ ثبت مجدد همان مسیر نمایش داده نمی‌شود',
  examsClient.includes('canSubmitNew') && examsClient.includes('reviewStatusLabel')
  && examsClient.includes('canReviewAfterObjection'));
const engine = read('src/lib/online-exam-attempt-engine.ts');
ok('کوئری آزمون نوع آخرین درخواست را هم برمی‌گرداند',
  engine.includes('as "appeal_kind"') && engine.includes('appealKind:'));

// ── قفل اعتراض به «پس از تصحیح استاد» (نه به‌محض ارسال) ──────────────────────
import { isGradedAttempt } from '../src/lib/grade-objection-core';
ok('تلاش SUBMITTED حتی با نمرهٔ خودکار، تصحیح‌شده محسوب نمیشود',
  isGradedAttempt('SUBMITTED', 1) === false);
ok('تلاش GRADING تصحیح‌شده محسوب نمیشود',
  isGradedAttempt('GRADING', 5) === false);
ok('تلاش GRADED با نمره، تصحیح‌شده محسوب میشود',
  isGradedAttempt('GRADED', 1) === true);
ok('تلاش PUBLISHED با نمره، تصحیح‌شده محسوب میشود',
  isGradedAttempt('PUBLISHED', '12.5') === true);
ok('تلاش GRADED بدون نمره تصحیح‌شده محسوب نمیشود',
  isGradedAttempt('GRADED', null) === false);

const reviewCore = read('src/lib/online-exam-review.ts');
ok('اعتراض آنلاین به تصحیح کامل استاد قفل شده است (نه پایان پنجرهٔ آزمون)',
  reviewCore.includes('isGradedAttempt(att.status, att.score)')
  && !reviewCore.includes('examWindowEnded'));
ok('اعتراض به استاد اعلان میشود و پاسخ آن به دانشجو اعلان میگردد',
  reviewCore.includes("'EXAM_OBJECTION_RECEIVED'") && reviewCore.includes("'EXAM_OBJECTION_ANSWERED'"));
const examsRow = read('src/lib/online-exam-attempt-engine.ts');
ok('فهرست آزمون فقط تلاش GRADED/PUBLISHED را مبنای نمره و اعتراض میگیرد',
  examsRow.includes("a.status in ('GRADED','PUBLISHED')") && examsRow.includes('resultVisible:'));
const fileRoute = read('src/app/api/exam/file/route.ts');
ok('فایل پاسخ و وب‌کم از طریق مسیر امن اپ سرو میشود، نه لینک داخلی MinIO',
  fileRoute.includes('S3.getObject(ARCHIVE_BUCKET, key)')
  && fileRoute.includes('exam-answers') && fileRoute.includes('exam-webcam'));
ok('دیگر از presignGet برای فایل‌های آزمون استفاده نمیشود',
  !examsClient.includes('minio:9000') && !read('src/lib/online-exam-grading-engine.ts').includes('presignGet')
  && !read('src/lib/online-exam-proctor.ts').includes('presignGet'));

// ── اعتراض در صفحهٔ تصحیح + تصحیح مجدد آنلاین + پیام در مرکز پیام ────────────
const gradingEngine = read('src/lib/online-exam-grading-engine.ts');
ok('صف تصحیح اعتراض هر تلاش را برمی‌گرداند',
  gradingEngine.includes('objection_id') && gradingEngine.includes('objectionStatus')
  && gradingEngine.includes('objection: GradingObjectionView | null'));
ok('تصحیح مجدد وضعیت PUBLISHED را به GRADED برنمی‌گرداند',
  gradingEngine.includes("attempt.status === 'PUBLISHED' ? 'PUBLISHED' : 'GRADED'"));
const gradingClient = read('src/app/admin/online-exams/[id]/grading/GradingClient.tsx');
ok('صفحهٔ تصحیح اعتراض را نشان میدهد و همهٔ سؤال‌ها را برای تصحیح مجدد قابل ویرایش می‌کند',
  gradingClient.includes('detail.objection') && gradingClient.includes('OBJECTION_STATUS_FA')
  && gradingClient.includes('q.manualScore != null ? String(q.manualScore) :')
  && gradingClient.includes('تصحیح مجدد'));
ok('اعتراض به‌صورت پیام مستقیم در مرکز پیام استاد ارسال میشود',
  reviewCore.includes('createMessageCenterMessage') && reviewCore.includes("audience: 'USER'")
  && reviewCore.includes('sendObjectionInboxMessage') && reviewCore.includes('اعتراض به نمرهٔ آزمون'));
ok('اعلان ثبت نمره/انتشار نتیجه به دانشجو چندکاناله است',
  gradingEngine.includes('notifyUserMultichannel') && gradingEngine.includes("eventCode: 'EXAM_GRADE_PUBLISHED'")
  && gradingEngine.includes('for (const r of out.recipients)'));

// ── قالب متمرکز متن اعلان‌ها (آنلاین + آفلاین) ──────────────────────────────
const tpl = read('src/lib/exam-notification-templates.ts');
ok('قالب متن اعلان‌های آزمون و اعتراض در یک فایل متمرکز است',
  tpl.includes('objectionToProfessorText') && tpl.includes('objectionAnsweredText')
  && tpl.includes('gradeFinalizedText') && tpl.includes('resultsPublishedText')
  && tpl.includes('examSubmittedText') && tpl.includes('offlineObjectionDecisionText')
  && tpl.includes('gradeAppealResolvedText') && tpl.includes('examSystemUrl'));
ok('مسیرهای آفلاین هم از قالب کامل (درس/دانشجو/لینک سامانه) استفاده می‌کنند',
  read('src/app/admin/grade-objections/page.tsx').includes('offlineObjectionDecisionText')
  && read('src/app/professor/grades/actions.ts').includes('gradeAppealResolvedText')
  && reviewCore.includes('objectionToProfessorText')
  && gradingEngine.includes('gradeFinalizedText'));

// ── طراحی موبایل صفحهٔ پایش زندهٔ آزمون ────────────────────────────────────
const monitorClient = read('src/app/admin/online-exams/[id]/monitor/MonitorClient.tsx');
ok('صفحهٔ پایش آزمون در موبایل کارت‌محور است و جدول پهن فقط دسکتاپ است',
  monitorClient.includes('className="mc-list"')
  && monitorClient.includes('className="mc-desktop overflow-x-auto')
  && monitorClient.includes('mc-card__head') && monitorClient.includes('mc-card__body')
  && monitorClient.includes('actionsFor(r)') && monitorClient.includes('min-h-[44px]'));

// ── پاسخ به اعتراض مستقیم از صف تصحیح + اعلان نتیجه به دانشجو ──────────────
const gradingActions = read('src/app/admin/online-exams/[id]/grading/actions.ts');
ok('پاسخ اعتراض از صف تصحیح همان answerObjection را فراخوانی می‌کند',
  gradingActions.includes("import { answerObjection } from '@/lib/online-exam-review'")
  && gradingActions.includes('answerObjection(user, requestId, reply)'));
ok('فرم پاسخ اعتراض در صف تصحیح حاضر است و نتیجه را به دانشجو اعلام می‌کند',
  gradingClient.includes('submitReply(') && gradingClient.includes('ثبت پاسخ و اعلام به دانشجو')
  && gradingClient.includes('OBJECTION_PENDING'));

console.log(`\n${n} assertions passed ✓`);
