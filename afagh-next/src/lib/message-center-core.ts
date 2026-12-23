/**
 * منطق خالص «مرکز پیام یکپارچه» (P1-08) — بدون وابستگی به DB/Next.
 * اعتبارسنجی، مخاطب‌بندی، وضعیت خوانده‌شدن، صفحه‌بندی و جزئیات audit بدون PII.
 */

export type MessageCenterAudience = 'ALL' | 'STUDENT' | 'PROFESSOR' | 'USER';
export type MessageCenterRole = 'STUDENT' | 'PROFESSOR';

export const MESSAGE_CENTER_AUDIENCES: { value: MessageCenterAudience; label: string }[] = [
  { value: 'ALL', label: 'همه (دانشجویان و اساتید)' },
  { value: 'STUDENT', label: 'دانشجویان' },
  { value: 'PROFESSOR', label: 'اساتید' },
  { value: 'USER', label: 'کاربر مشخص' },
];

export const MESSAGE_TITLE_MAX = 200;
export const MESSAGE_BODY_MAX = 5000;
export const MESSAGE_PAGE_SIZE_DEFAULT = 20;
export const MESSAGE_PAGE_SIZE_MAX = 50;
export const MAX_MESSAGE_RECIPIENTS = 5000;

export type MessageCenterInput = {
  title?: unknown;
  body?: unknown;
  audience?: unknown;
  targetUserId?: unknown;
};

export type MessageCenterValue = {
  title: string;
  body: string;
  audience: MessageCenterAudience;
  targetUserId: number | null;
};

export type MessageCenterValidationResult = {
  ok: boolean;
  errors: string[];
  value: MessageCenterValue | null;
};

export type MessageCenterMessageRowLike = {
  id: number;
  universityId: number;
  senderUserId: number;
  title: string | null;
  body: string | null;
  audience: string | null;
  targetUserId: number | null;
  createdAt?: Date | string | null;
};

export type MessageCenterMessageDto = {
  id: number;
  universityId: number;
  senderUserId: number;
  title: string;
  body: string;
  audience: MessageCenterAudience;
  targetUserId: number | null;
  createdAt: string | null;
};

export type MessageCenterInboxRowLike = {
  messageId: number;
  recipientId: number;
  universityId: number;
  title: string | null;
  body: string | null;
  audience: string | null;
  targetUserId?: number | null;
  isRead: number | null;
  readAt?: Date | string | null;
  createdAt?: Date | string | null;
};

export type MessageCenterInboxItemDto = {
  messageId: number;
  recipientId: number;
  universityId: number;
  title: string;
  body: string;
  audience: MessageCenterAudience;
  isRead: boolean;
  readAt: string | null;
  createdAt: string | null;
};

export type MessageCenterStatus = 'EMPTY' | 'SENT' | 'PARTIALLY_READ' | 'ALL_READ';

export type MessageCenterDeliveryStatus = {
  total: number;
  read: number;
  unread: number;
  readPercent: number;
  status: MessageCenterStatus;
  label: string;
};

const STATUS_LABEL: Record<MessageCenterStatus, string> = {
  EMPTY: 'بدون گیرنده',
  SENT: 'ارسال‌شده (خوانده‌نشده)',
  PARTIALLY_READ: 'بخشی خوانده‌شده',
  ALL_READ: 'خوانده‌شده توسط همه',
};

function toDateOrNull(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toIsoOrNull(v: unknown): string | null {
  const d = toDateOrNull(v);
  return d ? d.toISOString() : null;
}

function toPositiveIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function normalizeMessageAudience(v: unknown): MessageCenterAudience | null {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'ALL' || s === 'STUDENT' || s === 'PROFESSOR' || s === 'USER') return s;
  return null;
}

