/**
 * تست هستهٔ خالص «پنجرهٔ تقویم آموزشی» (G8-ب)
 *
 * بدون دیتابیس و بدون سرور — فقط src/lib/term-windows-core.ts.
 * پوشش: قاعدهٔ NO_WINDOW (رفتار پیشین)، داخل/خارج بازه، مرز دقیق شروع/پایان،
 * مخاطب (audience)، ردیف غیرفعال، تداخل هم‌kind و اعتبارسنجی بازه.
 */
import {
  TERM_WINDOW_KINDS,
  TERM_WINDOW_AUDIENCES,
  audienceMatches,
  evaluateTermWindowGate,
  findTermWindowOverlaps,
  isValidTermWindowAudience,
  isValidTermWindowKind,
  validateTermWindowCandidate,
  validateWindowRange,
  type TermWindowRow,
} from '../src/lib/term-windows-core';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, msg: string) => {
  if (cond) {
    pass++;
    console.log('  ✓ ' + msg);
  } else {
    fail++;
    console.log('  ✗ ' + msg);
  }
};

const d = (iso: string) => new Date(iso);
const mk = (over: Partial<TermWindowRow>): TermWindowRow => ({
  kind: 'ENROLL',
  audience: 'STUDENT',
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2026-12-10T23:59:59.000Z',
  isActive: 1,
  allowAdminOverride: 0,
  ...over,
});

// ───────────────────────────────────────────────────────────────────────
console.log('\n— ثابت‌ها و اعتبارسنجی پایه —');
ok(TERM_WINDOW_KINDS.length === 6, 'شش نوع پنجره تعریف شده است');
ok(TERM_WINDOW_KINDS.includes('ENROLL') && TERM_WINDOW_KINDS.includes('THESIS_REVIEW'), 'نوع‌های ENROLL و THESIS_REVIEW موجودند');
ok(TERM_WINDOW_AUDIENCES.join(',') === 'STUDENT,STAFF,ALL', 'مخاطب‌ها STUDENT/STAFF/ALL هستند');
ok(isValidTermWindowKind('DROP_ADD'), 'DROP_ADD نوع معتبر است');
ok(!isValidTermWindowKind('DROP'), 'DROP نوع نامعتبر رد می‌شود');
ok(isValidTermWindowAudience('ALL'), 'ALL مخاطب معتبر است');
ok(!isValidTermWindowAudience('GUEST'), 'GUEST مخاطب نامعتبر رد می‌شود');

// ───────────────────────────────────────────────────────────────────────
console.log('\n— اعتبارسنجی بازه —');
ok(validateWindowRange('2026-12-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z').ok, 'بازهٔ رو به جلو معتبر است');
ok(!validateWindowRange('2026-12-10T00:00:00.000Z', '2026-12-01T00:00:00.000Z').ok, 'بازهٔ وارونه رد می‌شود');
ok(!validateWindowRange('2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z').ok, 'شروع برابر پایان رد می‌شود');
ok(!validateWindowRange('تاریخ خراب', '2026-12-01T00:00:00.000Z').ok, 'تاریخ نامعتبر رد می‌شود');

