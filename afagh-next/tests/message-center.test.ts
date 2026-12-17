/**
 * تست منطق خالص مرکز پیام یکپارچه (P1-08):
 * اعتبارسنجی، مخاطب‌بندی، وضعیت، صفحه‌بندی، ماسک و audit بدون PII.
 */
import {
  MAX_MESSAGE_RECIPIENTS,
  MESSAGE_BODY_MAX,
  MESSAGE_TITLE_MAX,
  audienceMatchesRole,
  buildMessageReadAuditDetails,
  buildMessageSendAuditDetails,
  canUserAccessMessage,
  computeTotalPages,
  dedupeRecipientIds,
  deriveMessageStatus,
  maskEmail,
  maskMobile,
  normalizePage,
  normalizePageSize,
  paginate,
  rowToInboxItemDto,
  rowToMessageDto,
  validateMessageCenterInput,
} from '../src/lib/message-center-core';

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

// ── validateMessageCenterInput ──
const valid = validateMessageCenterInput({
  title: '  اطلاعیهٔ ثبت‌نام  ',
  body: '  ثبت‌نام از شنبه آغاز می‌شود.  ',
  audience: 'student',
});
check('ورودی معتبر → ok', valid.ok, true);
check('مخاطب uppercase', valid.value?.audience, 'STUDENT');
check('عنوان trim', valid.value?.title, 'اطلاعیهٔ ثبت‌نام');
check('متن trim', valid.value?.body, 'ثبت‌نام از شنبه آغاز می‌شود.');
check('targetUserId برای غیر USER صفر/null', valid.value?.targetUserId, null);

const empty = validateMessageCenterInput({});
check('ورودی خالی → خطا', empty.ok, false);
check('دو خطای عنوان/متن', empty.errors.length, 2);
check('مخاطب پیش‌فرض ALL', validateMessageCenterInput({ title: 't', body: 'b' }).value?.audience, 'ALL');

const badAudience = validateMessageCenterInput({ title: 't', body: 'b', audience: 'GUEST' });
check('مخاطب نامعتبر → خطا', badAudience.ok, false);

const tooLong = validateMessageCenterInput({
  title: 'x'.repeat(MESSAGE_TITLE_MAX + 1),
  body: 'y'.repeat(MESSAGE_BODY_MAX + 1),
  audience: 'ALL',
});
check('طول بیش از سقف → خطا', tooLong.ok, false);
check('دو خطای طول', tooLong.errors.length, 2);

const userWithoutTarget = validateMessageCenterInput({ title: 't', body: 'b', audience: 'USER' });
check('USER بدون شناسه → خطا', userWithoutTarget.ok, false);

const userBadTarget = validateMessageCenterInput({ title: 't', body: 'b', audience: 'USER', targetUserId: 'abc' });
check('USER با شناسه نامعتبر → خطا', userBadTarget.ok, false);

const userValidTarget = validateMessageCenterInput({ title: 't', body: 'b', audience: 'USER', targetUserId: '42' });
check('USER با شناسه معتبر → ok', userValidTarget.ok, true);
check('USER targetUserId عددی', userValidTarget.value?.targetUserId, 42);

// ── audienceMatchesRole / canUserAccessMessage ──
check('ALL برای دانشجو', audienceMatchesRole('ALL', 'STUDENT'), true);
check('ALL برای استاد', audienceMatchesRole('ALL', 'PROFESSOR'), true);
check('STUDENT برای دانشجو', audienceMatchesRole('STUDENT', 'STUDENT'), true);
check('STUDENT برای استاد', audienceMatchesRole('STUDENT', 'PROFESSOR'), false);
check('PROFESSOR برای استاد', audienceMatchesRole('PROFESSOR', 'PROFESSOR'), true);
check('USER برای نقش عمومی', audienceMatchesRole('USER', 'STUDENT'), false);

const msgAll = { universityId: 3, audience: 'ALL' as const, targetUserId: null };
const msgUser = { universityId: 3, audience: 'USER' as const, targetUserId: 7 };
check('دسترسی دانشجوی همان دانشگاه به ALL',
  canUserAccessMessage(msgAll, { id: 10, universityId: 3, role: 'STUDENT' }), true);
check('عدم دسترسی دانشجوی دانشگاه دیگر',
  canUserAccessMessage(msgAll, { id: 10, universityId: 4, role: 'STUDENT' }), false);
check('عدم دسترسی بدون دانشگاه',
  canUserAccessMessage(msgAll, { id: 10, universityId: null, role: 'STUDENT' }), false);
check('USER فقط برای کاربر هدف',
  canUserAccessMessage(msgUser, { id: 7, universityId: 3, role: 'STUDENT' }), true);
check('USER برای کاربر دیگر ممنوع',
  canUserAccessMessage(msgUser, { id: 8, universityId: 3, role: 'STUDENT' }), false);
check('STUDENT برای استاد ممنوع',
  canUserAccessMessage({ universityId: 3, audience: 'STUDENT', targetUserId: null }, { id: 2, universityId: 3, role: 'PROFESSOR' }), false);

