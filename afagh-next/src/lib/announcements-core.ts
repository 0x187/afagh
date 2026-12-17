/**
 * منطق خالص «اعلان‌های زمان‌بندی‌شده» (P1-06) — بدون وابستگی به DB/Next.
 */

export type AnnouncementAudience = 'ALL' | 'STUDENT' | 'PROFESSOR';

export const ANNOUNCEMENT_AUDIENCES: { value: AnnouncementAudience; label: string }[] = [
  { value: 'ALL', label: 'همه (دانشجو و استاد)' },
  { value: 'STUDENT', label: 'دانشجویان' },
  { value: 'PROFESSOR', label: 'اساتید' },
];

export const ANNOUNCEMENT_TITLE_MAX = 200;
export const ANNOUNCEMENT_BODY_MAX = 5000;

export type AnnouncementInput = {
  title?: unknown;
  body?: unknown;
  audience?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  isActive?: unknown;
};

export type AnnouncementValue = {
  title: string;
  body: string;
  audience: AnnouncementAudience;
  startsAt: Date;
  endsAt: Date;
  isActive: number;
};

export type AnnouncementValidationResult = {
  ok: boolean;
  errors: string[];
  value: AnnouncementValue | null;
};

export type AnnouncementRowLike = {
  id: number;
  universityId: number | null;
  title: string | null;
  body: string | null;
  audience: string | null;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  isActive: number | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
};

export type AnnouncementDto = {
  id: number;
  universityId: number | null;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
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

function normalizeAudience(v: unknown): AnnouncementAudience | null {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'ALL' || s === 'STUDENT' || s === 'PROFESSOR') return s;
  return null;
}

export function validateAnnouncementInput(input: AnnouncementInput): AnnouncementValidationResult {
  const errors: string[] = [];

  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').trim();
  if (!title) errors.push('عنوان اعلان الزامی است.');
  else if (title.length > ANNOUNCEMENT_TITLE_MAX) errors.push(`عنوان نباید بیش از ${ANNOUNCEMENT_TITLE_MAX} کاراکتر باشد.`);
  if (!body) errors.push('متن اعلان الزامی است.');
  else if (body.length > ANNOUNCEMENT_BODY_MAX) errors.push(`متن اعلان نباید بیش از ${ANNOUNCEMENT_BODY_MAX} کاراکتر باشد.`);

  const audience = normalizeAudience(input.audience ?? 'ALL');
  if (!audience) errors.push('مخاطب اعلان نامعتبر است.');

  const startsAt = toDateOrNull(input.startsAt);
  const endsAt = toDateOrNull(input.endsAt);
  if (!startsAt) errors.push('زمان شروع نامعتبر است.');
  if (!endsAt) errors.push('زمان پایان نامعتبر است.');
  if (startsAt && endsAt && startsAt >= endsAt) errors.push('زمان پایان باید بعد از زمان شروع باشد.');

  const isActive =
    input.isActive === false || input.isActive === 0 || input.isActive === '0' || input.isActive === 'false' ? 0 : 1;

  if (errors.length > 0 || !audience || !startsAt || !endsAt) {
    return { ok: false, errors, value: null };
  }

  return {
    ok: true,
    errors: [],
    value: { title, body, audience, startsAt, endsAt, isActive },
  };
}

export function rowToAnnouncementDto(row: AnnouncementRowLike): AnnouncementDto {
  return {
    id: row.id,
    universityId: row.universityId ?? null,
    title: row.title ?? '',
    body: row.body ?? '',
    audience: normalizeAudience(row.audience) ?? 'ALL',
    startsAt: toIsoOrNull(row.startsAt),
    endsAt: toIsoOrNull(row.endsAt),
    isActive: Number(row.isActive ?? 0) === 1,
    createdAt: toIsoOrNull(row.createdAt),
    updatedAt: toIsoOrNull(row.updatedAt),
  };
}

/** آیا اعلان در لحظهٔ now برای مخاطب مشخص فعال/قابل نمایش است؟ */
export function isAnnouncementVisible(
  row: Pick<AnnouncementRowLike, 'isActive' | 'audience' | 'startsAt' | 'endsAt'>,
  audience: 'STUDENT' | 'PROFESSOR',
  now: Date = new Date()
): boolean {
  if (Number(row.isActive ?? 0) !== 1) return false;
  const aud = normalizeAudience(row.audience) ?? 'ALL';
  if (aud !== 'ALL' && aud !== audience) return false;
  const start = toDateOrNull(row.startsAt);
  const end = toDateOrNull(row.endsAt);
  if (!start || !end) return false;
  return now >= start && now <= end;
}
