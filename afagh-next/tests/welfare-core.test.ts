/**
 * تست منطق خالص خدمات رفاهی (بدون دیتابیس).
 */
import {
  WELFARE_KINDS,
  WELFARE_KIND_LABELS,
  WELFARE_STATUS_LABELS,
  WELFARE_TITLE_MAX,
  WELFARE_DETAILS_MAX,
  WELFARE_COMMENT_MAX,
  canTransitionWelfareStatus,
  validateWelfareDecision,
  validateWelfareInput,
} from '../src/lib/welfare-core';

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

// --- labels/maps sanity ---
check('kind labels cover all kinds', WELFARE_KINDS.every((k) => typeof WELFARE_KIND_LABELS[k] === 'string' && WELFARE_KIND_LABELS[k].length > 0), true);
check('status labels cover all statuses', ['SUBMITTED', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED', 'DONE'].every((s) => typeof (WELFARE_STATUS_LABELS as any)[s] === 'string'), true);

// --- validateWelfareInput ---
const ok1 = validateWelfareInput({ kind: 'LOAN', title: '  درخواست وام   شهریه  ', details: '  نیاز فوری   ' });
check('valid input ok', ok1.ok, true);
if (ok1.ok) {
  check('title normalized', ok1.value.title, 'درخواست وام شهریه');
  check('details normalized', ok1.value.details, 'نیاز فوری');
  check('kind preserved', ok1.value.kind, 'LOAN');
}

const ok2 = validateWelfareInput({ kind: 'FOOD_BASKET', title: 'سبد غذا', details: '' });
check('empty details -> null', ok2.ok && ok2.value.details, null);

const badKind = validateWelfareInput({ kind: 'BAD', title: 'x' });
check('invalid kind rejected', badKind.ok, false);

const emptyTitle = validateWelfareInput({ kind: 'GRANT', title: '   ' });
check('empty title rejected', emptyTitle.ok, false);

const longTitle = validateWelfareInput({ kind: 'GRANT', title: 'الف'.repeat(WELFARE_TITLE_MAX + 1) });
check('too long title rejected', longTitle.ok, false);

const longDetails = validateWelfareInput({ kind: 'OTHER', title: 'عنوان', details: 'د'.repeat(WELFARE_DETAILS_MAX + 1) });
check('too long details rejected', longDetails.ok, false);

const maxTitle = validateWelfareInput({ kind: 'DORMITORY', title: 'ع'.repeat(WELFARE_TITLE_MAX) });
check('max title accepted', maxTitle.ok, true);

// --- transitions ---
check('SUBMITTED -> UNDER_REVIEW allowed', canTransitionWelfareStatus('SUBMITTED', 'UNDER_REVIEW'), true);
check('SUBMITTED -> ACCEPTED allowed', canTransitionWelfareStatus('SUBMITTED', 'ACCEPTED'), true);
check('SUBMITTED -> REJECTED allowed', canTransitionWelfareStatus('SUBMITTED', 'REJECTED'), true);
check('SUBMITTED -> DONE not allowed', canTransitionWelfareStatus('SUBMITTED', 'DONE'), false);
check('UNDER_REVIEW -> ACCEPTED allowed', canTransitionWelfareStatus('UNDER_REVIEW', 'ACCEPTED'), true);
check('UNDER_REVIEW -> REJECTED allowed', canTransitionWelfareStatus('UNDER_REVIEW', 'REJECTED'), true);
check('UNDER_REVIEW -> DONE not allowed', canTransitionWelfareStatus('UNDER_REVIEW', 'DONE'), false);
check('ACCEPTED -> DONE allowed', canTransitionWelfareStatus('ACCEPTED', 'DONE'), true);
check('REJECTED -> DONE allowed', canTransitionWelfareStatus('REJECTED', 'DONE'), true);
check('DONE -> anything not allowed', canTransitionWelfareStatus('DONE', 'UNDER_REVIEW'), false);
check('REJECTED -> ACCEPTED not allowed', canTransitionWelfareStatus('REJECTED', 'ACCEPTED'), false);

// --- validateWelfareDecision ---
const d1 = validateWelfareDecision({ from: 'SUBMITTED', to: 'UNDER_REVIEW', decisionComment: '' });
check('SUBMITTED->UNDER_REVIEW without comment ok', d1.ok, true);
if (d1.ok) {
  check('UNDER_REVIEW not closed', d1.value.closedAt, null);
  check('comment normalized to null', d1.value.decisionComment, null);
}

const acceptNoComment = validateWelfareDecision({ from: 'SUBMITTED', to: 'ACCEPTED', decisionComment: '   ' });
check('ACCEPTED without comment rejected', acceptNoComment.ok, false);

const rejectNoComment = validateWelfareDecision({ from: 'UNDER_REVIEW', to: 'REJECTED', decisionComment: '' });
check('REJECTED without comment rejected', rejectNoComment.ok, false);

const acceptWithComment = validateWelfareDecision({ from: 'SUBMITTED', to: 'ACCEPTED', decisionComment: '  مدارک کامل است  ' });
check('ACCEPTED with comment ok', acceptWithComment.ok, true);
if (acceptWithComment.ok) {
  check('decision comment normalized', acceptWithComment.value.decisionComment, 'مدارک کامل است');
  check('accepted not closed yet', acceptWithComment.value.closedAt, null);
}

const rejectWithComment = validateWelfareDecision({ from: 'UNDER_REVIEW', to: 'REJECTED', decisionComment: 'عدم احراز شرایط' });
check('REJECTED with comment ok', rejectWithComment.ok, true);

const doneFromAccepted = validateWelfareDecision({ from: 'ACCEPTED', to: 'DONE', decisionComment: '' });
check('ACCEPTED->DONE ok (no comment required)', doneFromAccepted.ok, true);
if (doneFromAccepted.ok) {
  check('DONE sets closedAt flag', doneFromAccepted.value.closedAt, 'now');
}

const badTransition = validateWelfareDecision({ from: 'SUBMITTED', to: 'DONE', decisionComment: 'x' });
check('invalid transition rejected', badTransition.ok, false);

const sameStatus = validateWelfareDecision({ from: 'SUBMITTED', to: 'SUBMITTED', decisionComment: 'x' });
check('same status rejected', sameStatus.ok, false);

const badStatus = validateWelfareDecision({ from: 'NOPE', to: 'DONE', decisionComment: 'x' });
check('unknown status rejected', badStatus.ok, false);

const longComment = validateWelfareDecision({ from: 'SUBMITTED', to: 'REJECTED', decisionComment: 'ن'.repeat(WELFARE_COMMENT_MAX + 1) });
check('too long comment rejected', longComment.ok, false);

const maxComment = validateWelfareDecision({ from: 'SUBMITTED', to: 'REJECTED', decisionComment: 'ن'.repeat(WELFARE_COMMENT_MAX) });
check('max length comment accepted', maxComment.ok, true);

if (failed > 0) {
  console.error(`\n${failed} تست شکست خورد.`);
  process.exit(1);
}
console.log('\nهمه تست‌های welfare-core سبز شد.');
