import 'server-only';

/**
 * Server-side wiring for guarded bulk SMS (P2-03).
 *
 * Fail-closed gates:
 *   • role check (canRoleSendSms) is also enforced by the server action
 *   • valid university scope + recipient university filter
 *   • feature flag disabled by default (env + configured provider setting)
 *   • allowlisted templates only
 *   • batch + daily volume caps via smsVolumeAllowed
 *   • recipients are normalized server-side and only masked values leave here
 *   • delivery rows are queued as PENDING (with a non-PII audit entry) before
 *     any provider call; they are finalized afterwards in a second transaction
 */
import { and, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { notification_channels, notification_deliveries, staff, students, users } from '@/db/schema';
import { writeAuditEntry } from '@/lib/audit-writer';
import { createLogger } from '@/lib/logger';
import { sendSms } from '@/lib/messaging';
import { getSetting } from '@/lib/settings';
import {
  buildSmsAuditDetails,
  canRoleSendSms,
  isSmsSendingEnabled,
  maskSmsRecipient,
  normalizeSmsRecipient,
  renderSmsTemplate,
  smsVolumeAllowed,
} from './sms-core';
import {
  SMS_BULK_ACTION,
  SMS_BULK_DEFAULT_MAX_PER_BATCH,
  SMS_BULK_DEFAULT_MAX_PER_DAY,
  SMS_BULK_PENDING_STATUS,
  SMS_BULK_QUEUED_ACTION,
  buildSmsBulkTemplateVars,
  getSmsBulkTemplate,
  normalizeSmsBulkAttemptStatus,
  summarizeSmsBulkAttempts,
  type SmsBulkAttemptStatus,
  type SmsBulkPreviewResult,
  type SmsBulkSendResult,
  type SmsBulkStatus,
} from './sms-bulk-core';

const log = createLogger({ mod: 'sms-bulk' });

export interface SmsBulkConfig {
  enabled: boolean;
  flagEnabled: boolean;
  providerId: string;
  maxPerBatch: number;
  maxPerDay: number;
}

function envFlagEnabled(name: string): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function envPositiveInt(name: string, fallback: number): number {
  const raw = (process.env[name] ?? '').trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

/** Feature flag is off unless explicitly enabled; provider must come from settings. */
export async function getSmsBulkConfig(): Promise<SmsBulkConfig> {
  const providerId = (await getSetting('SMS_PROVIDER').catch(() => '')).trim();
  const flagEnabled = envFlagEnabled('AFAGH_SMS_BULK_ENABLED') || envFlagEnabled('SMS_BULK_ENABLED');
  return {
    enabled: isSmsSendingEnabled({ enabled: flagEnabled, providerId }),
    flagEnabled,
    providerId,
    maxPerBatch: envPositiveInt('AFAGH_SMS_BULK_MAX_PER_BATCH', SMS_BULK_DEFAULT_MAX_PER_BATCH),
    maxPerDay: envPositiveInt('AFAGH_SMS_BULK_MAX_PER_DAY', SMS_BULK_DEFAULT_MAX_PER_DAY),
  };
}

function normalizeUserIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<number>();
  for (const value of raw) {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (Number.isSafeInteger(n) && n > 0) out.add(n);
  }
  return [...out];
}

/** Internal only: raw normalized number stays inside the server module. */
type InternalRecipient = { userId: number; to: string };

async function loadSmsBulkRecipients(
  universityId: number,
  userIds: number[],
): Promise<{ valid: InternalRecipient[]; invalidCount: number }> {
  if (!Number.isSafeInteger(universityId) || universityId <= 0 || !userIds.length) {
    return { valid: [], invalidCount: userIds.length };
  }
  const rows = await db
    .select({
      userId: users.id,
      mobile: users.mobile,
      channelAddress: notification_channels.address,
    })
    .from(users)
    .leftJoin(
      notification_channels,
      and(
        eq(notification_channels.userId, users.id),
        eq(notification_channels.channel, 'SMS'),
        eq(notification_channels.isActive, 1),
      ),
    )
    .where(and(
      inArray(users.id, userIds),
      eq(users.isActive, 1),
      or(
        eq(users.universityId, universityId),
        inArray(
          users.id,
          db.select({ userId: students.userId }).from(students).where(eq(students.universityId, universityId)),
        ),
        inArray(
          users.id,
          db.select({ userId: staff.userId }).from(staff).where(eq(staff.universityId, universityId)),
        ),
      ),
    ))
    .limit(userIds.length);

  const valid: InternalRecipient[] = [];
  for (const row of rows) {
    const to =
      normalizeSmsRecipient(row.channelAddress) ??
      normalizeSmsRecipient(row.mobile);
    if (!to) continue;
    valid.push({ userId: row.userId, to });
  }
  return { valid, invalidCount: Math.max(0, userIds.length - valid.length) };
}

async function smsSentTodayCount(): Promise<number> {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notification_deliveries)
    .where(and(
      eq(notification_deliveries.channel, 'SMS'),
      eq(notification_deliveries.status, 'SENT'),
      gte(notification_deliveries.createdAt, start),
    ));
  return Number(row?.n ?? 0) || 0;
}