// ───────────────────────────────────────────────────────────────────────
console.log('\n— قاعدهٔ گیت: NO_WINDOW (رفتار پیشین) —');
{
  const r = evaluateTermWindowGate({ windows: [], kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-05T12:00:00.000Z') });
  ok(r.open === true && r.reason === 'NO_WINDOW', 'بدون ردیف → open:true و NO_WINDOW');
  ok(r.message.length > 0, 'پیام NO_WINDOW خالی نیست');
}
{
  // فقط ردیفِ غیرفعال یا kind دیگر → باز
  const r = evaluateTermWindowGate({
    windows: [mk({ kind: 'EXAMS', isActive: 1 }), mk({ kind: 'ENROLL', isActive: 0 })],
    kind: 'ENROLL',
    audience: 'STUDENT',
    now: d('2027-01-05T12:00:00.000Z'),
  });
  ok(r.open === true && r.reason === 'NO_WINDOW', 'ردیف غیرفعال یا kind دیگر مثل نبودِ ردیف است');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— داخل/خارج بازه —');
{
  const windows = [mk({})];
  const inside = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-05T12:00:00.000Z') });
  ok(inside.open === true && inside.reason === 'OPEN', 'now داخل بازه → باز');
  ok(inside.rangeStart != null && inside.rangeEnd != null, 'بازهٔ مرتبط برگردانده می‌شود');

  const before = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-11-30T23:59:00.000Z') });
  ok(before.open === false && before.reason === 'CLOSED', 'now قبل از شروع → بسته');
  ok(/[۱۲۳۴۵۶۷۸۹۰]|2026/.test(before.message), 'پیام بسته‌بودن شامل بازهٔ مجاز است');

  const after = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-11T00:00:00.000Z') });
  ok(after.open === false && after.reason === 'CLOSED', 'now بعد از پایان → بسته');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— مرز دقیق —');
{
  const windows = [mk({ startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-10T23:59:59.000Z' })];
  const atStart = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-01T00:00:00.000Z') });
  ok(atStart.open === true, 'لحظهٔ دقیق شروع، باز است');
  const atEnd = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-10T23:59:59.000Z') });
  ok(atEnd.open === true, 'لحظهٔ دقیق پایان، باز است');
  const oneSecBefore = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-01T23:59:59.000Z') });
  ok(oneSecBefore.open === true, 'یک ثانیه بعد از شروع، باز است');
  const justAfterEnd = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-11T00:00:00.000Z') });
  ok(justAfterEnd.open === false, 'یک ثانیه بعد از پایان، بسته است');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— مخاطب (audience) —');
ok(audienceMatches('ALL', 'STUDENT'), 'پنجرهٔ ALL همه را پوشش می‌دهد');
ok(audienceMatches('STUDENT', 'STUDENT'), 'پنجرهٔ STUDENT برای دانشجو');
ok(!audienceMatches('STAFF', 'STUDENT'), 'پنجرهٔ STAFF برای دانشجو نیست');
{
  // پنجرهٔ STAFF نباید مسیر دانشجو را ببندد (NO_WINDOW می‌شود).
  const r = evaluateTermWindowGate({
    windows: [mk({ audience: 'STAFF' })],
    kind: 'ENROLL',
    audience: 'STUDENT',
    now: d('2027-06-01T12:00:00.000Z'),
  });
  ok(r.open === true && r.reason === 'NO_WINDOW', 'پنجرهٔ مخاطبِ دیگر، گیت دانشجو را نمی‌بندد');
}
{
  const r = evaluateTermWindowGate({
    windows: [mk({ audience: 'ALL' })],
    kind: 'ENROLL',
    audience: 'STUDENT',
    now: d('2026-12-05T12:00:00.000Z'),
  });
  ok(r.open === true && r.reason === 'OPEN', 'پنجرهٔ ALL برای دانشجو اعمال می‌شود');
}
{
  const r = evaluateTermWindowGate({
    windows: [mk({ audience: 'STUDENT' })],
    kind: 'ENROLL',
    audience: 'STAFF',
    now: d('2026-12-05T12:00:00.000Z'),
  });
  ok(r.open === true && r.reason === 'NO_WINDOW', 'پنجرهٔ STUDENT روی درخواست STAFF اثری ندارد');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— allowAdminOverride —');
{
  const w = mk({ allowAdminOverride: 1 });
  const r = evaluateTermWindowGate({ windows: [w], kind: 'ENROLL', audience: 'STUDENT', now: d('2027-01-01T00:00:00.000Z') });
  ok(r.open === false && r.allowAdminOverride === true, 'بسته با override → allowAdminOverride:true برای تصمیم لایهٔ برنامه');
}
{
  const r = evaluateTermWindowGate({ windows: [mk({ allowAdminOverride: 0 })], kind: 'ENROLL', audience: 'STUDENT', now: d('2027-01-01T00:00:00.000Z') });
  ok(r.allowAdminOverride === false, 'بدون override → false');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— تداخل هم‌kind —');
{
  const existing = [mk({ id: 1, startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-10T00:00:00.000Z' })];
  const cand = mk({ kind: 'ENROLL', audience: 'STUDENT', startsAt: '2026-12-05T00:00:00.000Z', endsAt: '2026-12-15T00:00:00.000Z' });
  const c = findTermWindowOverlaps(existing, cand);
  ok(c.length === 1, 'هم‌پوشانی کاملِ هم‌kind تداخل است');

  const disjoint = findTermWindowOverlaps(existing, mk({ startsAt: '2026-12-10T00:00:00.000Z', endsAt: '2026-12-20T00:00:00.000Z' }));
  ok(disjoint.length === 0, 'تماس مرزی (پایان=شروع) تداخل نیست');

  const otherKind = findTermWindowOverlaps(existing, mk({ kind: 'DROP_ADD', startsAt: '2026-12-05T00:00:00.000Z', endsAt: '2026-12-15T00:00:00.000Z' }));
  ok(otherKind.length === 0, 'kind متفاوت تداخل ندارد');

  const inactive = findTermWindowOverlaps([mk({ id: 2, isActive: 0 })], cand);
  ok(inactive.length === 0, 'ردیف غیرفعال تداخل ایجاد نمی‌کند');

  const otherAudience = findTermWindowOverlaps([mk({ audience: 'STAFF' })], mk({ audience: 'STUDENT', startsAt: '2026-12-05T00:00:00.000Z', endsAt: '2026-12-15T00:00:00.000Z' }));
  ok(otherAudience.length === 0, 'مخاطبِ غیربرخوردی تداخل ندارد');

  const ignored = findTermWindowOverlaps(existing, cand, { ignoreId: 1 });
  ok(ignored.length === 0, 'ignoreId هنگام ویرایش ردیف خودش را مستثنا می‌کند');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— validateTermWindowCandidate (بازه + تداخل) —');
{
  const existing = [mk({ id: 7, startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-10T00:00:00.000Z' })];
  const base = { existing, candidate: mk({}) };
  ok(validateTermWindowCandidate({ ...base, candidate: mk({ startsAt: '2026-12-05T00:00:00.000Z', endsAt: '2026-12-15T00:00:00.000Z' }) }).ok === false, 'کاندیدای تداخل‌دار رد می‌شود');
  ok(validateTermWindowCandidate({ ...base, candidate: mk({ startsAt: '2026-12-11T00:00:00.000Z', endsAt: '2026-12-20T00:00:00.000Z' }) }).ok === true, 'کاندیدای بدون تداخل می‌پذیرد');
  ok(validateTermWindowCandidate({ ...base, candidate: mk({ kind: 'XX' }) }).ok === false, 'kind نامعتبر رد می‌شود');
  ok(validateTermWindowCandidate({ ...base, candidate: mk({ audience: 'YY' }) }).ok === false, 'audience نامعتبر رد می‌شود');
  ok(validateTermWindowCandidate({ ...base, candidate: mk({ startsAt: '2026-12-20T00:00:00.000Z', endsAt: '2026-12-01T00:00:00.000Z' }) }).ok === false, 'بازهٔ وارونه رد می‌شود');
}

// ───────────────────────────────────────────────────────────────────────
console.log('\n— چند پنجرهٔ هم‌kind (جریان واقعی) —');
{
  const windows = [
    mk({ id: 1, startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-05T00:00:00.000Z' }),
    mk({ id: 2, startsAt: '2026-12-15T00:00:00.000Z', endsAt: '2026-12-20T00:00:00.000Z' }),
  ];
  const gap = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-10T00:00:00.000Z') });
  ok(gap.open === false && gap.reason === 'CLOSED', 'در شکاف دو پنجره → بسته');
  const inSecond = evaluateTermWindowGate({ windows, kind: 'ENROLL', audience: 'STUDENT', now: d('2026-12-16T00:00:00.000Z') });
  ok(inSecond.open === true && inSecond.matchedWindowId === 2, 'داخل پنجرهٔ دوم → باز و شناسهٔ درست');
}

// ───────────────────────────────────────────────────────────────────────
console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
console.log('✔ تست‌های هستهٔ پنجرهٔ تقویم آموزشی سبز شد.');
