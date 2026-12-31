/**
 * تست جریان و ماشین حالت آزمون آنلاین — کاملاً خالص (بدون DB/Next):
 *     npx tsx tests/online-exam-flow.test.ts
 *
 * چیزی که قفل می‌شود:
 *   · گذارهای وضعیت تعریف آزمون (DRAFT/PENDING_APPROVAL/PUBLISHED/RUNNING/CLOSED/ARCHIVED)
 *     و fail-closed بودن وضعیت ناشناخته
 *   · قواعد قابل‌ویرایش بودن و پذیرش تلاش
 *   · مرز دانشگاه به‌عنوان helper خالص scope
 */
import assert from 'node:assert/strict';
import {
  EXAM_STATUS_TRANSITIONS, canTransitionExamStatus, isExamAcceptingAttempts,
  isExamEditableStatus, isExamStatus,
} from '../src/lib/online-exam-status.ts';
import { EXAM_STATUSES } from '../src/lib/online-exam-types.ts';
import { canTransition, isTerminalStatus } from '../src/lib/online-exam-core.ts';
import { universityMismatch } from '../src/lib/online-exam-scope.ts';

let n = 0;
const eq = (name: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, name);
  n++;
  console.log(`ok ${n} - ${name}`);
};

// ── شناخت وضعیت‌ها ──
eq('همهٔ وضعیت‌های رسمی شناخته می‌شوند', EXAM_STATUSES.every(s => isExamStatus(s)), true);
eq('وضعیت ناشناخته رد می‌شود', isExamStatus('APPROVED'), false);

// ── چرخهٔ اصلی ──
eq('DRAFT → PENDING_APPROVAL', canTransitionExamStatus('DRAFT', 'PENDING_APPROVAL'), true);
eq('DRAFT → PUBLISHED (انتشار مستقیم)', canTransitionExamStatus('DRAFT', 'PUBLISHED'), true);
eq('DRAFT ↛ RUNNING', canTransitionExamStatus('DRAFT', 'RUNNING'), false);
eq('DRAFT ↛ CLOSED', canTransitionExamStatus('DRAFT', 'CLOSED'), false);
eq('PENDING_APPROVAL → PUBLISHED (تأیید)', canTransitionExamStatus('PENDING_APPROVAL', 'PUBLISHED'), true);
eq('PENDING_APPROVAL → DRAFT (رد/لغو انتشار)', canTransitionExamStatus('PENDING_APPROVAL', 'DRAFT'), true);
eq('PENDING_APPROVAL ↛ RUNNING', canTransitionExamStatus('PENDING_APPROVAL', 'RUNNING'), false);
eq('PUBLISHED → RUNNING', canTransitionExamStatus('PUBLISHED', 'RUNNING'), true);
eq('PUBLISHED → CLOSED', canTransitionExamStatus('PUBLISHED', 'CLOSED'), true);
eq('PUBLISHED → DRAFT (UNPUBLISH)', canTransitionExamStatus('PUBLISHED', 'DRAFT'), true);
eq('PUBLISHED → ARCHIVED', canTransitionExamStatus('PUBLISHED', 'ARCHIVED'), true);
eq('PUBLISHED ↛ PENDING_APPROVAL', canTransitionExamStatus('PUBLISHED', 'PENDING_APPROVAL'), false);
eq('RUNNING → CLOSED', canTransitionExamStatus('RUNNING', 'CLOSED'), true);
eq('RUNNING ↛ DRAFT (باید ابتدا بسته شود)', canTransitionExamStatus('RUNNING', 'DRAFT'), false);
eq('RUNNING ↛ PUBLISHED', canTransitionExamStatus('RUNNING', 'PUBLISHED'), false);
eq('CLOSED → ARCHIVED', canTransitionExamStatus('CLOSED', 'ARCHIVED'), true);
eq('CLOSED ↛ PUBLISHED', canTransitionExamStatus('CLOSED', 'PUBLISHED'), false);
eq('CLOSED ↛ DRAFT', canTransitionExamStatus('CLOSED', 'DRAFT'), false);
for (const to of EXAM_STATUSES) {
  eq(`ARCHIVED پایانی است (→ ${to})`, canTransitionExamStatus('ARCHIVED', to), false);
}
eq('وضعیت ناشناختهٔ مبدأ fail-closed است', canTransitionExamStatus('UNKNOWN', 'PUBLISHED'), false);
eq('گذار به همان وضعیت مجاز نیست', canTransitionExamStatus('PUBLISHED', 'PUBLISHED'), false);

