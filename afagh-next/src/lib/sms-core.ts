/**
 * Pure core for secure SMS sending (no DB / no Next imports / no network).
 * - Provider abstraction with an in-memory registry.
 * - Feature flag, role gate and volume limits.
 * - Recipient normalization + masking (a full number never leaves this core).
 * - Plain-text templating with unresolved-placeholder rejection.
 * - Non-PII audit detail builders (no phone numbers, bodies or names).
 *
 * Wiring (auth, config, DB, real providers, audit writer) is intentionally
 * left to the server layer that imports this module.
 */
import { maskMobile } from './pii-mask';

export interface SmsProvider {
  readonly id: string;
  send(input: { to: string; body: string }): Promise<{
    ok: boolean;
    providerMessageId?: string | null;
    error?: string | null;
  }>;
}

const providers = new Map<string, SmsProvider>();

/** Register a provider. Duplicate (or empty) ids are rejected. */
export function registerSmsProvider(provider: SmsProvider): void {
  const id = String(provider?.id ?? '').trim();
  if (!id) throw new Error('SMS provider id is required');
  if (providers.has(id)) throw new Error(`SMS provider already registered: ${id}`);
  providers.set(id, provider);
}

export function getSmsProvider(id: string): SmsProvider | undefined {
  return providers.get(String(id ?? '').trim());
}

export function listSmsProviderIds(): string[] {
  return [...providers.keys()];
}

/** Sending is enabled only when the flag is on AND a provider is configured. */
export function isSmsSendingEnabled(config: { enabled: boolean; providerId?: string | null }): boolean {
  return config.enabled === true && String(config.providerId ?? '').trim().length > 0;
}

/** Mirror of the EDU role set used by the broadcast actions. */
export function canRoleSendSms(role: string | null | undefined): boolean {
  return role === 'ADMIN' || role === 'EDU_EXPERT';
}

function positiveInt(value: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

/** Clamp a requested batch into [1 .. maxPerBatch]; invalid input falls to 1. */
export function clampSmsBatchSize(requested: number, maxPerBatch = 100): number {
  const max = positiveInt(maxPerBatch, 100);
  const n = Number(requested);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(Math.floor(n), max);
}

/**
 * Whether a batch of `count` may be sent: it must be a positive integer within
 * the per-batch cap, and the running daily total must stay within the cap.
 */
export function smsVolumeAllowed(
  count: number,
  maxPerBatch = 100,
  maxPerDayUsed = 0,
  maxPerDay = 1000,
): boolean {
  const n = Number(count);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return false;
  if (n > positiveInt(maxPerBatch, 100)) return false;
  const usedRaw = Number(maxPerDayUsed);
  const used = Number.isFinite(usedRaw) && usedRaw > 0 ? Math.floor(usedRaw) : 0;
  const day = positiveInt(maxPerDay, 1000);
  return used + n <= day;
}

/** Normalize an Iranian mobile to 09xxxxxxxxx, or null if it is not one. */
export function normalizeSmsRecipient(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/[\s\-().]/g, '');
  let n = s;
  if (n.startsWith('+98')) n = `0${n.slice(3)}`;
  else if (n.startsWith('98') && n[2] === '9') n = `0${n.slice(2)}`;
  return /^09\d{9}$/.test(n) ? n : null;
}

/** Always masks; the full number is never returned, even for invalid input. */
export function maskSmsRecipient(raw: unknown): string {
  return maskMobile(normalizeSmsRecipient(raw) ?? String(raw ?? '').trim());
}

const SMS_MAX_LENGTH = 480;

export function renderSmsTemplate(
  template: string,
  vars: Record<string, string | number>,
): { ok: true; body: string } | { ok: false; reason: string } {
  const unresolved = new Set<string>();
  const replaced = String(template ?? '').replace(
    /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g,
    (_match, key: string) => {
      const k = key.trim();
      if (vars && Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null) {
        return String(vars[k]);
      }
      unresolved.add(k);
      return '';
    },
  );
  if (unresolved.size > 0) return { ok: false, reason: `UNRESOLVED:${[...unresolved].join(',')}` };
  const body = replaced.trim();
  if (!body) return { ok: false, reason: 'EMPTY' };
  if (body.length > SMS_MAX_LENGTH) return { ok: false, reason: 'TOO_LONG' };
  return { ok: true, body };
}

function toSafeId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/** Audit details: only non-PII metadata — never a recipient, body or name. */
export function buildSmsAuditDetails(input: {
  universityId?: unknown;
  actorUserId?: unknown;
  role?: unknown;
  providerId?: unknown;
  templateId?: unknown;
  recipientCount?: unknown;
  success?: boolean;
  reason?: string | null;
}): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  const universityId = toSafeId(input.universityId);
  if (universityId != null) details.universityId = universityId;
  const actorUserId = toSafeId(input.actorUserId);
  if (actorUserId != null) details.actorUserId = actorUserId;
  if (typeof input.role === 'string' && input.role.trim()) details.role = input.role.trim();
  if (typeof input.providerId === 'string' && input.providerId.trim()) details.providerId = input.providerId.trim();
  const templateId = toSafeId(input.templateId);
  if (templateId != null) details.templateId = templateId;
  const count = Number(input.recipientCount);
  if (Number.isFinite(count) && count > 0) details.recipientCount = Math.floor(count);
  if (typeof input.success === 'boolean') details.success = input.success;
  if (typeof input.reason === 'string' && input.reason.trim()) details.reason = input.reason.trim();
  return details;
}