export function validateMessageCenterInput(input: MessageCenterInput): MessageCenterValidationResult {
  const errors: string[] = [];

  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').trim();
  if (!title) errors.push('عنوان پیام الزامی است.');
  else if (title.length > MESSAGE_TITLE_MAX) errors.push(`عنوان پیام نباید بیش از ${MESSAGE_TITLE_MAX} کاراکتر باشد.`);
  if (!body) errors.push('متن پیام الزامی است.');
  else if (body.length > MESSAGE_BODY_MAX) errors.push(`متن پیام نباید بیش از ${MESSAGE_BODY_MAX} کاراکتر باشد.`);

  const rawAudience = input.audience === undefined || input.audience === null || input.audience === ''
    ? 'ALL'
    : input.audience;
  const audience = normalizeMessageAudience(rawAudience);
  if (!audience) errors.push('مخاطب پیام نامعتبر است.');

  let targetUserId: number | null = null;
  if (audience === 'USER') {
    targetUserId = toPositiveIntOrNull(input.targetUserId);
    if (targetUserId === null) errors.push('برای ارسال به کاربر مشخص، شناسهٔ کاربر معتبر الزامی است.');
  }

  if (errors.length > 0 || !audience) {
    return { ok: false, errors, value: null };
  }

  return {
    ok: true,
    errors: [],
    value: { title, body, audience, targetUserId },
  };
}

/** آیا این مخاطب‌بندی برای نقش داده‌شده قابل نمایش است؟ (USER فقط با تطبیق شناسه) */
export function audienceMatchesRole(audience: MessageCenterAudience, role: MessageCenterRole): boolean {
  if (audience === 'ALL') return true;
  if (audience === 'STUDENT') return role === 'STUDENT';
  if (audience === 'PROFESSOR') return role === 'PROFESSOR';
  return false;
}

/** بررسی دسترسی کاربر به یک پیام (دامنهٔ دانشگاهی + مخاطب‌بندی + هدف مشخص) */
export function canUserAccessMessage(
  row: Pick<MessageCenterMessageRowLike, 'universityId' | 'audience' | 'targetUserId'>,
  user: { id: number; universityId: number | null; role: MessageCenterRole },
): boolean {
  if (!user.universityId || row.universityId !== user.universityId) return false;
  const aud = normalizeMessageAudience(row.audience) ?? 'ALL';
  if (aud === 'USER') return row.targetUserId !== null && row.targetUserId === user.id;
  return audienceMatchesRole(aud, user.role);
}

export function deriveMessageStatus(totalInput: unknown, readInput: unknown): MessageCenterDeliveryStatus {
  const total = Math.max(0, Math.floor(Number(totalInput) || 0));
  const read = Math.min(total, Math.max(0, Math.floor(Number(readInput) || 0)));
  const unread = total - read;
  let status: MessageCenterStatus;
  if (total === 0) status = 'EMPTY';
  else if (read === 0) status = 'SENT';
  else if (read >= total) status = 'ALL_READ';
  else status = 'PARTIALLY_READ';
  const readPercent = total === 0 ? 0 : Math.round((read / total) * 100);
  return { total, read, unread, readPercent, status, label: STATUS_LABEL[status] };
}

export function rowToMessageDto(row: MessageCenterMessageRowLike): MessageCenterMessageDto {
  return {
    id: row.id,
    universityId: row.universityId,
    senderUserId: row.senderUserId,
    title: row.title ?? '',
    body: row.body ?? '',
    audience: normalizeMessageAudience(row.audience) ?? 'ALL',
    targetUserId: row.targetUserId ?? null,
    createdAt: toIsoOrNull(row.createdAt),
  };
}

export function rowToInboxItemDto(row: MessageCenterInboxRowLike): MessageCenterInboxItemDto {
  return {
    messageId: row.messageId,
    recipientId: row.recipientId,
    universityId: row.universityId,
    title: row.title ?? '',
    body: row.body ?? '',
    audience: normalizeMessageAudience(row.audience) ?? 'ALL',
    isRead: Number(row.isRead ?? 0) === 1,
    readAt: toIsoOrNull(row.readAt),
    createdAt: toIsoOrNull(row.createdAt),
  };
}