// ── جدول گذارها فقط وضعیت‌های رسمی دارد ──
eq(
  'کلیدهای جدول گذار = وضعیت‌های رسمی',
  Object.keys(EXAM_STATUS_TRANSITIONS).sort(),
  [...EXAM_STATUSES].sort(),
);

// ── قابل‌ویرایش بودن ──
eq('DRAFT قابل ویرایش است', isExamEditableStatus('DRAFT'), true);
eq('PENDING_APPROVAL قابل ویرایش نیست (منجمد تا تأیید یا لغو)', isExamEditableStatus('PENDING_APPROVAL'), false);
eq('PUBLISHED قابل ویرایش نیست', isExamEditableStatus('PUBLISHED'), false);
eq('RUNNING قابل ویرایش نیست', isExamEditableStatus('RUNNING'), false);
eq('CLOSED قابل ویرایش نیست', isExamEditableStatus('CLOSED'), false);
eq('ARCHIVED قابل ویرایش نیست', isExamEditableStatus('ARCHIVED'), false);
eq('وضعیت ناشناخته قابل ویرایش نیست', isExamEditableStatus('UNKNOWN'), false);

// ── پذیرش تلاش دانشجو ──
eq('PUBLISHED تلاش می‌پذیرد', isExamAcceptingAttempts('PUBLISHED'), true);
eq('RUNNING تلاش می‌پذیرد', isExamAcceptingAttempts('RUNNING'), true);
eq('DRAFT تلاش نمی‌پذیرد', isExamAcceptingAttempts('DRAFT'), false);
eq('PENDING_APPROVAL تلاش نمی‌پذیرد', isExamAcceptingAttempts('PENDING_APPROVAL'), false);
eq('CLOSED تلاش نمی‌پذیرد', isExamAcceptingAttempts('CLOSED'), false);
eq('ARCHIVED تلاش نمی‌پذیرد', isExamAcceptingAttempts('ARCHIVED'), false);

// ── هم‌ترازی ماشین حالت تلاش با مسیر ارسال واقعی ──
eq('IN_PROGRESS → SUBMITTED (ارسال با سؤال دستی)', canTransition('IN_PROGRESS', 'SUBMITTED'), true);
eq('IN_PROGRESS → GRADED (ارسال خودکار بدون دستی)', canTransition('IN_PROGRESS', 'GRADED'), true);
eq('IN_PROGRESS → VOIDED (ابطال مراقب)', canTransition('IN_PROGRESS', 'VOIDED'), true);
eq('GRADED → PUBLISHED (انتشار نتیجه)', canTransition('GRADED', 'PUBLISHED'), true);
eq('PUBLISHED → VOIDED ممنوع است', canTransition('PUBLISHED', 'VOIDED'), false);
eq('PUBLISHED پایانی است', isTerminalStatus('PUBLISHED'), true);

// ── مرز دانشگاه (scope خالص) ──
eq('همان دانشگاه ⇒ تعارض ندارد', universityMismatch(3, 3), false);
eq('دانشگاه متفاوت ⇒ تعارض', universityMismatch(3, 4), true);
eq('دانشگاه دانشجو NULL ⇒ تعارض اعلام نمی‌شود', universityMismatch(null, 4), false);
eq('دانشگاه آزمون NULL ⇒ تعارض اعلام نمی‌شود', universityMismatch(3, null), false);
eq('هر دو NULL ⇒ تعارض ندارد', universityMismatch(undefined, null), false);

console.log(`\n${n} assertions passed ✓`);
