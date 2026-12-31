/**
 * ابزارهای مشترک اعتبارسنجی ورودی برای Route Handlers (zod).
 *
 * اهداف:
 *  - خطای نحو JSON (SyntaxError)، بدنهٔ خالیِ غیرمنتظره یا نوع‌های نادرست هرگز به استثنای
 *    مدیریت‌نشده (HTTP 500) تبدیل نشود؛ پاسخ همیشه ۴۰۰ با شکل یکسان و پیام فارسی امن است.
 *  - هیچ stack trace، مقدار خام کاربر یا جزئیات داخلی DB در `issues` لو نرود و تعداد خطاها سقف دارد.
 *  - این ماژول هیچ وابستگی به DB، Redis، auth یا `server-only` ندارد تا هم در runtime مسیرهای Next
 *    و هم در تست‌های واحد با `Request` استاندارد امن اجرا شود.
 *
 * الگوی استفاده در Route Handler:
 * ```ts
 * const parsed = await parseJsonBody(req, mySchema, { allowEmptyBody: true });
 * if (!parsed.ok) return parsed.response;
 * const data = parsed.data; // strongly-typed
 * ```
 *
 * یا برای مسیرهای ساده با `withValidatedJson`:
 * ```ts
 * export const POST = withValidatedJson(mySchema, async (req, data) => {
 *   // data از قبل اعتبارسنجی شده است
 *   return NextResponse.json({ ok: true });
 * });
 * ```
 */
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError, z, type ZodType } from 'zod';

export const INVALID_INPUT_CODE = 'INVALID_INPUT' as const;

/**
 * گارد پایهٔ شیء JSON: فقط شیءٔplain (رکورد) می‌پذیرد و `null`، آرایه و مقادیر
 * ابتدایی را رد می‌کند تا مسیرهای polymorphic به‌جای ۵۰۰ TypeError، ۴۰۰ تمیز بدهند.
 * برای handlerهایی که خودشان اعتبارسنجی اختصاصی دارند کافی است.
 */
export const jsonObjectSchema = z.record(z.string(), z.unknown());
export const DEFAULT_MAX_ISSUES = 10;
export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // ۱ مگابایت
export const DEFAULT_MAX_QUERY_PARAMS = 200;
export const DEFAULT_MAX_QUERY_CHARS = 32_768;
export const DEFAULT_MAX_QUERY_VALUE_CHARS = 8_192;

export type ValidationIssue = { path: string; message: string };

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

export interface JsonBodyParseOptions {
  /** سقف حجم بدنه به بایت (پیش‌فرض ۱ مگابایت) */
  maxBytes?: number;
  /**
   * اگر بدنه خالی یا فقط فضای خالی باشد به‌جای خطا، شیء `{}` به schema داده می‌شود.
   * برای کرون‌هایی که بدون بدنه POST می‌کنند و سکیماهای all-optional مناسب است.
   */
  allowEmptyBody?: boolean;
  /**
   * حالت کلیدهای ناشناخته در ZodObject:
   *  - `'strip'` (پیش‌فرض zod): حذف کلیدهای اضافی
   *  - `'passthrough'`: عبور کلیدهای اضافی (برای handlerهایی که body را verbatim پاس می‌دهند)
   *  - `'strict'`: رد درخواست در صورت وجود کلید ناشناخته
   * اگر تعیین نشود رفتار پیش‌فرض خود schema حفظ می‌شود.
   */
  unknownKeys?: 'strip' | 'passthrough' | 'strict';
  /** میانبر برای `unknownKeys: 'strict'` (فقط روی ZodObject اعمال می‌شود) */
  strict?: boolean;
  /** پیام فارسی دلخواه سطح‌بالا برای خطای ۴۰۰ */
  message?: string;
  /**
   * متن خام بدنه وقتی قبلاً خوانده شده است (مثلاً برای هش SEB یا امضای وب‌هوک) تا
   * دوباره مصرف نشود و خطای «Body is unusable» رخ ندهد.
   */
  rawText?: string;
}

