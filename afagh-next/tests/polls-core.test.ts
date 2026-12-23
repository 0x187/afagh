/**
 * ════════════════════════════════════════════════════════════════════════
 *  نگهبانِ «نظرسنجی عمومی/انتخابات» (P3-02)
 *
 *  دو بخش:
 *   ۱) موتور قواعد `polls-core` — پنجرهٔ زمانی، مخاطب، گذار وضعیت،
 *      ویرایش‌پذیری، نمایش نتایج، ارزیابی رأی و اعتبارسنجی ورودیِ مدیر؛
 *      همهٔ پیام‌ها باید فارسی باشند (نمایش متنِ خامِ انگلیسی در UI ممنوع).
 *   ۲) سیم‌کشی — schema/journal/RLS، گاردهای اکشن‌ها، ناوبری‌ها و نبودِ
 *      audit برای رأی (ناشناسی).
 * ════════════════════════════════════════════════════════════════════════
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canDeletePoll,
  canEditOptions,
  canEditWindow,
  canTransition,
  canViewResults,
  evaluateVote,
  isAudienceEligible,
  isWithinWindow,
  pollPhase,
  summarizeVotes,
  validatePollInput,
  type PollLike,
} from '../src/lib/polls-core.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string[]) => readFileSync(path.join(HERE, '..', ...p), 'utf8');

const schemaSrc = read(['src', 'db', 'schema.ts']);
const migrationSrc = read(['drizzle', '0176_public_polls.sql']);
const journalSrc = read(['drizzle', 'meta', '_journal.json']);
const adminActionsSrc = read(['src', 'app', 'admin', 'polls', 'actions.ts']);
const voteActionSrc = read(['src', 'app', 'student', 'polls', 'actions.ts']);
const studentPageSrc = read(['src', 'app', 'student', 'polls', 'page.tsx']);
const professorPageSrc = read(['src', 'app', 'professor', 'polls', 'page.tsx']);
const adminPageSrc = read(['src', 'app', 'admin', 'polls', 'page.tsx']);
const adminNavSrc = read(['src', 'lib', 'admin-modules.tsx']);
const portalNavSrc = read(['src', 'lib', 'portal-nav.ts']);
const studentNavSrc = read(['src', 'app', 'student', 'StudentNav.tsx']);
const voteClientSrc = read(['src', 'components', 'polls', 'PollVoteClient.tsx']);
const adminClientSrc = read(['src', 'app', 'admin', 'polls', 'PollsClient.tsx']);
const listLibSrc = read(['src', 'lib', 'polls.ts']);

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.error(`  ✗ ${m}`); }
};

const hasAsciiWord = (s: string): boolean => /\b[A-Za-z]{4,}\b/.test(s);

// ── ۱) موتور قواعد ────────────────────────────────────────────────────────

const T = (iso: string) => new Date(iso);
const base: PollLike = {
  id: 1,
  universityId: 1,
  kind: 'POLL',
  title: 'تست',
  audience: 'STUDENT',
  status: 'OPEN',
  maxChoices: 1,
  showResults: 'AFTER_CLOSE',
  startsAt: T('2026-12-01T08:00:00Z'),
  endsAt: T('2026-12-10T08:00:00Z'),
};

console.log('\n۱) پنجرهٔ زمانی و فاز');
ok(isWithinWindow(base, T('2026-12-05T00:00:00Z')), 'داخل بازه مجاز است');
ok(isWithinWindow(base, T('2026-12-01T08:00:00Z')), 'سرِ شروع (شامل) مجاز است');
ok(isWithinWindow(base, T('2026-12-10T08:00:00Z')), 'سرِ پایان (شامل) مجاز است');
ok(!isWithinWindow(base, T('2026-12-01T07:59:00Z')), 'پیش از شروع مجاز نیست');
ok(!isWithinWindow(base, T('2026-12-10T08:01:00Z')), 'پس از پایان مجاز نیست');
ok(!isWithinWindow({ ...base, startsAt: null }, T('2026-12-05T00:00:00Z')), 'بازهٔ ناقص هرگز مجاز نیست');
ok(pollPhase(base, T('2026-12-05T00:00:00Z')) === 'OPEN', 'فاز باز');
ok(pollPhase(base, T('2026-11-01T00:00:00Z')) === 'SCHEDULED', 'فاز زمان‌بندی‌شده');
ok(pollPhase(base, T('2026-12-20T00:00:00Z')) === 'ENDED', 'فاز پایان‌یافته');
ok(pollPhase({ ...base, status: 'CLOSED' }, T('2026-12-05T00:00:00Z')) === 'CLOSED', 'فاز بسته');
ok(pollPhase({ ...base, status: 'DRAFT' }, T('2026-12-05T00:00:00Z')) === 'DRAFT', 'فاز پیش‌نویس');

console.log('\n۲) مخاطب');
ok(isAudienceEligible('STUDENT', ['STUDENT']), 'دانشجو برای مخاطب دانشجو مجاز است');
ok(!isAudienceEligible('STUDENT', ['PROFESSOR']), 'استاد برای مخاطب دانشجو مجاز نیست');
ok(isAudienceEligible('PROFESSOR', ['PROFESSOR']), 'استاد برای مخاطب استاد مجاز است');
ok(isAudienceEligible('ALL', ['STUDENT']), 'دانشجو برای «همه» مجاز است');
ok(isAudienceEligible('ALL', ['PROFESSOR']), 'استاد برای «همه» مجاز است');
ok(!isAudienceEligible('ALL', []), 'کاربرِ بدون نقش مجاز نیست');
ok(isAudienceEligible('STUDENT', ['ADMIN']), 'مدیر در هر مخاطبی مجاز است');

console.log('\n۳) گذار وضعیت');
ok(canTransition('DRAFT', 'OPEN'), 'پیش‌نویس → باز');
ok(!canTransition('DRAFT', 'CLOSED'), 'پیش‌نویس → بسته ممنوع (باید ابتدا منتشر شود)');
ok(canTransition('OPEN', 'CLOSED'), 'باز → بسته');
ok(canTransition('CLOSED', 'OPEN'), 'بسته → باز (بازگشایی)');
ok(!canTransition('OPEN', 'DRAFT'), 'باز → پیش‌نویس ممنوع (آرای موجود حفظ می‌شوند)');
ok(!canTransition('OPEN', 'OPEN'), 'گذار به همان وضعیت ممنوع');

console.log('\n۴) ویرایش/حذف/نمایش نتایج');
ok(canEditOptions(0), 'پیش از ثبتِ رأی، گزینه‌ها قابل ویرایش‌اند');
ok(!canEditOptions(1), 'پس از ثبتِ حتی یک رأی، گزینه‌ها قفل است');
ok(canEditWindow({ status: 'DRAFT' }), 'پنجره در پیش‌نویس قابل ویرایش است');
ok(!canEditWindow({ status: 'OPEN' }), 'پنجرهٔ رأی‌گیریِ باز قفل است');
ok(!canEditWindow({ status: 'CLOSED' }), 'پنجرهٔ رأی‌گیریِ بسته قفل است');
ok(canDeletePoll({ status: 'DRAFT' }, 0), 'پیش‌نویسِ بدون رأی قابل حذف است');
ok(!canDeletePoll({ status: 'DRAFT' }, 3), 'پیش‌نویسِ دارای رأی قابل حذف نیست');
ok(!canDeletePoll({ status: 'OPEN' }, 0), 'رأی‌گیریِ باز قابل حذف نیست');

ok(!canViewResults({ ...base, showResults: 'NEVER' }, T('2026-12-20T00:00:00Z')), 'هرگز = بدون نتیجه');
ok(canViewResults({ ...base, showResults: 'LIVE' }, T('2026-12-05T00:00:00Z')), 'هم‌زمان: در حین باز');
ok(!canViewResults({ ...base, showResults: 'LIVE', status: 'DRAFT' }, T('2026-12-05T00:00:00Z')), 'هم‌زمان: پیش‌نویس نتیجه ندارد');
ok(!canViewResults(base, T('2026-12-05T00:00:00Z')), 'پس از پایان: هنگام باز نتیجه پنهان است');
ok(canViewResults(base, T('2026-12-10T09:00:00Z')), 'پس از پایان: بعد از پنجره دیده می‌شود');
ok(canViewResults({ ...base, status: 'CLOSED' }, T('2026-12-05T00:00:00Z')), 'پس از پایان: با بستنِ دستی دیده می‌شود');

console.log('\n۵) ارزیابی رأی (ترتیب بررسی‌ها بخشی از قرارداد است)');
const known = [11, 12, 13];
const attempt = (over: Partial<Parameters<typeof evaluateVote>[0]>) =>
  evaluateVote({
    poll: base,
    roles: ['STUDENT'],
    now: T('2026-12-05T00:00:00Z'),
    optionIds: [11],
    knownOptionIds: known,
    castCount: 0,
    ...over,
  });

{
  const r = attempt({ poll: { ...base, status: 'DRAFT' } });
  ok(!r.ok && r.code === 'DRAFT', 'پیش‌نویس رأی نمی‌پذیرد');
  const r2 = attempt({ poll: { ...base, status: 'CLOSED' } });
  ok(!r2.ok && r2.code === 'CLOSED', 'بسته رأی نمی‌پذیرد');
  const r3 = attempt({ now: T('2026-11-30T00:00:00Z') });
  ok(!r3.ok && r3.code === 'NOT_STARTED', 'پیش از شروع رأی نمی‌پذیرد');
  const r4 = attempt({ now: T('2026-12-20T00:00:00Z') });
  ok(!r4.ok && r4.code === 'ENDED', 'پس از پایان رأی نمی‌پذیرد');
  const r5 = attempt({ roles: ['PROFESSOR'] });
  ok(!r5.ok && r5.code === 'NOT_ELIGIBLE', 'غیرِمخاطب رأی نمی‌دهد');
  const r6 = attempt({ castCount: 1 });
  ok(!r6.ok && r6.code === 'ALREADY_VOTED', 'رأیِ تکراری رد می‌شود');
  // تکرار پیش از بررسیِ گزینه‌هاست: رأی‌دهندهٔ قبلی حتی با گزینهٔ خالی همان پیام را می‌گیرد
  const r7 = attempt({ castCount: 1, optionIds: [] });
  ok(!r7.ok && r7.code === 'ALREADY_VOTED', 'پیام «قبلاً رأی داده‌اید» بر گزینهٔ خالی مقدم است');
  const r8 = attempt({ optionIds: [] });
  ok(!r8.ok && r8.code === 'EMPTY', 'بدون انتخاب رأی ثبت نمی‌شود');
  const r9 = attempt({ optionIds: [999] });
  ok(!r9.ok && r9.code === 'INVALID_OPTION', 'گزینهٔ خارج از فهرست رد می‌شود');
  const r10 = attempt({ optionIds: [11, 12, 13], poll: { ...base, maxChoices: 2 } });
  ok(!r10.ok && r10.code === 'TOO_MANY_CHOICES', 'سقفِ انتخاب رعایت می‌شود');
  ok(!r10.ok && r10.message.includes('۲'), 'پیام سقف، سقف را با عدد فارسی بیان می‌کند');
  const okVote = attempt({ optionIds: [11, 12], poll: { ...base, maxChoices: 2 } });
  ok(okVote.ok, 'رأیِ معتبر در پنجره و مخاطبِ درست پذیرفته می‌شود');
}

{
  // هیچ پیامی نباید کدِ خامِ انگلیسی باشد
  const samples = [
    attempt({ poll: { ...base, status: 'DRAFT' } }),
    attempt({ optionIds: [] }),
    attempt({ roles: ['PROFESSOR'] }),
    attempt({ castCount: 2 }),
  ];
  const allPersian = samples.every(s => !s.ok && !hasAsciiWord(s.message));
  ok(allPersian, 'همهٔ پیام‌های ردِ رأی فارسی‌اند (بدون کدِ خامِ انگلیسی)');
}

console.log('\n۶) اعتبارسنجی ورودیِ مدیر');
{
  const good = validatePollInput({
    title: 'انتخاب نماینده',
    description: '',
    kind: 'ELECTION',
    audience: 'STUDENT',
    status: 'DRAFT',
    maxChoices: 1,
    showResults: 'AFTER_CLOSE',
    startsAt: '2026-12-01T08:00:00Z',
    endsAt: '2026-12-10T08:00:00Z',
    options: ['گزینه یک', 'گزینه دو'],
  });
  ok(good.ok && good.value?.kind === 'ELECTION' && good.value.options.length === 2, 'ورودیِ سالم پذیرفته می‌شود');

  const noTitle = validatePollInput({ title: '', options: ['a', 'b'], startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-10T08:00:00Z' });
  ok(!noTitle.ok && noTitle.errors.some(e => e.includes('عنوان')), 'عنوان الزامی است');

  const oneOption = validatePollInput({ title: 'x', options: ['فقط یکی'], startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-10T08:00:00Z' });
  ok(!oneOption.ok && oneOption.errors.some(e => e.includes('۲ گزینه')), 'دست‌کم دو گزینه لازم است');

  const dup = validatePollInput({ title: 'x', options: ['یکسان', 'یکسان'], startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-10T08:00:00Z' });
  ok(!dup.ok && dup.errors.some(e => e.includes('تکراری')), 'گزینهٔ تکراری رد می‌شود');

  const badMax = validatePollInput({ title: 'x', maxChoices: 0, options: ['a', 'b'], startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-10T08:00:00Z' });
  ok(!badMax.ok && badMax.errors.some(e => e.includes('سقف')), 'سقفِ انتخابِ نامعتبر رد می‌شود');

  const maxOverOptions = validatePollInput({ title: 'x', maxChoices: 5, options: ['a', 'b'], startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-10T08:00:00Z' });
  ok(!maxOverOptions.ok && maxOverOptions.errors.some(e => e.includes('تعداد گزینه')), 'سقف بیش از تعداد گزینه‌ها رد می‌شود');

  const badWindow = validatePollInput({ title: 'x', options: ['a', 'b'], startsAt: '2026-12-10T08:00:00Z', endsAt: '2026-12-01T08:00:00Z' });
  ok(!badWindow.ok && badWindow.errors.some(e => e.includes('بعد از زمان شروع')), 'پایانِ پیش از شروع رد می‌شود');

  const badAudience = validatePollInput({ title: 'x', audience: 'NOBODY', options: ['a', 'b'], startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-10T08:00:00Z' });
  ok(!badAudience.ok && badAudience.errors.some(e => e.includes('مخاطب')), 'مخاطبِ نامعتبر رد می‌شود');

  const allErrors = [noTitle, oneOption, dup, badMax, maxOverOptions, badWindow, badAudience]
    .flatMap(r => r.errors);
  ok(allErrors.length > 0 && allErrors.every(e => !hasAsciiWord(e)), 'همهٔ پیام‌های اعتبارسنجی فارسی‌اند');
}

console.log('\n۷) خلاصهٔ نتایج (تجمیعی)');
{
  const s = summarizeVotes(
    [{ id: 1, title: 'الف' }, { id: 2, title: 'ب' }, { id: 3, title: 'ج' }],
    { 1: 6, 2: 3, 3: 1 },
  );
  ok(s.total === 10, 'مجموع رأی‌ها درست است');
  ok(s.options[0].percent === 60 && s.options[1].percent === 30 && s.options[2].percent === 10, 'درصدها درست‌اند');
  const empty = summarizeVotes([{ id: 1, title: 'الف' }], {});
  ok(empty.total === 0 && empty.options[0].percent === 0, 'بدون رأی: صفر، بدون تقسیم بر صفر');
}

// ── ۲) سیم‌کشی ────────────────────────────────────────────────────────────

console.log('\n۸) اسکیما و migration');
ok(schemaSrc.includes("export const polls = pgTable('polls'"), 'جدول polls در اسکیما هست');
ok(schemaSrc.includes("export const poll_options = pgTable('poll_options'"), 'جدول poll_options در اسکیما هست');
ok(schemaSrc.includes("export const poll_votes = pgTable('poll_votes'"), 'جدول poll_votes در اسکیما هست');
ok(schemaSrc.includes("unique('uq_poll_votes_user_choice').on(t.pollId, t.userId, t.optionId)"),
  'یکتاییِ (pollId, userId, optionId) در اسکیما هست');
ok(migrationSrc.includes('UNIQUE("pollId", "userId", "optionId")'), 'یکتاییِ رأی در migration هست');
ok((migrationSrc.match(/ENABLE ROW LEVEL SECURITY/g) ?? []).length === 3, 'RLS روی هر سه جدول فعال می‌شود');
ok(migrationSrc.includes('CREATE POLICY poll_votes_insert') && migrationSrc.includes('WITH CHECK'),
  'سیاستِ درجِ رأی فقط-خودِ-کاربر دارد');
ok(migrationSrc.includes('GRANT SELECT, INSERT ON "poll_votes" TO afagh_app'),
  'مجوزِ نوشتنِ رأی فقط روی poll_votes داده می‌شود');
ok(migrationSrc.includes("current_setting('app.user_id'"), 'RLS فقط از app.user_id استفاده می‌کند');
ok(!migrationSrc.includes("app.role") && !migrationSrc.includes('app.university_id'),
  'از GUCهایی که برای نقش اپ هرگز ست نمی‌شوند استفاده نمی‌شود');
{
  const j = JSON.parse(journalSrc) as { entries: { idx: number; tag: string; when: number }[] };
  const entry = j.entries.find(e => e.tag === '0176_public_polls');
  ok(!!entry, 'ورودهٔ journal برای 0176_public_polls هست');
  ok(entry?.idx === 182, `idx وروده 182 است (فعلی: ${entry?.idx})`);
  const prev = j.entries.find(e => e.tag === '0175_current_term_null_university_guard');
  ok(!!prev && !!entry && entry.when > prev.when, 'زمانِ وروده صعودی است');
}

console.log('\n۹) گاردهای اکشن‌ها');
ok(/requireRole\(\['ADMIN'\]\)/.test(adminActionsSrc), 'اکشن‌های مدیر با requireRole(ADMIN) محافظت شده‌اند');
ok(adminActionsSrc.includes('getCurrentUniversity()'), 'دامنهٔ دانشگاهِ فعال اعمال می‌شود');
ok(adminActionsSrc.includes('writeAuditEntry(tx,'), 'اکشن‌های مدیر audit ثبت می‌کنند');
ok(adminActionsSrc.includes('canTransition('), 'گذار وضعیت از موتور قواعد پیروی می‌کند');
ok(adminActionsSrc.includes('canEditOptions(') && adminActionsSrc.includes('canEditWindow('),
  'قفلِ گزینه/پنجره در سرور هم اعمال می‌شود (نه فقط UI)');
ok(adminActionsSrc.includes('canDeletePoll('), 'حذف از قاعدهٔ پیش‌نویسِ بدون رأی پیروی می‌کند');

ok(voteActionSrc.includes('withUserRls('), 'ثبتِ رأی زیر RLS انجام می‌شود');
ok(voteActionSrc.includes('evaluateVote('), 'ثبتِ رأی از موتور قواعد پیروی می‌کند');
ok(voteActionSrc.includes('ctx.poll.universityId !== user.universityId'), 'دانشگاهِ رأی‌گیری با دانشگاهِ کاربر سنجیده می‌شود');
ok(!voteActionSrc.includes('writeAuditEntry'), 'برای رأی audit ثبت نمی‌شود (ناشناسی)');
ok(voteActionSrc.includes('ALREADY_VOTED') && voteActionSrc.includes('23505'), 'گارد رأیِ تکراری هم در تراکنش هم در یکتایی DB هست');
ok(listLibSrc.includes("ne(polls.status, 'DRAFT')"), 'پیش‌نویس برای کاربر عادی نمایش داده نمی‌شود');
ok(listLibSrc.includes('summarizeVotes('), 'خروجی نتایج تجمیعی است');

console.log('\n۱۰) صفحه‌ها و ناوبری');
ok(adminPageSrc.includes("requireRole(['ADMIN'])"), 'صفحهٔ مدیر requireRole(ADMIN) دارد');
ok(studentPageSrc.includes("requireRole(['STUDENT'])"), 'صفحهٔ دانشجو requireRole(STUDENT) دارد');
ok(professorPageSrc.includes("requireRole(['PROFESSOR'])"), 'صفحهٔ استاد requireRole(PROFESSOR) دارد');
ok(adminNavSrc.includes("href: '/admin/polls'"), 'ورودهٔ ناوبری مدیر هست');
ok(portalNavSrc.includes("href: '/student/polls'"), 'ورودهٔ ناوبری دانشجو هست');
ok(portalNavSrc.includes("href: '/professor/polls'"), 'ورودهٔ ناوبری استاد هست');
ok(studentNavSrc.includes("STUDENT_GROUPS") || studentNavSrc.includes("href: '/student/polls'"), 'منوی موبایل دانشجو هست');

console.log('\n۱۱) UI بدون متنِ خامِ انگلیسی');
ok(!adminClientSrc.includes('?? it.phase') && !voteClientSrc.includes('?? poll.phase'),
  'کدِ فازِ خام به‌جای برچسب فارسی چاپ نمی‌شود');
ok(voteClientSrc.includes('رأی شما'), 'رأیِ خودِ کاربر با برچسب فارسی مشخص می‌شود');
ok(voteClientSrc.includes('resultsVisible'), 'نمایش نتایج به قاعدهٔ مجوز وصل است');
ok(voteClientSrc.includes('voteDenial'), 'دلیلِ عدمِ امکانِ رأی به کاربر نمایش داده می‌شود');

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
