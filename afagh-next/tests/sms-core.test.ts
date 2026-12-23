import {
  buildSmsAuditDetails,
  canRoleSendSms,
  clampSmsBatchSize,
  getSmsProvider,
  isSmsSendingEnabled,
  listSmsProviderIds,
  maskSmsRecipient,
  normalizeSmsRecipient,
  registerSmsProvider,
  renderSmsTemplate,
  smsVolumeAllowed,
  type SmsProvider,
} from '../src/lib/sms-core';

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

console.log('sms-core');

// ── Provider registry (fake providers only) ──
const fakeA: SmsProvider = {
  id: 'test-fake-a',
  async send() { return { ok: true, providerMessageId: 'fake-1' }; },
};
registerSmsProvider(fakeA);
ok('ثبت provider', getSmsProvider('test-fake-a') === fakeA);
ok('لیست شامل provider است', listSmsProviderIds().includes('test-fake-a'));
ok('provider ناشناخته یافت نشد', getSmsProvider('test-missing') === undefined);

registerSmsProvider({ id: 'test-fake-dup', async send() { return { ok: true }; } });
let duplicateRejected = false;
try {
  registerSmsProvider({ id: 'test-fake-dup', async send() { return { ok: true }; } });
} catch { duplicateRejected = true; }
ok('شناسه تکراری رد می‌شود', duplicateRejected);

// ── Feature flag ──
ok('فلگ روشن + provider → مجاز', isSmsSendingEnabled({ enabled: true, providerId: 'test-fake-a' }));
ok('فلگ روشن + بدون provider → ممنوع', !isSmsSendingEnabled({ enabled: true }));
ok('فلگ خاموش + provider → ممنوع', !isSmsSendingEnabled({ enabled: false, providerId: 'test-fake-a' }));
ok('پرووایدر خالی → ممنوع', !isSmsSendingEnabled({ enabled: true, providerId: '   ' }));

// ── Role gate ──
ok('ADMIN مجاز است', canRoleSendSms('ADMIN'));
ok('EDU_EXPERT مجاز است', canRoleSendSms('EDU_EXPERT'));
ok('STUDENT ممنوع است', !canRoleSendSms('STUDENT'));
ok('PROFESSOR ممنوع است', !canRoleSendSms('PROFESSOR'));
ok('نقش خالی ممنوع است', !canRoleSendSms(null) && !canRoleSendSms(undefined));

// ── Batch clamp / volume ──
eq('clamp معمولی', clampSmsBatchSize(50), 50);
eq('clamp صفر → 1', clampSmsBatchSize(0), 1);
eq('clamp منفی → 1', clampSmsBatchSize(-5), 1);
eq('clamp NaN → 1', clampSmsBatchSize(NaN), 1);
eq('clamp سقف', clampSmsBatchSize(500), 100);
eq('clamp سقف سفارشی', clampSmsBatchSize(50, 10), 10);
ok('حجم مجاز', smsVolumeAllowed(10, 100, 0, 1000));
ok('حجم صفر رد می‌شود', !smsVolumeAllowed(0, 100, 0, 1000));
ok('حجم منفی رد می‌شود', !smsVolumeAllowed(-1, 100, 0, 1000));
ok('حجم NaN رد می‌شود', !smsVolumeAllowed(NaN, 100, 0, 1000));
ok('حجم بالاتر از بسته رد می‌شود', !smsVolumeAllowed(101, 100, 0, 1000));
ok('سقف روزانه رد می‌شود', !smsVolumeAllowed(10, 100, 995, 1000));
ok('مرز سقف روزانه مجاز', smsVolumeAllowed(10, 100, 990, 1000));

// ── Recipient normalization + masking (fake numbers only) ──
eq('normalize 09xxxxxxx', normalizeSmsRecipient('09123456789'), '09123456789');
eq('normalize +98', normalizeSmsRecipient('+989123456789'), '09123456789');
eq('normalize 98', normalizeSmsRecipient('989123456789'), '09123456789');
eq('normalize فاصله/خط', normalizeSmsRecipient('0912-345-6789'), '09123456789');
eq('normalize نامعتبر کوتاه', normalizeSmsRecipient('123'), null);
eq('normalize نامعتبر', normalizeSmsRecipient('12345678901'), null);
eq('normalize خالی', normalizeSmsRecipient(''), null);
const masked = maskSmsRecipient('09123456789');
eq('mask چهار رقم آخر را نگه میدارد', masked, '*******6789');
ok('mask هرگز شماره کامل نیست', masked !== '09123456789' && masked !== '+989123456789');
ok('mask ورودی نامعتبر هم کامل نیست', maskSmsRecipient('+989123456789') !== '+989123456789');

// ── Template ──
eq('قالب سالم', renderSmsTemplate('سلام {{name}}، کد {{code}}', { name: 'علی', code: 1234 }), { ok: true, body: 'سلام علی، کد 1234' });
const unresolved = renderSmsTemplate('سلام {{name}}', {});
ok('متغیر حلنشده رد می‌شود', unresolved.ok === false);
if (!unresolved.ok) ok('دلیل حلنشده مشخص است', unresolved.reason.startsWith('UNRESOLVED'));
ok('قالب خالی رد می‌شود', renderSmsTemplate('   ', {}).ok === false);
ok('قالب بلند رد می‌شود', renderSmsTemplate('a'.repeat(500), {}).ok === false);
eq('مرز طول مجاز', renderSmsTemplate('a'.repeat(480), {}), { ok: true, body: 'a'.repeat(480) });

// ── Audit details contain no PII ──
const audit = buildSmsAuditDetails({
  universityId: '5',
  actorUserId: 42,
  role: 'ADMIN',
  providerId: 'test-fake-a',
  templateId: '7',
  recipientCount: 10,
  success: true,
});
eq('audit بدون PII', audit, {
  universityId: 5, actorUserId: 42, role: 'ADMIN', providerId: 'test-fake-a',
  templateId: 7, recipientCount: 10, success: true,
});
ok('audit کلید PII ندارد', !('to' in audit) && !('body' in audit) && !('phone' in audit) && !('mobile' in audit) && !('recipient' in audit));
ok('شناسه نامعتبر حذف می‌شود', !('universityId' in buildSmsAuditDetails({ universityId: 'abc' })));
ok('success نابولیچ صریح حذف می‌شود', !('success' in buildSmsAuditDetails({})));

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
