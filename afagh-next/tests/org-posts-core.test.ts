/**
 * تست‌های هستهٔ خالص «پست سازمانی» (G8-الف) — بدون DB.
 * شامل: بازهٔ معتبر/نامعتبر، تخصیص منقضی، تداخل دو تخصیص فعال.
 */
import {
  assignmentsToDeactivateOnNew,
  getActivePostIdsForUser,
  hasOverlappingActiveAssignment,
  isAssignmentActiveAt,
  validateAssignmentInput,
  validateOrgPostInput,
} from '../src/lib/org-posts-core.ts';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, msg: string) => {
  if (cond) {
    pass++;
    console.log(`  ✓ ${msg}`);
  } else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
};

const T = (iso: string) => new Date(iso);

console.log('\n۱) اعتبارسنجی پست سازمانی');
{
  const good = validateOrgPostInput({ code: 'edu_head', title: 'مسئول آموزش', description: 'توضیح', isActive: true });
  ok(good.ok && good.value?.code === 'EDU_HEAD', 'کد با حروف کوچک نرمال و معتبر می‌شود');
  ok(good.ok && good.value?.isActive === 1, 'isActive درست نگاشت می‌شود');

  const badCode = validateOrgPostInput({ code: 'کد فارسی', title: 'عنوان' });
  ok(!badCode.ok && badCode.errors.some((e) => e.includes('حروف لاتین')), 'کد غیرلاتین رد می‌شود');

  const empty = validateOrgPostInput({ code: '', title: '' });
  ok(!empty.ok && empty.errors.some((e) => e.includes('کد پست')), 'کد خالی رد می‌شود');
  ok(!empty.ok && empty.errors.some((e) => e.includes('عنوان پست')), 'عنوان خالی رد می‌شود');

  const longTitle = validateOrgPostInput({ code: 'A1', title: 'ع'.repeat(151) });
  ok(!longTitle.ok && longTitle.errors.some((e) => e.includes('عنوان')), 'عنوان خیلی بلند رد می‌شود');
}

console.log('\n۲) بازهٔ تخصیص معتبر/نامعتبر');
{
  const good = validateAssignmentInput({
    userId: 10,
    postId: 5,
    startsAt: '2026-01-01T00:00:00Z',
    endsAt: '2026-02-01T00:00:00Z',
    isActive: 1,
  });
  ok(good.ok && good.value?.userId === 10 && good.value?.postId === 5, 'تخصیص معتبر پذیرفته می‌شود');

  const openEnded = validateAssignmentInput({
    userId: 10,
    postId: 5,
    startsAt: '2026-01-01T00:00:00Z',
    endsAt: null,
    isActive: 1,
  });
  ok(openEnded.ok && openEnded.value?.endsAt === null, 'تخصیص بدون پایان معتبر است');

  const badWindow = validateAssignmentInput({
    userId: 10,
    postId: 5,
    startsAt: '2026-02-01T00:00:00Z',
    endsAt: '2026-01-01T00:00:00Z',
  });
  ok(!badWindow.ok && badWindow.errors.some((e) => e.includes('بعد از زمان شروع')), 'پایان قبل/برابر شروع رد می‌شود');

  const missingStart = validateAssignmentInput({ userId: 10, postId: 5, startsAt: '', endsAt: null });
  ok(!missingStart.ok && missingStart.errors.some((e) => e.includes('شروع')), 'نبود زمان شروع رد می‌شود');

  const badIds = validateAssignmentInput({ userId: 0, postId: -1, startsAt: '2026-01-01T00:00:00Z' });
  ok(!badIds.ok && badIds.errors.length >= 2, 'شناسه‌های نامعتبر رد می‌شوند');
}

console.log('\n۳) فعال بودن تخصیص در لحظهٔ now (بازه/منقضی)');
{
  const a = { userId: 1, postId: 2, universityId: 9, startsAt: T('2026-03-01T00:00:00Z'), endsAt: T('2026-04-01T00:00:00Z'), isActive: 1 };
  ok(isAssignmentActiveAt(a, T('2026-03-01T00:00:00Z')), 'در ابتدای بازه فعال است (شروع شامل)');
  ok(isAssignmentActiveAt(a, T('2026-03-15T12:00:00Z')), 'داخل بازه فعال است');
  ok(!isAssignmentActiveAt(a, T('2026-04-01T00:00:00Z')), 'در لحظهٔ پایان فعال نیست (پایان غیرشامل)');
  ok(!isAssignmentActiveAt(a, T('2026-04-02T00:00:00Z')), 'تخصیص منقضی فعال نیست');
  ok(!isAssignmentActiveAt(a, T('2026-02-28T23:59:59Z')), 'قبل از شروع فعال نیست');

  const inactive = { ...a, isActive: 0 };
  ok(!isAssignmentActiveAt(inactive, T('2026-03-15T12:00:00Z')), 'تخصیص غیرفعال حتی داخل بازه فعال نیست');

  const openEnded = { ...a, endsAt: null };
  ok(isAssignmentActiveAt(openEnded, T('2027-01-01T00:00:00Z')), 'تخصیص بدون پایان بعد از شروع فعال است');
}