export interface QueryParseOptions {
  /**
   * نحوهٔ تبدیل کلیدهای تکراری در query string:
   *  - `'array'` (پیش‌فرض): `['a', 'b']` — امن در برابر ساختار غیرمنتظره؛ با schema هماهنگ کنید
   *  - `'first'`: اولین مقدار (مطابق رفتار `searchParams.get()`)
   *  - `'last'`: آخرین مقدار
   */
  repeated?: 'array' | 'first' | 'last';
  maxParams?: number;
  maxTotalChars?: number;
  maxValueChars?: number;
  unknownKeys?: 'strip' | 'passthrough' | 'strict';
  strict?: boolean;
  message?: string;
}

const MAX_PATH_CHARS = 160;
const MAX_CUSTOM_MESSAGE_CHARS = 200;

/** نگاشت کد خطای zod به پیام فارسی کوتاه و ایمن (بدون بازگرداندن مقدار ورودی کاربر). */
function safeIssueMessage(issue: ZodError['issues'][number]): string {
  if (issue.code === 'custom') {
    const m = typeof issue.message === 'string' ? issue.message : '';
    // پیام‌های سفارشی schema که کوتاه و یک‌خطی و فارسی/امن هستند پذیرفته می‌شوند
    if (m.length > 0 && m.length <= MAX_CUSTOM_MESSAGE_CHARS && !m.includes('\n') && !m.includes('    at ')) {
      return m;
    }
  }
  switch (issue.code) {
    case 'invalid_type':
      return 'نوع مقدار ورودی معتبر نیست.';
    case 'too_small':
      return 'مقدار ورودی کمتر از حد مجاز است یا خالی است.';
    case 'too_big':
      return 'مقدار ورودی بیشتر از حد مجاز است.';
    case 'invalid_format':
      return 'قالب مقدار ورودی معتبر نیست.';
    case 'not_multiple_of':
      return 'مقدار ورودی مضرب مجاز نیست.';
    case 'unrecognized_keys':
      return 'فیلدهای ناشناخته‌ای در درخواست وجود دارد.';
    case 'invalid_union':
    case 'invalid_value':
      return 'مقدار ورودی در فهرست مقادیر مجاز نیست.';
    case 'invalid_key':
    case 'invalid_element':
      return 'کلید یا عنصر ورودی معتبر نیست.';
    default:
      return 'مقدار ورودی معتبر نیست.';
  }
}

function formatIssuePath(path: readonly PropertyKey[]): string {
  const parts: string[] = [];
  for (const seg of path) {
    if (typeof seg === 'symbol') continue;
    parts.push(String(seg).replace(/[^\w\[\]\-.]/g, '').slice(0, 60));
  }
  return parts.join('.').slice(0, MAX_PATH_CHARS);
}

/**
 * تبدیل ZodError به فهرست خطاهای کوتاه، فارسی و سقف‌دار (پیش‌فرض حداکثر ۱۰ مورد).
 * فقط همان `maxIssues` مورد اول فرمت می‌شود تا payload خرابِ بزرگ حجم پاسخ را بمب‌گذاری نکند.
 */
export function formatZodIssues(err: ZodError, maxIssues: number = DEFAULT_MAX_ISSUES): ValidationIssue[] {
  const limit = Math.max(0, Math.min(maxIssues, 50));
  return err.issues.slice(0, limit).map((issue) => ({
    path: formatIssuePath(issue.path),
    message: safeIssueMessage(issue),
  }));
}

function invalidResponse(
  issues: ValidationIssue[],
  message = 'داده‌های ارسالی معتبر نیستند.',
): NextResponse {
  return NextResponse.json(
    { ok: false, error: message, code: INVALID_INPUT_CODE, issues },
    { status: 400 },
  );
}

/**
 * خواندن بدنهٔ خام با سقف سخت بایت — پیش از بارگذاری کل بدنه در حافظه.
 *
 * هم هدر `Content-Length` را پیش از خواندن بررسی می‌کند و هم جریان را چانک‌به‌چانک
 * می‌خواند؛ به‌محض عبور از سقف (حتی با حذف/دروغِ Content-Length و chunked) خواندن
 * را متوقف و جریان را لغو می‌کند.
 */