// ── deriveMessageStatus ──
const st0 = deriveMessageStatus(0, 0);
check('بدون گیرنده → EMPTY', st0.status, 'EMPTY');
const st1 = deriveMessageStatus(10, 0);
check('خوانده‌نشده → SENT', st1.status, 'SENT');
check('درصد خوانده‌شده صفر', st1.readPercent, 0);
const st2 = deriveMessageStatus(10, 4);
check('بخشی خوانده‌شده → PARTIALLY_READ', st2.status, 'PARTIALLY_READ');
check('تعداد خوانده‌نشده', st2.unread, 6);
check('درصد خوانده‌شده ۴۰', st2.readPercent, 40);
const st3 = deriveMessageStatus(5, 9);
check('سقف خوانده‌شده = کل', st3.read, 5);
check('همه خوانده‌شده → ALL_READ', st3.status, 'ALL_READ');
check('ورودی منفی → صفر', deriveMessageStatus(-3, -1).total, 0);

// ── DTO ──
const dto = rowToMessageDto({
  id: 4, universityId: 1, senderUserId: 2, title: 'عنوان', body: 'متن',
  audience: 'professor', targetUserId: null, createdAt: new Date('2026-06-01T08:00:00.000Z'),
});
check('dto audience uppercase', dto.audience, 'PROFESSOR');
check('dto createdAt ISO', dto.createdAt, '2026-06-01T08:00:00.000Z');

const inboxDto = rowToInboxItemDto({
  messageId: 9, recipientId: 12, universityId: 1, title: 't', body: 'b',
  audience: 'STUDENT', isRead: 1, readAt: new Date('2026-06-02T10:00:00.000Z'),
  createdAt: new Date('2026-06-01T08:00:00.000Z'),
});
check('inbox isRead boolean', inboxDto.isRead, true);
check('inbox readAt ISO', inboxDto.readAt, '2026-06-02T10:00:00.000Z');
check('inbox unread=false برای null', rowToInboxItemDto({
  messageId: 1, recipientId: 2, universityId: 1, title: 't', body: 'b', audience: 'ALL', isRead: null,
}).isRead, false);

// ── dedupeRecipientIds ──
check('حذف تکراری/نامعتبر/منفی', dedupeRecipientIds([3, '3', 0, -1, 'x', 5, null, 7.2, '8']), [3, 5, 8]);
const many = Array.from({ length: MAX_MESSAGE_RECIPIENTS + 25 }, (_, i) => i + 1);
check('سقف گیرندگان', dedupeRecipientIds(many).length, MAX_MESSAGE_RECIPIENTS);

// ── صفحه‌بندی ──
check('صفحه نامعتبر → ۱', normalizePage('0'), 1);
check('صفحه اعشاری → floor', normalizePage('2.9'), 2);
check('اندازه پیش‌فرض', normalizePageSize(undefined), 20);
check('اندازه بیش از سقف', normalizePageSize(999), 50);
check('تعداد صفحات خالی', computeTotalPages(0, 20), 1);
check('تعداد صفحات ۴۵ با ۲۰', computeTotalPages(45, 20), 3);

const items = Array.from({ length: 45 }, (_, i) => i + 1);
const p1 = paginate(items, 1, 20);
check('صفحهٔ ۱ اقلام', p1.items.length, 20);
check('صفحهٔ ۱ from/to', [p1.from, p1.to], [1, 20]);
check('صفحهٔ ۱ hasPrev/hasNext', [p1.hasPrev, p1.hasNext], [false, true]);
const p3 = paginate(items, 99, 20);
check('صفحهٔ بیش از حد → آخرین صفحه', p3.page, 3);
check('صفحهٔ آخر اقلام', p3.items, [41, 42, 43, 44, 45]);
check('صفحهٔ آخر hasNext=false', p3.hasNext, false);
const pEmpty = paginate([], 5, 20);
check('صفحه‌بندی خالی', [pEmpty.page, pEmpty.from, pEmpty.to, pEmpty.items.length], [1, 0, 0, 0]);

// ── audit بدون PII ──
const sendAudit = buildMessageSendAuditDetails({
  universityId: 1, messageId: 22, audience: 'USER',
  recipientCount: 1, targetUserId: 77,
});
const sendJson = JSON.stringify(sendAudit);
check('کلیدهای audit ارسال محدود و غیرشخصی', Object.keys(sendAudit).sort(),
  ['audience', 'messageId', 'recipientCount', 'targeted', 'universityId']);
check('audit هدف مشخص بدون شناسهٔ کاربر هدف', sendJson.includes('77'), false);
check('audit targeted=true برای USER', sendAudit.targeted, true);

const broadcastAudit = buildMessageSendAuditDetails({
  universityId: 1, messageId: 23, audience: 'ALL', recipientCount: 120,
  targetUserId: 77,
});
check('audit ALL targeted=false', broadcastAudit.targeted, false);
check('audit ALL بدون شناسهٔ هدف', JSON.stringify(broadcastAudit).includes('77'), false);

const readAudit = buildMessageReadAuditDetails({ universityId: 1, messageId: 22 });
check('کلیدهای audit خواندن', Object.keys(readAudit).sort(), ['messageId', 'read', 'universityId']);
check('audit خواندن read=true', readAudit.read, true);

// ── ماسک PII ──
check('ماسک ایمیل', maskEmail('student@example.com'), 's***@example.com');
check('ماسک ایمیل بدون @', maskEmail('secret'), 's***');
check('ماسک موبایل', maskMobile('09123456789'), '*******6789');
check('ماسک خالی', [maskEmail(''), maskMobile(null)], ['', '']);

if (failed > 0) {
  console.error(`\n${failed} تست شکست خورد.`);
  process.exit(1);
}
console.log('\nهمهٔ تست‌های message-center سبز شد.');
