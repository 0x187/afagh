/**
 * Allowlisted templates and result shapes for guarded bulk SMS wiring (P2-03).
 * No DB / Next / network imports — safe for both client and server.
 */

export const SMS_BULK_ACTION = 'SMS_BULK_SEND';
/** Pre-send audit: delivery rows are queued before any provider call. */
export const SMS_BULK_QUEUED_ACTION = 'SMS_BULK_QUEUED';
export const SMS_BULK_PENDING_STATUS = 'PENDING';
export const SMS_BULK_DEFAULT_MAX_PER_BATCH = 100;
export const SMS_BULK_DEFAULT_MAX_PER_DAY = 1000;

export interface SmsBulkTemplate {
  id: number;
  code: string;
  title: string;
  template: string;
}

/**
 * Only these fixed templates can be sent from the admin bulk SMS action.
 * Any other template id is rejected before any recipient query or send call.
 */
export const SMS_BULK_TEMPLATES: readonly SmsBulkTemplate[] = [
  {
    id: 1,
    code: 'EDU_REMINDER',
    title: 'یادآوری آموزشی',
    template: 'آفاق — یادآوری آموزشی {{university}}: لطفاً کارتابل کاربری خود را بررسی کنید.',
  },
  {
    id: 2,
    code: 'REGISTRATION_NOTICE',
    title: 'اطلاعیهٔ ثبت‌نام',
    template: 'آفاق — اطلاعیهٔ ثبت‌نام {{university}}: برای اطلاع از زمان‌بندی ثبت‌نام به کارتابل کاربری مراجعه کنید.',
  },
  {
    id: 3,
    code: 'DOCUMENT_NOTICE',
    title: 'اطلاعیهٔ مدارک',
    template: 'آفاق — اطلاعیهٔ مدارک {{university}}: وضعیت درخواست‌های خود را در کارتابل کاربری پیگیری کنید.',
  },
];

export function getSmsBulkTemplate(id: unknown): SmsBulkTemplate | null {
  const n = typeof id === 'number' ? id : typeof id === 'string' && id.trim() !== '' ? Number(id) : NaN;
  if (!Number.isInteger(n)) return null;
  return SMS_BULK_TEMPLATES.find((t) => t.id === n) ?? null;
}

export function buildSmsBulkTemplateVars(input: { universityTitle?: string | null }): Record<string, string> {
  const title = String(input.universityTitle ?? '').trim();
  return { university: title || 'دانشگاه' };
}

export type SmsBulkStatus = 'SENT' | 'PARTIAL' | 'FAILED' | 'SKIPPED' | 'DISABLED';

export interface SmsBulkPreviewResult {
  ok: boolean;
  status: 'READY' | 'SKIPPED' | 'DISABLED';
  enabled: boolean;
  count: number;
  validCount: number;
  invalidCount: number;
  maskedSample: string[];
  error?: string;
  reason?: string;
}

export interface SmsBulkSendResult {
  ok: boolean;
  status: SmsBulkStatus;
  sent: number;
  failed: number;
  skipped: number;
  maskedSample: string[];
  error?: string;
  reason?: string;
}

export type SmsBulkAttemptStatus = 'SENT' | 'FAILED' | 'SKIPPED';

/** Provider statuses are mapped onto the three persisted delivery states. */
export function normalizeSmsBulkAttemptStatus(raw: unknown): SmsBulkAttemptStatus {
  const key = String(raw ?? '').trim().toUpperCase();
  return key === 'SENT' || key === 'SKIPPED' ? key : 'FAILED';
}

export interface SmsBulkAttemptSummary {
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  status: SmsBulkStatus;
}

/**
 * Pure aggregation for a batch result. An empty batch is treated as FAILED so
 * callers never report a vacuous success.
 */
export function summarizeSmsBulkAttempts(
  statuses: readonly SmsBulkAttemptStatus[],
): SmsBulkAttemptSummary {
  const total = statuses.length;
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const status of statuses) {
    if (status === 'SENT') sent++;
    else if (status === 'SKIPPED') skipped++;
    else failed++;
  }
  const status: SmsBulkStatus =
    total > 0 && sent === total ? 'SENT' :
    sent > 0 ? 'PARTIAL' :
    total > 0 && skipped === total ? 'SKIPPED' : 'FAILED';
  return { total, sent, failed, skipped, status };
}
