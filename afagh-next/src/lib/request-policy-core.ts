import { toEnDigits } from '@/lib/persian-search';

export type RequestPolicy = {
  windowStartAt: string | null; // ISO string or datetime-local value
  windowEndAt: string | null;
  maxCountPerTerm: number | null;
  maxUnits: number | null;
  firstTermFee: number | null;
  maxSemesters: number | null;
  smsMaxLength: number | null;
  preventDuplicateOpen: boolean;
  prereqProcessCode: string | null;
  isActive: boolean;
};

export const DEFAULT_REQUEST_POLICY: RequestPolicy = {
  windowStartAt: null,
  windowEndAt: null,
  maxCountPerTerm: null,
  maxUnits: null,
  firstTermFee: null,
  maxSemesters: null,
  smsMaxLength: null,
  preventDuplicateOpen: false,
  prereqProcessCode: null,
  isActive: true,
};

/** حداقل شکل ردیف جدول request_policies برای تبدیل به RequestPolicy (بدون وابستگی به DB) */
export type RequestPolicyRowLike = {
  windowStartAt?: Date | string | null;
  windowEndAt?: Date | string | null;
  maxCountPerTerm?: number | null;
  maxUnits?: number | null;
  firstTermFee?: number | null;
  maxSemesters?: number | null;
  smsMaxLength?: number | null;
  preventDuplicateOpen?: number | null;
  prereqProcessCode?: string | null;
  isActive?: number | null;
};

function toIsoOrNull(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function toIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(toEnDigits(String(v)));
  if (!Number.isFinite(n)) return null;
  const i = Math.trunc(n);
  return i;
}

function cleanCode(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toUpperCase();
  return s ? s.slice(0, 50) : null;
}

export function rowToRequestPolicy(row: RequestPolicyRowLike | null | undefined): RequestPolicy {
  if (!row) return { ...DEFAULT_REQUEST_POLICY };
  return {
    windowStartAt: toIsoOrNull(row.windowStartAt),
    windowEndAt: toIsoOrNull(row.windowEndAt),
    maxCountPerTerm: row.maxCountPerTerm ?? null,
    maxUnits: row.maxUnits ?? null,
    firstTermFee: row.firstTermFee ?? null,
    maxSemesters: row.maxSemesters ?? null,
    smsMaxLength: row.smsMaxLength ?? null,
    preventDuplicateOpen: Number(row.preventDuplicateOpen ?? 0) === 1,
    prereqProcessCode: row.prereqProcessCode ? String(row.prereqProcessCode).trim().toUpperCase() : null,
    isActive: Number(row.isActive ?? 1) === 1,
  };
}

export type PolicyValidationResult = {
  ok: boolean;
  errors: string[];
  value: {
    windowStartAt: Date | null;
    windowEndAt: Date | null;
    maxCountPerTerm: number | null;
    maxUnits: number | null;
    firstTermFee: number | null;
    maxSemesters: number | null;
    smsMaxLength: number | null;
    preventDuplicateOpen: number;
    prereqProcessCode: string | null;
    isActive: number;
  };
};