console.log('\n۴) پست فعال کاربر در لحظهٔ now');
{
  const rows = [
    { id: 1, userId: 10, postId: 100, universityId: 1, startsAt: T('2026-01-01T00:00:00Z'), endsAt: T('2026-02-01T00:00:00Z'), isActive: 1 },
    { id: 2, userId: 10, postId: 200, universityId: 1, startsAt: T('2026-02-01T00:00:00Z'), endsAt: null, isActive: 1 },
    { id: 3, userId: 10, postId: 300, universityId: 1, startsAt: T('2026-01-01T00:00:00Z'), endsAt: null, isActive: 0 }, // غیرفعال
    { id: 4, userId: 11, postId: 400, universityId: 1, startsAt: T('2026-01-01T00:00:00Z'), endsAt: null, isActive: 1 }, // کاربر دیگر
    { id: 5, userId: 10, postId: 500, universityId: 2, startsAt: T('2026-01-01T00:00:00Z'), endsAt: null, isActive: 1 }, // دانشگاه دیگر
  ];
  const ids = getActivePostIdsForUser(rows, 10, T('2026-03-01T00:00:00Z'), 1);
  ok(ids.length === 1 && ids[0] === 200, 'فقط پست فعالِ همان کاربر/دانشگاه در now برمی‌گردد (منقضی/غیرفعال/دیگری حذف می‌شوند)');

  const idsOld = getActivePostIdsForUser(rows, 10, T('2026-01-15T00:00:00Z'), 1);
  ok(idsOld.length === 1 && idsOld[0] === 100, 'در بازهٔ قدیمی، پست قدیمی فعال است');
}

console.log('\n۵) تداخل دو تخصیص فعال و قاعدهٔ جایگزینی');
{
  const existing = [
    { id: 1, userId: 10, postId: 100, universityId: 1, startsAt: T('2026-01-01T00:00:00Z'), endsAt: null, isActive: 1 },
    { id: 2, userId: 10, postId: 101, universityId: 1, startsAt: T('2025-01-01T00:00:00Z'), endsAt: T('2025-06-01T00:00:00Z'), isActive: 1 }, // قدیمی اما isActive=1
    { id: 3, userId: 10, postId: 102, universityId: 1, startsAt: T('2026-01-01T00:00:00Z'), endsAt: null, isActive: 0 }, // غیرفعال
    { id: 4, userId: 99, postId: 100, universityId: 1, startsAt: T('2026-01-01T00:00:00Z'), endsAt: null, isActive: 1 }, // کاربر دیگر
  ];

  const overlap = hasOverlappingActiveAssignment(existing, {
    userId: 10,
    universityId: 1,
    startsAt: T('2026-05-01T00:00:00Z'),
    endsAt: null,
  });
  ok(overlap === true, 'تداخل با تخصیص فعال هم‌پوشان تشخیص داده می‌شود');

  const noOverlap = hasOverlappingActiveAssignment(existing, {
    userId: 10,
    universityId: 1,
    startsAt: T('2025-06-01T00:00:00Z'),
    endsAt: T('2025-12-01T00:00:00Z'),
  });
  ok(noOverlap === false, 'بازهٔ بدون هم‌پوشانی با تخصیص فعال تداخل محسوب نمی‌شود');

  const otherUser = hasOverlappingActiveAssignment(existing, {
    userId: 77,
    universityId: 1,
    startsAt: T('2026-05-01T00:00:00Z'),
    endsAt: null,
  });
  ok(otherUser === false, 'تداخل برای کاربر دیگر گزارش نمی‌شود');

  const toDeactivate = assignmentsToDeactivateOnNew(existing, {
    userId: 10,
    universityId: 1,
    startsAt: T('2026-05-01T00:00:00Z'),
    endsAt: null,
  });
  ok(toDeactivate.includes(1) && toDeactivate.includes(2), 'قاعدهٔ جایگزینی: همهٔ تخصیص‌های فعال قبلی همان کاربر/دانشگاه غیرفعال می‌شوند');
  ok(!toDeactivate.includes(3), 'تخصیص غیرفعال قبلی دوباره در لیست غیرفعال‌سازی نیست');
  ok(!toDeactivate.includes(4), 'تخصیص کاربر دیگر دست نمی‌خورد');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
