import {
  buildJoinToken,
  buildVirtualClassAuditDetails,
  canRoleJoinVirtualClass,
  canViewVirtualClassroom,
  canViewVirtualRecording,
  computeJoinExpiry,
  maskMeetingId,
  normalizeVirtualEventType,
  verifyJoinToken,
} from '../src/lib/virtual-class-core';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}
function eq(name: string, a: unknown, b: unknown) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n    expected=${JSON.stringify(b)}\n    actual=${JSON.stringify(a)}`); }
}

console.log('virtual-class-core');

const secret = 'test-secret';
const now = 1_700_000_000_000;
const payload = { classroomId: 10, userId: 99, role: 'STUDENT' as const, universityId: 2, exp: now + 60_000 };
const token = buildJoinToken(payload, secret);

const v1 = verifyJoinToken(token, secret, now, { classroomId: 10, userId: 99, role: 'STUDENT', universityId: 2 });
ok('توکن معتبر قبول می‌شود', v1.ok === true);
if (v1.ok) eq('payload حفظ می‌شود', v1.payload, payload);

const expired = verifyJoinToken(token, secret, now + 120_000, { classroomId: 10, userId: 99, role: 'STUDENT', universityId: 2 });
eq('توکن منقضی رد می‌شود', expired, { ok: false, reason: 'EXPIRED' });

const badSig = verifyJoinToken(token + 'x', secret, now, { classroomId: 10, userId: 99, role: 'STUDENT', universityId: 2 });
eq('امضای بد رد می‌شود', badSig, { ok: false, reason: 'BAD_SIGNATURE' });

const wrongUser = verifyJoinToken(token, secret, now, { classroomId: 10, userId: 1, role: 'STUDENT', universityId: 2 });
eq('عدم تطابق کاربر رد می‌شود', wrongUser, { ok: false, reason: 'SCOPE_MISMATCH' });

const wrongUni = verifyJoinToken(token, secret, now, { classroomId: 10, userId: 99, role: 'STUDENT', universityId: 9 });
eq('عدم تطابق دانشگاه رد می‌شود', wrongUni, { ok: false, reason: 'SCOPE_MISMATCH' });

const malformed = verifyJoinToken('abc', secret, now, { classroomId: 10, userId: 99, role: 'STUDENT' });
eq('توکن ناقص رد می‌شود', malformed, { ok: false, reason: 'MALFORMED' });

eq('انقضا پیش‌فرض/سقف', computeJoinExpiry(now, 999), now + 180 * 60_000);
eq('انقضا حداقل', computeJoinExpiry(now, 0), now + 60_000);

ok('فقط استاد/دانشجو می‌توانند join کنند', canRoleJoinVirtualClass('STUDENT') && canRoleJoinVirtualClass('PROFESSOR'));
ok('ادمین مستقیم join role نیست', !canRoleJoinVirtualClass('ADMIN'));

const base = { userUniversityId: 2, classroomUniversityId: 2 };
ok('دانشجو ثبت‌نامی ضبط را می‌بیند', canViewVirtualRecording({ ...base, role: 'STUDENT', isEnrolledStudent: true }));
ok('دانشجوی غیردرسی ضبط را نمی‌بیند', !canViewVirtualRecording({ ...base, role: 'STUDENT', isEnrolledStudent: false }));
ok('استاد مالک ضبط را می‌بیند', canViewVirtualRecording({ ...base, role: 'PROFESSOR', isClassProfessor: true }));
ok('استاد غیرمالک ضبط را نمی‌بیند', !canViewVirtualRecording({ ...base, role: 'PROFESSOR', isClassProfessor: false }));
ok('ادمین همان دانشگاه ضبط را می‌بیند', canViewVirtualRecording({ ...base, role: 'ADMIN' }));
ok('عدم تطابق دانشگاه ضبط را مسدود می‌کند', !canViewVirtualRecording({ ...base, role: 'ADMIN', userUniversityId: 1 }));
ok('دانشگاه نامعلوم مسدود است', !canViewVirtualRecording({ role: 'ADMIN', userUniversityId: null, classroomUniversityId: 2 }));
ok('alias classroom visibility', canViewVirtualClassroom({ ...base, role: 'ADMIN' }));

eq('نوع رویداد معتبر', normalizeVirtualEventType('JOIN'), 'JOIN');
eq('نوع رویداد نامعتبر', normalizeVirtualEventType('DROP'), null);

const audit = buildVirtualClassAuditDetails({ event: 'JOIN', classroomId: 5, offeringId: 7, universityId: 2, byRole: 'STUDENT', success: true });
eq('audit بدون PII', audit, { event: 'JOIN', classroomId: 5, offeringId: 7, universityId: 2, byRole: 'STUDENT', success: true });
ok('audit شناسه شخصی ندارد', !('userId' in audit) && !('nationalCode' in audit));

eq('mask meeting id', maskMeetingId('meeting-123456'), 'mee***56');
eq('mask short', maskMeetingId('abc'), '***');
eq('mask null', maskMeetingId(null), null);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