export function validateRequestPolicyInput(input: Partial<Record<keyof RequestPolicy, unknown>>): PolicyValidationResult {
  const errors: string[] = [];

  const windowStartAt = input.windowStartAt ? new Date(toEnDigits(String(input.windowStartAt))) : null;
  const windowEndAt = input.windowEndAt ? new Date(toEnDigits(String(input.windowEndAt))) : null;
  if (windowStartAt && Number.isNaN(windowStartAt.getTime())) errors.push('تاریخ شروع بازه زمانی نامعتبر است.');
  if (windowEndAt && Number.isNaN(windowEndAt.getTime())) errors.push('تاریخ پایان بازه زمانی نامعتبر است.');
  if (windowStartAt && windowEndAt && !Number.isNaN(windowStartAt.getTime()) && !Number.isNaN(windowEndAt.getTime()) && windowStartAt > windowEndAt) {
    errors.push('تاریخ شروع بازه نمی‌تواند بعد از تاریخ پایان باشد.');
  }

  const nonNegativeInt = (name: string, raw: unknown): number | null => {
    const v = toIntOrNull(raw);
    if (raw === null || raw === undefined || raw === '') return null;
    if (v === null || v < 0) { errors.push(`${name} باید عدد صحیح نامنفی باشد.`); return null; }
    return v;
  };
  const positiveInt = (name: string, raw: unknown): number | null => {
    const v = toIntOrNull(raw);
    if (raw === null || raw === undefined || raw === '') return null;
    if (v === null || v <= 0) { errors.push(`${name} باید عدد صحیح بزرگ‌تر از صفر باشد.`); return null; }
    return v;
  };

  const maxCountPerTerm = positiveInt('سقف تعداد در هر ترم', input.maxCountPerTerm);
  const maxUnits = positiveInt('سقف واحد', input.maxUnits);
  const firstTermFee = nonNegativeInt('هزینه ترم اول', input.firstTermFee);
  const maxSemesters = positiveInt('حداکثر نیمسال', input.maxSemesters);
  const smsMaxLength = positiveInt('حداکثر طول پیامک', input.smsMaxLength);
  const prereqProcessCode = cleanCode(input.prereqProcessCode);
  if (prereqProcessCode && !/^[A-Z0-9_]+$/.test(prereqProcessCode)) {
    errors.push('کد فرآیند پیش‌نیاز فقط باید شامل حروف انگلیسی، عدد و زیرخط باشد.');
  }

  const preventDuplicateOpen = input.preventDuplicateOpen === true || input.preventDuplicateOpen === 1 || input.preventDuplicateOpen === '1' || input.preventDuplicateOpen === 'true' ? 1 : 0;
  const isActive = input.isActive === false || input.isActive === 0 || input.isActive === '0' || input.isActive === 'false' ? 0 : 1;

  return {
    ok: errors.length === 0,
    errors,
    value: {
      windowStartAt: windowStartAt && !Number.isNaN(windowStartAt.getTime()) ? windowStartAt : null,
      windowEndAt: windowEndAt && !Number.isNaN(windowEndAt.getTime()) ? windowEndAt : null,
      maxCountPerTerm,
      maxUnits,
      firstTermFee,
      maxSemesters,
      smsMaxLength,
      preventDuplicateOpen,
      prereqProcessCode,
      isActive,
    },
  };
}

/** کلیدهای احتمالی تعداد واحد در فرم‌های درخواست */
const UNIT_KEYS = ['requestedUnits', 'units', 'unitCount', 'sourceUnits', 'remainingUnits'] as const;
/** کلیدهای احتمالی متن پیام/توضیح در فرم‌های درخواست */
const MESSAGE_KEYS = ['requestText', 'message', 'description', 'reason', 'dropReason', 'note', 'purpose', 'abstractText'] as const;

/** استخراج تعداد واحد درخواستی از دادهٔ فرم (اگر فیلد مرتبطی وجود داشته باشد) */
export function extractRequestedUnits(formData: Record<string, unknown> | null | undefined): number | null {
  if (!formData) return null;
  for (const key of UNIT_KEYS) {
    const raw = formData[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const cleaned = toEnDigits(String(raw)).replace(/[^\d.-]/g, '');
    if (!cleaned) continue;
    const n = Number(cleaned);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

/** طول متن پیام/توضیح درخواست از دادهٔ فرم (اگر فیلد مرتبطی وجود داشته باشد) */
export function extractMessageLength(formData: Record<string, unknown> | null | undefined): number | null {
  if (!formData) return null;
  for (const key of MESSAGE_KEYS) {
    const raw = formData[key];
    if (raw === null || raw === undefined) continue;
    const s = String(raw).trim();
    if (s) return s.length;
  }
  return null;
}