export async function readBodyWithLimit(
  req: Request | NextRequest,
  maxBytes: number,
): Promise<{ ok: true; buffer: Buffer } | { ok: false; status: 413; error: string }> {
  const tooLarge = () => ({
    ok: false as const,
    status: 413 as const,
    error: 'حجم درخواست بیش از حد مجاز است.',
  });
  const contentLength = Number(req.headers?.get?.('content-length') ?? '');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return tooLarge();

  const body = (req as Request).body;
  if (!body) return { ok: true, buffer: Buffer.alloc(0) };

  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return tooLarge();
        }
        chunks.push(Buffer.from(value));
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { ok: true, buffer: Buffer.concat(chunks, total) };
}

function applyObjectMode<TSchema extends ZodType>(
  schema: TSchema,
  opts?: { unknownKeys?: 'strip' | 'passthrough' | 'strict'; strict?: boolean },
): TSchema {
  const mode = opts?.strict ? 'strict' : opts?.unknownKeys;
  if (!mode) return schema;
  const s = schema as unknown as {
    strict?: () => TSchema;
    strip?: () => TSchema;
    loose?: () => TSchema;
  };
  try {
    if (mode === 'strict' && typeof s.strict === 'function') return s.strict();
    if (mode === 'strip' && typeof s.strip === 'function') return s.strip();
    if (mode === 'passthrough' && typeof s.loose === 'function') return s.loose();
  } catch { /* schema غیر ZodObject است — بدون تغییر */ }
  return schema;
}

/**
 * خواندن و اعتبارسنجی بدنهٔ JSON درخواست با schema زود.
 *
 * - JSON خراب (`SyntaxError`) و بدنهٔ خالی (مگر `allowEmptyBody`) → ۴۰۰ `INVALID_INPUT`.
 * - عدم تطابق schema → ۴۰۰ با `issues` سقف‌دار و فارسی و بدون افشای stack/mقدار خام.
 * - `rawText` برای مسیرهایی که قبلاً `await req.text()` کرده‌اند (مثل بررسی امضای SEB).
 */
export async function parseJsonBody<S extends ZodType>(
  req: Request | NextRequest,
  schema: S,
  opts: JsonBodyParseOptions = {},
): Promise<ParseResult<z.output<S>>> {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BODY_BYTES;
  const message = opts.message ?? 'داده‌های ارسالی معتبر نیستند.';

  // کنترل اولیه از روی هدر Content-Length قبل از خواندن کل بدنه
  const contentLength = Number(req.headers?.get?.('content-length') ?? '');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      response: invalidResponse([], 'حجم درخواست بیش از حد مجاز است.'),
    };
  }

  let raw: string;
  try {
    raw = opts.rawText !== undefined ? opts.rawText : await req.text();
  } catch {
    return {
      ok: false,
      response: invalidResponse([], 'خواندن بدنهٔ درخواست ممکن نشد.'),
    };
  }

  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    return {
      ok: false,
      response: invalidResponse([], 'حجم درخواست بیش از حد مجاز است.'),
    };
  }

  let candidate: unknown;
  if (raw.trim().length === 0) {
    if (opts.allowEmptyBody) {
      candidate = {};
    } else {
      return {
        ok: false,
        response: invalidResponse([], 'بدنهٔ درخواست خالی یا نامعتبر است.'),
      };
    }
  } else {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        response: invalidResponse([], 'قالب JSON درخواست معتبر نیست.'),
      };
    }
  }

  const effectiveSchema = applyObjectMode(schema, opts);
  const result = effectiveSchema.safeParse(candidate);
  if (!result.success) {
    return {
      ok: false,
      response: invalidResponse(formatZodIssues(result.error), message),
    };
  }
  return { ok: true, data: result.data as z.output<S> };
}

export type SearchParamsInput =
  | URL
  | string
  | URLSearchParams
  | Pick<NextRequest, 'nextUrl' | 'url'>;

function resolveSearchParams(input: SearchParamsInput): { params: URLSearchParams; rawLength: number } | null {
  if (input instanceof URLSearchParams) {
    return { params: input, rawLength: input.toString().length };
  }
  if (input instanceof URL) {
    return { params: input.searchParams, rawLength: input.search.length };
  }
  if (typeof input === 'string') {
    if (/^https?:\/\//i.test(input)) {
      try {
        const u = new URL(input);
        return { params: u.searchParams, rawLength: u.search.length };
      } catch {
        return null;
      }
    }
    return { params: new URLSearchParams(input.startsWith('?') ? input.slice(1) : input), rawLength: input.length };
  }
  if (input && typeof input === 'object') {
    const anyInput = input as { nextUrl?: { searchParams?: URLSearchParams }; url?: string };
    if (anyInput.nextUrl?.searchParams) {
      return { params: anyInput.nextUrl.searchParams, rawLength: anyInput.nextUrl.searchParams.toString().length };
    }
    if (typeof anyInput.url === 'string') return resolveSearchParams(anyInput.url);
  }
  return null;
}