function maskedSampleOf(valid: InternalRecipient[]): string[] {
  return valid.slice(0, 10).map((r) => maskSmsRecipient(r.to));
}

async function writeSmsBulkAudit(input: {
  actorUserId: number;
  role: string;
  universityId: number;
  providerId: string;
  templateId?: number | null;
  recipientCount?: number;
  success?: boolean;
  reason?: string | null;
}): Promise<void> {
  const details = buildSmsAuditDetails({
    universityId: input.universityId,
    actorUserId: input.actorUserId,
    role: input.role,
    providerId: input.providerId,
    templateId: input.templateId ?? undefined,
    recipientCount: input.recipientCount,
    success: input.success,
    reason: input.reason ?? null,
  });
  await db.transaction(async (tx) => {
    await writeAuditEntry(tx, {
      actorUserId: input.actorUserId,
      action: SMS_BULK_ACTION,
      entityType: 'sms_bulk',
      entityId: null,
      details: JSON.stringify(details),
    });
  }, { isolationLevel: 'read committed' });
}

export async function previewSmsBulk(input: {
  universityId: number;
  universityTitle?: string | null;
  userIds: unknown;
  templateId: unknown;
}): Promise<SmsBulkPreviewResult> {
  const userIds = normalizeUserIds(input.userIds);
  const config = await getSmsBulkConfig();
  const template = getSmsBulkTemplate(input.templateId);

  if (!template) {
    return {
      ok: false, status: 'SKIPPED', enabled: config.enabled,
      count: userIds.length, validCount: 0, invalidCount: 0, maskedSample: [],
      error: 'قالب پیامک انتخاب‌شده مجاز نیست.', reason: 'INVALID_TEMPLATE',
    };
  }
  if (!config.enabled) {
    return {
      ok: false, status: 'DISABLED', enabled: false,
      count: userIds.length, validCount: 0, invalidCount: 0, maskedSample: [],
      error: 'ارسال پیامک گروهی در حال حاضر غیرفعال است.', reason: 'DISABLED',
    };
  }
  if (!userIds.length) {
    return {
      ok: false, status: 'SKIPPED', enabled: true,
      count: 0, validCount: 0, invalidCount: 0, maskedSample: [],
      error: 'هیچ مخاطبی با این فیلترها پیدا نشد.', reason: 'NO_RECIPIENTS',
    };
  }
  if (userIds.length > config.maxPerBatch) {
    return {
      ok: false, status: 'SKIPPED', enabled: true,
      count: userIds.length, validCount: 0, invalidCount: 0, maskedSample: [],
      error: `تعداد مخاطبان از سقف هر دسته (${config.maxPerBatch.toLocaleString('fa-IR')} نفر) بیشتر است؛ فیلتر را محدودتر کنید.`,
      reason: 'BATCH_LIMIT',
    };
  }

  const rendered = renderSmsTemplate(
    template.template,
    buildSmsBulkTemplateVars({ universityTitle: input.universityTitle }),
  );
  if (!rendered.ok) {
    return {
      ok: false, status: 'SKIPPED', enabled: true,
      count: userIds.length, validCount: 0, invalidCount: 0, maskedSample: [],
      error: 'قالب پیامک قابل استفاده نیست.', reason: 'TEMPLATE_RENDER_FAILED',
    };
  }

  const { valid, invalidCount } = await loadSmsBulkRecipients(input.universityId, userIds);
  if (!valid.length) {
    return {
      ok: false, status: 'SKIPPED', enabled: true,
      count: userIds.length, validCount: 0, invalidCount: userIds.length, maskedSample: [],
      error: 'هیچ گیرندهٔ دارای شمارهٔ معتبری در این محدوده پیدا نشد.', reason: 'NO_VALID_RECIPIENTS',
    };
  }
  return {
    ok: true,
    status: 'READY',
    enabled: true,
    count: userIds.length,
    validCount: valid.length,
    invalidCount,
    maskedSample: maskedSampleOf(valid),
  };
}

