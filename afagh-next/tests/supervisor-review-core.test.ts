/**
 * تست‌های منطق خالص «بازبینی دروس توسط استاد راهنما/مدیر گروه» (G8-ج).
 * بدون دیتابیس — فقط core + بررسی ایستای schema/migration.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SUPERVISOR_REVIEW_COMMENT_MAX,
  SUPERVISOR_REVIEW_PANEL_ROLES,
  SUPERVISOR_REVIEW_STATUSES,
  SUPERVISOR_REVIEWER_ROLES,
  canReviewerActOnEnrollment,
  canTransitionSupervisorReview,
  hasSupervisorReviewPanelAccess,
  normalizeSupervisorReviewStatus,
  statusLabel,
  validateSupervisorReviewComment,
  validateSupervisorReviewInput,
} from '../src/lib/supervisor-review-core.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string[]) => readFileSync(path.join(HERE, '..', ...p), 'utf8');

const schemaSrc = read(['src', 'db', 'schema.ts']);
const migrationSrc = read(['drizzle', '0180_supervisor_reviews.sql']);
const serverSrc = read(['src', 'lib', 'supervisor-review-server.ts']);
const panelSrc = read(['src', 'app', 'admin', 'supervisor-reviews', 'page.tsx']);
const actionsSrc = read(['src', 'app', 'admin', 'supervisor-reviews', 'actions.ts']);

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.error(`  ✗ ${m}`); }
};

console.log('\n۱) گذار وضعیت‌ها');
ok(canTransitionSupervisorReview('SUBMITTED', 'IN_REVIEW'), 'SUBMITTED -> IN_REVIEW مجاز');
ok(canTransitionSupervisorReview('SUBMITTED', 'APPROVED'), 'SUBMITTED -> APPROVED مجاز');
ok(canTransitionSupervisorReview('SUBMITTED', 'REJECTED'), 'SUBMITTED -> REJECTED مجاز');
ok(canTransitionSupervisorReview('SUBMITTED', 'CHANGED'), 'SUBMITTED -> CHANGED مجاز');
ok(canTransitionSupervisorReview('IN_REVIEW', 'APPROVED'), 'IN_REVIEW -> APPROVED مجاز');
ok(canTransitionSupervisorReview('IN_REVIEW', 'REJECTED'), 'IN_REVIEW -> REJECTED مجاز');
ok(canTransitionSupervisorReview('IN_REVIEW', 'CHANGED'), 'IN_REVIEW -> CHANGED مجاز');
ok(canTransitionSupervisorReview('CHANGED', 'IN_REVIEW'), 'CHANGED -> IN_REVIEW مجاز');
ok(canTransitionSupervisorReview('REJECTED', 'IN_REVIEW'), 'REJECTED -> IN_REVIEW مجاز');
ok(canTransitionSupervisorReview('APPROVED', 'IN_REVIEW'), 'APPROVED -> IN_REVIEW مجاز (بازگشایی)');
ok(canTransitionSupervisorReview('CHANGED', 'APPROVED'), 'CHANGED -> APPROVED مجاز');
ok(canTransitionSupervisorReview('REJECTED', 'SUBMITTED'), 'REJECTED -> SUBMITTED مجاز (ثبت مجدد)');

ok(!canTransitionSupervisorReview('SUBMITTED', 'SUBMITTED'), 'گذار همانی مجاز نیست');
ok(!canTransitionSupervisorReview('IN_REVIEW', 'SUBMITTED'), 'IN_REVIEW -> SUBMITTED مجاز نیست');
ok(!canTransitionSupervisorReview('APPROVED', 'REJECTED'), 'APPROVED -> REJECTED مستقیم مجاز نیست');
ok(!canTransitionSupervisorReview('APPROVED', 'CHANGED'), 'APPROVED -> CHANGED مستقیم مجاز نیست');
ok(!canTransitionSupervisorReview('REJECTED', 'APPROVED'), 'REJECTED -> APPROVED مستقیم مجاز نیست');
ok(!canTransitionSupervisorReview('APPROVED', 'SUBMITTED'), 'APPROVED -> SUBMITTED مجاز نیست');
ok(!canTransitionSupervisorReview('NOPE', 'APPROVED'), 'وضعیت مبدا نامعتبر رد می‌شود');
ok(!canTransitionSupervisorReview('SUBMITTED', 'NOPE'), 'وضعیت مقصد نامعتبر رد می‌شود');

console.log('\n۲) اعتبارسنجی توضیح');
const rejNoComment = validateSupervisorReviewComment('', 'REJECTED');
ok(!rejNoComment.ok && /توضیح/.test(rejNoComment.error), 'برای REJECTED توضیح الزامی است');
const rejNull = validateSupervisorReviewComment(null, 'REJECTED');
ok(!rejNull.ok, 'برای REJECTED توضیح null رد می‌شود');
const changedNo = validateSupervisorReviewComment('   ', 'CHANGED');
ok(!changedNo.ok && /نیازمند اصلاح/.test(changedNo.error), 'برای CHANGED توضیح الزامی است');
const changedOk = validateSupervisorReviewComment('لطفاً درس اضافی حذف شود', 'CHANGED');
ok(changedOk.ok && changedOk.value === 'لطفاً درس اضافی حذف شود', 'برای CHANGED توضیح معتبر پذیرفته می‌شود');
const approvedNoComment = validateSupervisorReviewComment('', 'APPROVED');
ok(approvedNoComment.ok && approvedNoComment.value === null, 'برای APPROVED توضیح اختیاری است');
const longComment = validateSupervisorReviewComment('ا'.repeat(SUPERVISOR_REVIEW_COMMENT_MAX + 1), 'APPROVED');
ok(!longComment.ok && /بیش از/.test(longComment.error), 'توضیح بلندتر از حد مجاز رد می‌شود');
const atLimit = validateSupervisorReviewComment('ب'.repeat(SUPERVISOR_REVIEW_COMMENT_MAX), 'APPROVED');
ok(atLimit.ok, 'توضیح هم‌اندازهٔ سقف مجاز است');

console.log('\n۳) اعتبارسنجی ورودی');
const badId = validateSupervisorReviewInput({ enrollmentId: 0, status: 'SUBMITTED', comment: null });
ok(!badId.ok, 'enrollmentId نامعتبر رد می‌شود');
const badStatus = validateSupervisorReviewInput({ enrollmentId: 10, status: 'X', comment: null });
ok(!badStatus.ok, 'وضعیت نامعتبر رد می‌شود');
const missingComment = validateSupervisorReviewInput({ enrollmentId: 10, status: 'REJECTED', comment: '' });
ok(!missingComment.ok, 'REJECTED بدون توضیح در ورودی کامل رد می‌شود');
const missingCommentChanged = validateSupervisorReviewInput({ enrollmentId: 10, status: 'CHANGED', comment: '  ' });
ok(!missingCommentChanged.ok, 'CHANGED بدون توضیح در ورودی کامل رد می‌شود');
const good = validateSupervisorReviewInput({ enrollmentId: 10, status: 'APPROVED', comment: '  ok  ' });
ok(good.ok && good.value.enrollmentId === 10 && good.value.comment === 'ok', 'ورودی معتبر نرمال‌سازی می‌شود');

console.log('\n۴) محدودیت دانشگاه بازبین');
ok(canReviewerActOnEnrollment({ reviewerUniversityId: 5, enrollmentUniversityId: 5 }), 'هم‌دانشگاهی مجاز است');
ok(!canReviewerActOnEnrollment({ reviewerUniversityId: 5, enrollmentUniversityId: 6 }), 'دانشگاه متفاوت مجاز نیست');
ok(!canReviewerActOnEnrollment({ reviewerUniversityId: null, enrollmentUniversityId: 6 }), 'دانشگاه بازبین نامشخص fail-closed');
ok(!canReviewerActOnEnrollment({ reviewerUniversityId: 5, enrollmentUniversityId: null }), 'دانشگاه ثبت‌نام نامشخص fail-closed');
ok(!canReviewerActOnEnrollment({ reviewerUniversityId: -1, enrollmentUniversityId: 1 }), 'شناسه نامعتبر fail-closed');

console.log('\n۵) نقش و نرمال‌سازی');
ok(normalizeSupervisorReviewStatus('submitted') === 'SUBMITTED', 'نرمال‌سازی وضعیت case-insensitive');
ok(normalizeSupervisorReviewStatus('bad') === null, 'وضعیت ناشناخته null');
ok(hasSupervisorReviewPanelAccess(['ADMIN']), 'ADMIN دسترسی پنل دارد');
ok(hasSupervisorReviewPanelAccess(['EDU_EXPERT']), 'EDU_EXPERT دسترسی پنل دارد');
ok(hasSupervisorReviewPanelAccess(['DEP_HEAD']), 'DEP_HEAD دسترسی پنل دارد');
ok(!hasSupervisorReviewPanelAccess(['STUDENT']), 'STUDENT دسترسی پنل ندارد');
ok(!hasSupervisorReviewPanelAccess(['PROFESSOR']), 'PROFESSOR به پنل ادمین دسترسی ندارد (محدود به ارائه‌های خودش)');
ok(!hasSupervisorReviewPanelAccess([]), 'نقش خالی دسترسی ندارد');
ok(
  JSON.stringify([...SUPERVISOR_REVIEW_PANEL_ROLES]) === JSON.stringify(['ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'DEP_HEAD']),
  'نقش‌های پنل دقیقاً ADMIN/EDU_EXPERT/VICE_EDU/DEP_HEAD هستند',
);
ok(
  SUPERVISOR_REVIEWER_ROLES.includes('PROFESSOR') && SUPERVISOR_REVIEWER_ROLES.length === 5,
  'بازبین‌ها ۵ نقش مجاز دارند (شامل PROFESSOR)',
);
ok(statusLabel('CHANGED') === 'نیازمند اصلاح', 'برچسب فارسی وضعیت درست است');
ok(SUPERVISOR_REVIEW_STATUSES.length === 5, '۵ وضعیت تعریف شده است');

console.log('\n۶) یکتایی و شواهد schema/migration');
ok(schemaSrc.includes("export const enrollment_supervisor_reviews"), 'جدول در schema تعریف شده');
ok(schemaSrc.includes("unique('uq_supervisor_review_enrollment').on(t.enrollmentId)"), 'یکتایی enrollmentId در schema هست');
ok(migrationSrc.includes('CREATE UNIQUE INDEX IF NOT EXISTS "uq_supervisor_review_enrollment"'), 'ایندکس یکتا در migration هست');
ok(migrationSrc.includes('ON "enrollment_supervisor_reviews" ("enrollmentId")'), 'یکتایی روی enrollmentId اعمال شده');
ok(migrationSrc.includes('REFERENCES "enrollments"("id") ON DELETE CASCADE'), 'FK به enrollments با cascade هست');
ok(migrationSrc.includes('ENABLE ROW LEVEL SECURITY'), 'RLS فعال است');
ok(migrationSrc.includes("r.\"code\" IN ('ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'DEP_HEAD', 'PROFESSOR')"), 'سیاست RLS نقش‌های بازبین را پوشش می‌دهد');
ok(migrationSrc.includes('s."userId" = nullif(current_setting(\'app.user_id\', true), \'\')::int'), 'سیاست RLS محدودیت دانشجو به ردیف خودش را دارد');

console.log('\n۷) لایهٔ DB و پنل (بررسی ایستای منبع — بدون دیتابیس)');
ok(serverSrc.includes('onConflictDoUpdate'), 'upsert در لایهٔ DB با onConflictDoUpdate انجام می‌شود');
ok(
  serverSrc.includes('target: enrollment_supervisor_reviews.enrollmentId'),
  'upsert روی enrollmentId هدف‌گیری می‌شود (یکتایی)',
);
ok(serverSrc.includes('export async function submitReview'), 'تابع submitReview وجود دارد');
ok(serverSrc.includes('export async function updateReviewStatus'), 'تابع updateReviewStatus وجود دارد');
ok(serverSrc.includes('export async function getReviewForEnrollment'), 'تابع getReviewForEnrollment وجود دارد');
ok(serverSrc.includes('export async function listReviews'), 'تابع listReviews وجود دارد');
ok(serverSrc.includes('canTransitionSupervisorReview'), 'گذار وضعیت در لایهٔ DB اعمال می‌شود');
ok(serverSrc.includes('validateSupervisorReviewComment'), 'اعتبارسنجی توضیح در لایهٔ DB اعمال می‌شود');
ok(serverSrc.includes('canReviewerActOnEnrollment'), 'محدودیت دانشگاه بازبین در لایهٔ DB اعمال می‌شود');
ok(panelSrc.includes('requireRole([...SUPERVISOR_REVIEW_PANEL_ROLES])'), 'پنل ادمین requireRole با نقش‌های مجاز دارد');
ok(actionsSrc.includes('ensurePanelAccess'), 'اکشن‌های پنل گارد دسترسی دارند');
ok(actionsSrc.includes("updateSupervisorReviewStatusAction") && actionsSrc.includes("submitSupervisorReviewAction"), 'هر دو اکشن پنل تعریف شده‌اند');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