/**
 * تبدیل query string (از URL، رشته، URLSearchParams یا NextRequest) به رکورد و اعتبارسنجی با schema.
 *
 * - کلیدهای تکراری طبق `opts.repeated` مدیریت می‌شوند (پیش‌فرض آرایه).
 * - سقف تعداد پارامترها، طول کل query و طول هر مقدار قبل از schema اعمال می‌شود تا DoS محدود بماند.
 * - کلیدهای خطرناک `__proto__` و `constructor` و `prototype` برای جلوگیری از prototype pollution رد می‌شوند.
 */
export function parseQueryParams<S extends ZodType>(
  input: SearchParamsInput,
  schema: S,
  opts: QueryParseOptions = {},
): ParseResult<z.output<S>> {
  const message = opts.message ?? 'پارامترهای درخواست معتبر نیستند.';
  const resolved = resolveSearchParams(input);
  if (!resolved) {
    return { ok: false, response: invalidResponse([], message) };
  }
  const maxTotalChars = opts.maxTotalChars ?? DEFAULT_MAX_QUERY_CHARS;
  if (resolved.rawLength > maxTotalChars) {
    return {
      ok: false,
      response: invalidResponse([], 'پارامترهای درخواست بیش از حد طولانی هستند.'),
    };
  }

  const maxParams = opts.maxParams ?? DEFAULT_MAX_QUERY_PARAMS;
  const maxValueChars = opts.maxValueChars ?? DEFAULT_MAX_QUERY_VALUE_CHARS;
  const repeated = opts.repeated ?? 'array';
  const keys = new Set<string>();
  const record: Record<string, string | string[]> = {};
  let valueTooLong = false;

  for (const [rawKey, value] of resolved.params.entries()) {
    if (rawKey === '__proto__' || rawKey === 'prototype' || rawKey === 'constructor') continue;
    if (value.length > maxValueChars) valueTooLong = true;
    if (!keys.has(rawKey)) {
      keys.add(rawKey);
      if (keys.size > maxParams) {
        return {
          ok: false,
          response: invalidResponse([], 'تعداد پارامترهای درخواست بیش از حد مجاز است.'),
        };
      }
      record[rawKey] = value;
    } else if (repeated === 'array') {
      const prev = record[rawKey];
      if (Array.isArray(prev)) prev.push(value);
      else record[rawKey] = [String(prev), value];
    } else if (repeated === 'last') {
      record[rawKey] = value;
    }
    // repeated === 'first': اولین مقدار حفظ می‌شود
  }

  if (valueTooLong) {
    return {
      ok: false,
      response: invalidResponse([], 'مقدار یکی از پارامترها بیش از حد مجاز طولانی است.'),
    };
  }

  const effectiveSchema = applyObjectMode(schema, opts);
  const result = effectiveSchema.safeParse(record);
  if (!result.success) {
    return { ok: false, response: invalidResponse(formatZodIssues(result.error), message) };
  }
  return { ok: true, data: result.data as z.output<S> };
}

/**
 * Higher-order wrapper برای Route Handlers با بدنهٔ JSON.
 * قبل از رسیدن به handler، JSON خراب یا schema نامعتبر با ۴۰۰ یکسان پاسخ داده می‌شود.
 */
export function withValidatedJson<S extends ZodType, TContext = unknown>(
  schema: S,
  handler: (req: Request | NextRequest, data: z.output<S>, ctx: TContext) => Response | Promise<Response>,
  opts: JsonBodyParseOptions = {},
): (req: Request | NextRequest, ctx: TContext) => Promise<Response> {
  return async (req, ctx) => {
    const parsed = await parseJsonBody(req, schema, opts);
    if (!parsed.ok) return parsed.response;
    return handler(req, parsed.data, ctx);
  };
}