export async function sendSmsBulk(input: {
  actorUserId: number;
  role: string;
  universityId: number;
  universityTitle?: string | null;
  userIds: unknown;
  templateId: unknown;
}): Promise<SmsBulkSendResult> {
  const empty = (status: SmsBulkStatus, reason: string, error: string): SmsBulkSendResult => ({
    ok: false, status, sent: 0, failed: 0, skipped: 0, maskedSample: [], reason, error,
  });

  if (!canRoleSendSms(input.role) || !Number.isSafeInteger(input.actorUserId) || input.actorUserId <= 0) {
    return empty('SKIPPED', 'UNAUTHORIZED', 'اجازهٔ این عملیات را ندارید.');
  }
  if (!Number.isSafeInteger(input.universityId) || input.universityId <= 0) {
    return empty('SKIPPED', 'INVALID_UNIVERSITY', 'دانشگاه فعال مشخص نیست.');
  }

  const userIds = normalizeUserIds(input.userIds);
  const config = await getSmsBulkConfig();
  const template = getSmsBulkTemplate(input.templateId);

  if (!config.enabled) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      templateId: template?.id ?? null,
      recipientCount: userIds.length,
      success: false,
      reason: 'DISABLED',
    });
    return empty('DISABLED', 'DISABLED', 'ارسال پیامک گروهی در حال حاضر غیرفعال است.');
  }

  if (!template) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      recipientCount: userIds.length,
      success: false,
      reason: 'INVALID_TEMPLATE',
    });
    return empty('SKIPPED', 'INVALID_TEMPLATE', 'قالب پیامک انتخاب‌شده مجاز نیست.');
  }

  if (!userIds.length) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      templateId: template.id,
      recipientCount: 0,
      success: false,
      reason: 'NO_RECIPIENTS',
    });
    return empty('SKIPPED', 'NO_RECIPIENTS', 'هیچ مخاطبی با این فیلترها پیدا نشد.');
  }

  if (userIds.length > config.maxPerBatch) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      templateId: template.id,
      recipientCount: userIds.length,
      success: false,
      reason: 'BATCH_LIMIT',
    });
    return empty(
      'SKIPPED',
      'BATCH_LIMIT',
      `تعداد مخاطبان از سقف هر دسته (${config.maxPerBatch.toLocaleString('fa-IR')} نفر) بیشتر است؛ فیلتر را محدودتر کنید.`,
    );
  }

  const rendered = renderSmsTemplate(
    template.template,
    buildSmsBulkTemplateVars({ universityTitle: input.universityTitle }),
  );
  if (!rendered.ok) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      templateId: template.id,
      recipientCount: userIds.length,
      success: false,
      reason: 'TEMPLATE_RENDER_FAILED',
    });
    return empty('SKIPPED', 'TEMPLATE_RENDER_FAILED', 'قالب پیامک قابل استفاده نیست.');
  }

  const { valid } = await loadSmsBulkRecipients(input.universityId, userIds);
  if (!valid.length) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      templateId: template.id,
      recipientCount: 0,
      success: false,
      reason: 'NO_VALID_RECIPIENTS',
    });
    return empty('SKIPPED', 'NO_VALID_RECIPIENTS', 'هیچ گیرندهٔ دارای شمارهٔ معتبری در این محدوده پیدا نشد.');
  }

  const usedToday = await smsSentTodayCount();
  if (!smsVolumeAllowed(valid.length, config.maxPerBatch, usedToday, config.maxPerDay)) {
    await writeSmsBulkAudit({
      actorUserId: input.actorUserId,
      role: input.role,
      universityId: input.universityId,
      providerId: config.providerId,
      templateId: template.id,
      recipientCount: valid.length,
      success: false,
      reason: 'VOLUME_LIMIT',
    });
    return empty('SKIPPED', 'VOLUME_LIMIT', 'سقف روزانهٔ ارسال پیامک تکمیل شده یا تعداد از سقف مجاز بیشتر است.');
  }

  type Attempt = { deliveryId: number; masked: string; status: SmsBulkAttemptStatus; error: string | null };

  // صف ارسال پیش از هر فراخوانی سرویس‌دهنده: اگر ثبت صف/ممیزی شکست بخورد،
  // هیچ پیامکی ارسال نمی‌شود (fail-closed). مقصد فقط ماسک‌شده ذخیره می‌شود.
  const eventCode = `SMS_BULK_${input.actorUserId}_${Date.now()}`;
  let queued: Array<{ deliveryId: number; to: string; masked: string }> = [];
  try {
    queued = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(notification_deliveries)
        .values(valid.map((recipient) => ({
          userId: recipient.userId,
          eventCode,
          channel: 'SMS',
          target: maskSmsRecipient(recipient.to),
          status: SMS_BULK_PENDING_STATUS,
          error: null,
          body: rendered.body.slice(0, 1000),
          universityId: input.universityId,
        })))
        .returning({ id: notification_deliveries.id, userId: notification_deliveries.userId });

      await writeAuditEntry(tx, {
        actorUserId: input.actorUserId,
        action: SMS_BULK_QUEUED_ACTION,
        entityType: 'sms_bulk',
        entityId: null,
        details: JSON.stringify(buildSmsAuditDetails({
          universityId: input.universityId,
          actorUserId: input.actorUserId,
          role: input.role,
          providerId: config.providerId,
          templateId: template.id,
          recipientCount: valid.length,
          reason: 'QUEUED',
        })),
      });

      const idByUser = new Map(inserted.map((row) => [row.userId, row.id]));
      return valid.map((recipient) => ({
        deliveryId: idByUser.get(recipient.userId) ?? 0,
        to: recipient.to,
        masked: maskSmsRecipient(recipient.to),
      }));
    }, { isolationLevel: 'read committed' });
  } catch {
    log.error('sms_bulk_queue_failed', {
      templateId: template.id,
      providerId: config.providerId,
      universityId: input.universityId,
      actorUserId: input.actorUserId,
    });
    return empty('FAILED', 'QUEUE_WRITE_FAILED', 'ثبت صف ارسال پیامک ناموفق بود؛ هیچ پیامکی ارسال نشد.');
  }

  const attempts: Attempt[] = [];
  for (const recipient of queued) {
    let status: SmsBulkAttemptStatus = 'FAILED';
    try {
      const delivery = await sendSms(recipient.to, rendered.body);
      status = normalizeSmsBulkAttemptStatus(delivery.status);
    } catch {
      status = 'FAILED';
    }
    attempts.push({
      deliveryId: recipient.deliveryId,
      masked: recipient.masked,
      status,
      error: status === 'FAILED' ? 'SEND_FAILED' : null,
    });
  }

  const summary = summarizeSmsBulkAttempts(attempts.map((a) => a.status));
  const { sent, failed, skipped, status } = summary;

  const details = buildSmsAuditDetails({
    universityId: input.universityId,
    actorUserId: input.actorUserId,
    role: input.role,
    providerId: config.providerId,
    templateId: template.id,
    recipientCount: valid.length,
    success: status === 'SENT',
    reason: status === 'SENT' ? null : status,
  });

  try {
    await db.transaction(async (tx) => {
      for (const attempt of attempts) {
        if (!attempt.deliveryId) continue;
        await tx
          .update(notification_deliveries)
          .set({ status: attempt.status, error: attempt.error })
          .where(eq(notification_deliveries.id, attempt.deliveryId));
      }
      await writeAuditEntry(tx, {
        actorUserId: input.actorUserId,
        action: SMS_BULK_ACTION,
        entityType: 'sms_bulk',
        entityId: null,
        details: JSON.stringify(details),
      });
    }, { isolationLevel: 'read committed' });
  } catch {
    // پیام‌ها ارسال شده‌اند؛ شکست نهایی‌سازی نباید نتیجه را پنهان کند، ولی
    // ردیف‌های PENDING و نبود ممیزی نهایی باید در لاگ قابل پیگیری باشند.
    log.error('sms_bulk_finalize_failed', {
      status,
      templateId: template.id,
      providerId: config.providerId,
      universityId: input.universityId,
      actorUserId: input.actorUserId,
    });
  }

  log.info('sms_bulk_result', {
    status,
    sent,
    failed,
    skipped,
    templateId: template.id,
    providerId: config.providerId,
    actorUserId: input.actorUserId,
    universityId: input.universityId,
  });

  const maskedSample = attempts.slice(0, 10).map((a) => a.masked);
  if (status !== 'SENT') {
    return {
      ok: sent > 0,
      status,
      sent,
      failed,
      skipped,
      maskedSample,
      reason: status,
      error: status === 'PARTIAL'
        ? 'بخشی از پیامک‌ها ارسال شد و بخشی ناموفق بود.'
        : 'ارسال پیامک انجام نشد.',
    };
  }
  return { ok: true, status, sent, failed, skipped, maskedSample };
}
