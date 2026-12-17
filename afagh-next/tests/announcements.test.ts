/**
 * تست منطق خالص اعلان‌های زمان‌بندی‌شده (P1-06).
 */
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  isAnnouncementVisible,
  rowToAnnouncementDto,
  validateAnnouncementInput,
} from '../src/lib/announcements-core';

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

// ── validateAnnouncementInput ──
const valid = validateAnnouncementInput({
  title: 'بازهٔ حذف و اضافه',
  body: 'حذف و اضافه از شنبه آغاز می‌شود.',
  audience: 'student',
  startsAt: '2026-06-01T08:00:00.000Z',
  endsAt: '2026-06-10T20:00:00.000Z',
  isActive: true,
});
check('ورودی معتبر → ok', valid.ok, true);
check('مخاطب uppercase', valid.value?.audience, 'STUDENT');
check('isActive → 1', valid.value?.isActive, 1);
check('عنوان trim', valid.value?.title, 'بازهٔ حذف و اضافه');

const missing = validateAnnouncementInput({});
check('ورودی خالی → خطا', missing.ok, false);
check('۴ خطا برای خالی', missing.errors.length, 4);

const badAudience = validateAnnouncementInput({
  title: 't', body: 'b', audience: 'GUEST',
  startsAt: '2026-06-01T08:00:00.000Z', endsAt: '2026-06-10T20:00:00.000Z',
});
check('مخاطب نامعتبر → خطا', badAudience.ok, false);

const badRange = validateAnnouncementInput({
  title: 't', body: 'b', audience: 'ALL',
  startsAt: '2026-06-10T20:00:00.000Z', endsAt: '2026-06-01T08:00:00.000Z',
});
check('پایان قبل از شروع → خطا', badRange.ok, false);

const sameTime = validateAnnouncementInput({
  title: 't', body: 'b', audience: 'ALL',
  startsAt: '2026-06-01T08:00:00.000Z', endsAt: '2026-06-01T08:00:00.000Z',
});
check('شروع = پایان → خطا', sameTime.ok, false);

const tooLong = validateAnnouncementInput({
  title: 'x'.repeat(ANNOUNCEMENT_TITLE_MAX + 1),
  body: 'y'.repeat(ANNOUNCEMENT_BODY_MAX + 1),
  audience: 'ALL',
  startsAt: '2026-06-01T08:00:00.000Z', endsAt: '2026-06-10T20:00:00.000Z',
});
check('طول بیش از سقف → خطا', tooLong.ok, false);
check('۲ خطای طول', tooLong.errors.length, 2);

const inactive = validateAnnouncementInput({
  title: 't', body: 'b', audience: 'ALL',
  startsAt: '2026-06-01T08:00:00.000Z', endsAt: '2026-06-10T20:00:00.000Z',
  isActive: 'false',
});
check('isActive=false → 0', inactive.value?.isActive, 0);

const defaultAudience = validateAnnouncementInput({
  title: 't', body: 'b',
  startsAt: '2026-06-01T08:00:00.000Z', endsAt: '2026-06-10T20:00:00.000Z',
});
check('مخاطب پیش‌فرض ALL', defaultAudience.value?.audience, 'ALL');

// ── rowToAnnouncementDto ──
const dto = rowToAnnouncementDto({
  id: 5, universityId: 1, title: 'عنوان', body: 'متن', audience: 'PROFESSOR',
  startsAt: new Date('2026-06-01T08:00:00.000Z'), endsAt: new Date('2026-06-10T20:00:00.000Z'),
  isActive: 1, createdAt: new Date('2026-05-01T00:00:00.000Z'), updatedAt: null,
});
check('dto id', dto.id, 5);
check('dto audience', dto.audience, 'PROFESSOR');
check('dto isActive true', dto.isActive, true);
check('dto startsAt ISO', dto.startsAt, '2026-06-01T08:00:00.000Z');
check('dto updatedAt null', dto.updatedAt, null);

// ── isAnnouncementVisible ──
const base = {
  isActive: 1, audience: 'ALL',
  startsAt: '2026-06-01T08:00:00.000Z', endsAt: '2026-06-10T20:00:00.000Z',
};
const during = new Date('2026-06-05T12:00:00.000Z');
const before = new Date('2026-05-31T12:00:00.000Z');
const after = new Date('2026-06-11T12:00:00.000Z');

check('در بازه، ALL، دانشجو → visible', isAnnouncementVisible(base, 'STUDENT', during), true);
check('در بازه، ALL، استاد → visible', isAnnouncementVisible(base, 'PROFESSOR', during), true);
check('قبل از شروع → hidden', isAnnouncementVisible(base, 'STUDENT', before), false);
check('بعد از پایان → hidden', isAnnouncementVisible(base, 'STUDENT', after), false);
check('غیرفعال → hidden', isAnnouncementVisible({ ...base, isActive: 0 }, 'STUDENT', during), false);
check('STUDENT برای استاد → hidden', isAnnouncementVisible({ ...base, audience: 'STUDENT' }, 'PROFESSOR', during), false);
check('STUDENT برای دانشجو → visible', isAnnouncementVisible({ ...base, audience: 'STUDENT' }, 'STUDENT', during), true);
check('PROFESSOR برای دانشجو → hidden', isAnnouncementVisible({ ...base, audience: 'PROFESSOR' }, 'STUDENT', during), false);
check('مرز شروع (دقیقاً شروع) → visible', isAnnouncementVisible(base, 'STUDENT', new Date('2026-06-01T08:00:00.000Z')), true);
check('مرز پایان (دقیقاً پایان) → visible', isAnnouncementVisible(base, 'STUDENT', new Date('2026-06-10T20:00:00.000Z')), true);

if (failed > 0) {
  console.error(`\n${failed} تست شکست خورد.`);
  process.exit(1);
}
console.log('\nهمهٔ تست‌های announcements سبز شد.');