/** شناسه‌های گیرنده: فقط اعداد صحیح مثبت، یکتا، با سقف ارسال */
export function dedupeRecipientIds(ids: unknown[]): number[] {
  const out = new Set<number>();
  for (const raw of ids) {
    const n = toPositiveIntOrNull(raw);
    if (n === null) continue;
    out.add(n);
    if (out.size >= MAX_MESSAGE_RECIPIENTS) break;
  }
  return [...out];
}

// ── صفحه‌بندی ─────────────────────────────────────────────

export function normalizePage(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export function normalizePageSize(
  value: unknown,
  fallback: number = MESSAGE_PAGE_SIZE_DEFAULT,
  max: number = MESSAGE_PAGE_SIZE_MAX,
): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), max);
}

export function computeTotalPages(totalInput: unknown, pageSizeInput: unknown): number {
  const total = Math.max(0, Math.floor(Number(totalInput) || 0));
  const size = normalizePageSize(pageSizeInput);
  return Math.max(1, Math.ceil(total / size));
}

export type PaginationResult<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
  from: number;
  to: number;
};

export function paginate<T>(items: T[], pageInput: unknown, pageSizeInput: unknown): PaginationResult<T> {
  const list = Array.isArray(items) ? items : [];
  const pageSize = normalizePageSize(pageSizeInput);
  const total = list.length;
  const totalPages = computeTotalPages(total, pageSize);
  const page = Math.min(normalizePage(pageInput), totalPages);
  const offset = (page - 1) * pageSize;
  const slice = list.slice(offset, offset + pageSize);
  return {
    items: slice,
    page,
    pageSize,
    total,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    from: total === 0 ? 0 : offset + 1,
    to: offset + slice.length,
  };
}

// ── audit بدون PII ────────────────────────────────────────

export type MessageSendAuditDetails = {
  universityId: number;
  messageId: number;
  audience: MessageCenterAudience;
  recipientCount: number;
  targeted: boolean;
};

export type MessageReadAuditDetails = {
  universityId: number;
  messageId: number;
  read: boolean;
};

/**
 * جزئیات audit ارسال پیام — فقط فیلدهای غیرشخصی و شمارشی.
 * عنوان/متن پیام، نام، شمارهٔ تماس، ایمیل و شناسهٔ کاربر هدف هرگز در audit نمی‌آید.
 */
export function buildMessageSendAuditDetails(input: {
  universityId: number;
  messageId: number;
  audience: MessageCenterAudience;
  recipientCount: number;
  targetUserId?: number | null;
}): MessageSendAuditDetails {
  const audience = normalizeMessageAudience(input.audience) ?? 'ALL';
  return {
    universityId: Math.max(0, Math.floor(Number(input.universityId) || 0)),
    messageId: Math.max(0, Math.floor(Number(input.messageId) || 0)),
    audience,
    recipientCount: Math.max(0, Math.floor(Number(input.recipientCount) || 0)),
    targeted: audience === 'USER',
  };
}

export function buildMessageReadAuditDetails(input: {
  universityId: number;
  messageId: number;
  read?: boolean;
}): MessageReadAuditDetails {
  return {
    universityId: Math.max(0, Math.floor(Number(input.universityId) || 0)),
    messageId: Math.max(0, Math.floor(Number(input.messageId) || 0)),
    read: input.read !== false,
  };
}

/** پوشاندن ایمیل برای نمایش (بدون افشای نشانی کامل) */
export function maskEmail(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const at = s.indexOf('@');
  if (at <= 0) return s.length <= 2 ? '*'.repeat(s.length) : `${s.slice(0, 1)}***`;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const shown = local.length <= 1 ? '*' : `${local.slice(0, 1)}***`;
  return `${shown}@${domain}`;
}

/** پوشاندن شمارهٔ موبایل برای نمایش (چهار رقم آخر) */
export function maskMobile(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '*'.repeat(s.length);
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}
