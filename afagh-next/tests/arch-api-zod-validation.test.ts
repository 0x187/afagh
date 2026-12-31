/**
 * ════════════════════════════════════════════════════════════════════════
 *  تست قرارداد اعتبارسنجی ورودی Route Handlers (zod)
 *
 *  اجرا: npx tsx tests/arch-api-zod-validation.test.ts
 *
 *  هدف: اطمینان از اینکه JSON خراب، بدنهٔ خالیِ غیرمنتظره، نوع نادرست و
 *  query نامعتبر هرگز به ۵۰۰ / stack trace / نشت مقدار خام کاربر منجر نشوند
 *  و همیشه ۴۰0 ساختاریافتهٔ `{ ok:false, code:'INVALID_INPUT' }` برگردانند.
 *  بدون نیاز به DB/Redis؛ `process.exit` صریح از آویختن سوکت ioredis جلوگیری می‌کند.
 * ════════════════════════════════════════════════════════════════════════
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import {
  DEFAULT_MAX_ISSUES,
  INVALID_INPUT_CODE,
  formatZodIssues,
  jsonObjectSchema,
  parseJsonBody,
  parseQueryParams,
  withValidatedJson,
} from '../src/lib/api-validation.ts';

// همان الگوی tests/enroll-gate-contracts.test.ts: خنثی کردن گارد server-only بیرون از Next
const requireCjs = createRequire(import.meta.url);
const serverOnlyId = requireCjs.resolve('server-only');
(requireCjs as any).cache[serverOnlyId] = {
  id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {}, children: [], paths: [],
};

let pass = 0;
let fail = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.error('  ✗ ' + msg); }
};

const reqJson = (body: string | null, opts: { headers?: Record<string, string> } = {}): Request =>
  new Request('https://afagh.test/api/check', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
    body: body === null ? undefined : body,
  });

async function expectInvalid(res: Response, label: string) {
  ok(res.status === 400, `${label}: وضعیت ۴۰۰ است`);
  const json = await res.json() as Record<string, unknown>;
  ok(json.ok === false && json.code === INVALID_INPUT_CODE, `${label}: کد INVALID_INPUT است`);
  ok(typeof json.error === 'string' && json.error.length > 0, `${label}: پیام فارسی دارد`);
  const text = JSON.stringify(json);
  ok(!/at\s+\S+\s*\(|node:internal|\.ts:\d+:\d+|ECONNREFUSED|password|DATABASE_URL/i.test(text),
    `${label}: بدون stack / جزئیات داخلی`);
  return json;
}

async function main() {
  console.log('\n— ۱) ساختار ماژول api-validation —');
  {
    const src = readFileSync(fileURLToPath(new URL('../src/lib/api-validation.ts', import.meta.url)), 'utf8');
    ok(!/server-only|ioredis|@\/db|drizzle-orm|node:crypto/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')),
      'به server-only / DB / Redis وابسته نیست');
    ok(/export async function parseJsonBody/.test(src), 'parseJsonBody صادر شده است');
    ok(/export function parseQueryParams/.test(src), 'parseQueryParams صادر شده است');
    ok(/export function withValidatedJson/.test(src), 'withValidatedJson صادر شده است');
    ok(DEFAULT_MAX_ISSUES <= 10, 'سقف تعداد issues <= 10 است');
  }

  console.log('\n— ۲) parseJsonBody: بدنهٔ معتبر —');
  {
    const schema = z.object({ name: z.string().min(1), count: z.coerce.number().int().positive() });
    const p = await parseJsonBody(reqJson('{"name":"آزمون","count":3}'), schema);
    ok(p.ok && p.data.name === 'آزمون' && p.data.count === 3, 'شیء معتبر پذیرفته و تبدیل می‌شود');
    const p2 = await parseJsonBody(reqJson('{"name":"آزمون","count":1,"extra":true}'), schema);
    ok(p2.ok, 'کلید اضافهٔ ناشناخته به‌طور پیش‌فرض حذف می‌شود (strip)');
    const p3 = await parseJsonBody(reqJson('{"name":"آزمون","count":1,"extra":true}'), schema, { strict: true });
    ok(!p3.ok && "response" in p3 && p3.response.status === 400, 'strict=true کلید ناشناخته را رد می‌کند');
    const p4 = await parseJsonBody(reqJson('{"name":"آزمون","count":1,"extra":true}'), schema, { unknownKeys: 'passthrough' });
    ok(p4.ok && (p4.data as Record<string, unknown>).extra === true, 'passthrough کلید اضافه را نگه می‌دارد');
  }

  console.log('\n— ۳) parseJsonBody: JSON خراب و بدنهٔ خالی —');
  {
    const schema = z.object({ a: z.number() });
    const p = await parseJsonBody(reqJson('{bad json'), schema);
    ok(!p.ok, 'JSON خراب رد می‌شود');
    if (p.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    const j = await expectInvalid(p.response, 'JSON خراب');
    ok(Array.isArray(j.issues), 'issues آرایه است');

    const pEmpty = await parseJsonBody(reqJson(''), schema);
    ok(!pEmpty.ok, 'بدنهٔ خالی بدون allowEmptyBody رد می‌شود');
    if (pEmpty.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    await expectInvalid(pEmpty.response, 'بدنهٔ خالی');

    const pBlank = await parseJsonBody(reqJson('   \n '), schema);
    ok(!pBlank.ok, 'بدنهٔ فقط فضای خالی رد می‌شود');

    const optSchema = z.object({ a: z.number().optional() });
    const pAllowed = await parseJsonBody(reqJson(''), optSchema, { allowEmptyBody: true });
    ok(pAllowed.ok && Object.keys(pAllowed.data).length === 0, 'allowEmptyBody=true بدنهٔ خالی را {} می‌دهد');

    const pNull = await parseJsonBody(reqJson('null'), jsonObjectSchema);
    ok(!pNull.ok, 'null توسط گارد پایه رد می‌شود');
    if (pNull.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    await expectInvalid(pNull.response, 'null');
    for (const raw of ['[]', '"str"', '42', 'true']) {
      const pr = await parseJsonBody(reqJson(raw), jsonObjectSchema);
      ok(!pr.ok && "response" in pr && pr.response.status === 400, `گارد پایه ${raw} را با ۴۰۰ رد می‌کند`);
    }
  }

  console.log('\n— ۴) parseJsonBody: عدم تطابق schema، سقف issues و عدم نشت —');
  {
    const schema = z.object(Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`field_${i}`, z.number()]),
    ));
    const bad = JSON.stringify(Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`field_${i}`, 'SECRET_LEAK_TOKEN']),
    ));
    const p = await parseJsonBody(reqJson(bad), schema);
    ok(!p.ok, 'schema نامعتبر رد می‌شود');
    if (p.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    const j = await expectInvalid(p.response, 'schema نامعتبر');
    const issues = j.issues as { path: string; message: string }[];
    ok(Array.isArray(issues) && issues.length > 0 && issues.length <= DEFAULT_MAX_ISSUES,
      `تعداد issues سقف‌دار است (${issues.length} <= ${DEFAULT_MAX_ISSUES})`);
    ok(!JSON.stringify(j).includes('SECRET_LEAK_TOKEN'), 'مقدار خام کاربر در پاسخ لو نمی‌رود');
    ok(issues.every((it) => typeof it.path === 'string' && typeof it.message === 'string'
      && !/SECRET_LEAK_TOKEN|\bat\b/.test(it.message)), 'هر issue کوتاه و فارسی/ایمن است');

    // formatZodIssues مستقیم با پیام سفارشی حاوی stack
    const err = new ZodError([
      { code: 'custom', path: ['x'], message: 'Error: boom\n    at internalFn (/app/secret.ts:1:1)' },
      { code: 'invalid_type', path: ['y'], expected: 'number', input: 'string', message: 'bad' },
    ]);
    const formatted = formatZodIssues(err);
    ok(formatted.length === 2 && !formatted[0].message.includes('at internalFn'),
      'پیام سفارشی حاوی stack پاک‌سازی می‌شود');
    ok(formatted[1].message === 'نوع مقدار ورودی معتبر نیست.', 'کد خطا به پیام فارسی نگاشت می‌شود');
  }

  console.log('\n— ۵) parseJsonBody: سقف حجم و rawText —');
  {
    const schema = jsonObjectSchema;
    const pLen = await parseJsonBody(reqJson('{"a":1}', { headers: { 'content-length': '99999999' } }), schema, { maxBytes: 100 });
    ok(!pLen.ok, 'Content-Length بیش از سقف رد می‌شود');
    if (pLen.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    await expectInvalid(pLen.response, 'Content-Length');

    const pBody = await parseJsonBody(reqJson('{"a":"' + 'x'.repeat(300) + '"}'), schema, { maxBytes: 100 });
    ok(!pBody.ok, 'حجم واقعی بدنه بیش از سقف رد می‌شود');
    if (pBody.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    await expectInvalid(pBody.response, 'حجم بدنه');

    const original = reqJson('{"a":1}');
    const raw = await original.text();
    const pRaw = await parseJsonBody(original, z.object({ a: z.number() }), { rawText: raw });
    ok(pRaw.ok && pRaw.data.a === 1, 'rawText بدون خواندن دوبارهٔ بدنه کار می‌کند');
  }

  console.log('\n— ۶) withValidatedJson —');
  {
    const handler = withValidatedJson(z.object({ id: z.coerce.number().int().positive() }),
      async (_req, data) => Response.json({ ok: true, id: data.id }));
    const good = await handler(reqJson('{"id":"7"}'), undefined);
    ok(good.status === 200 && (await good.json()).id === 7, 'handler با دادهٔ معتبر فراخوانی می‌شود');
    const bad = await handler(reqJson('{oops'), undefined);
    await expectInvalid(bad, 'withValidatedJson');
  }

  console.log('\n— ۷) parseQueryParams —');
  {
    const schema = z.object({ termId: z.coerce.number().int().positive().optional(), q: z.string().max(20).optional() });
    const good = await parseQueryParams('https://afagh.test/api/x?termId=12&q=hello', schema);
    ok(good.ok && good.data.termId === 12 && good.data.q === 'hello', 'URL معتبر و coerce پارامترها');

    const qp = new URLSearchParams('termId=3');
    const good2 = parseQueryParams(qp, schema);
    ok(good2.ok && good2.data.termId === 3, 'URLSearchParams پذیرفته می‌شود');

    const good3 = parseQueryParams({ url: 'https://afagh.test/x?termId=5', nextUrl: new URL('https://afagh.test/x?termId=5') } as any, schema);
    ok(good3.ok && good3.data.termId === 5, 'NextRequest-like پذیرفته می‌شود');

    const bad = parseQueryParams('https://afagh.test/api/x?termId=-4', schema);
    ok(!bad.ok, 'پارامتر نامعتبر رد می‌شود');
    if (bad.ok) throw new Error("انتظار پاسخ نامعتبر بود");
    await expectInvalid(bad.response, 'query نامعتبر');

    const repeated = parseQueryParams('a=1&a=2&a=3', z.object({ a: z.array(z.string()) }));
    ok(repeated.ok && Array.isArray(repeated.data.a) && repeated.data.a.length === 3,
      'پارامتر تکراری پیش‌فرض آرایه است');
    const first = parseQueryParams('a=1&a=2', z.object({ a: z.string() }), { repeated: 'first' });
    ok(first.ok && first.data.a === '1', 'repeated=first اولین مقدار را می‌گیرد');
    const last = parseQueryParams('a=1&a=2', z.object({ a: z.string() }), { repeated: 'last' });
    ok(last.ok && last.data.a === '2', 'repeated=last آخرین مقدار را می‌گیرد');

    const tooMany = parseQueryParams('a=1&b=2&c=3', jsonObjectSchema, { maxParams: 2 });
    ok(!tooMany.ok && "response" in tooMany && tooMany.response.status === 400, 'maxParams اعمال می‌شود');
    const tooLong = parseQueryParams('a=' + 'x'.repeat(50), jsonObjectSchema, { maxValueChars: 10 });
    ok(!tooLong.ok && "response" in tooLong && tooLong.response.status === 400, 'maxValueChars اعمال می‌شود');
    const tooChars = parseQueryParams('a=' + 'x'.repeat(50), jsonObjectSchema, { maxTotalChars: 10 });
    ok(!tooChars.ok && "response" in tooChars && tooChars.response.status === 400, 'maxTotalChars اعمال می‌شود');

    const polluted = parseQueryParams('__proto__=x&constructor=y&prototype=z&ok=1', z.object({ ok: z.string() }));
    ok(polluted.ok && polluted.data.ok === '1', 'کلیدهای prototype pollution نادیده گرفته می‌شوند');

    const strictQ = parseQueryParams('a=1&extra=2', z.object({ a: z.string() }), { strict: true });
    ok(!strictQ.ok && "response" in strictQ && strictQ.response.status === 400, 'strict=true در query کلید اضافه را رد می‌کند');
  }

  console.log('\n— ۸) اسکیماهای مسیرهای کلیدی (واردات پویا پس از استاب) —');
  {
    const bi = await import('../src/app/api/cron/bi-refresh/route.ts');
    const okBi = bi.biRefreshQuerySchema.safeParse({});
    ok(okBi.success && okBi.data.termId === undefined, 'bi-refresh بدون termId معتبر است (POST بدون query)');
    ok(bi.biRefreshQuerySchema.safeParse({ termId: '42' }).success, 'bi-refresh termId عددی رشته‌ای را می‌پذیرد');
    ok(!bi.biRefreshQuerySchema.safeParse({ termId: 'abc' }).success, 'bi-refresh termId نامعتبر را رد می‌کند');
    ok(!bi.biRefreshQuerySchema.safeParse({ termId: '-1' }).success, 'bi-refresh termId منفی را رد می‌کند');
    const qBad = parseQueryParams('termId=oops', bi.biRefreshQuerySchema, { repeated: 'last' });
    ok(!qBad.ok && "response" in qBad && qBad.response.status === 400, 'bi-refresh query نامعتبر → ۴۰0 ساختاریافته');

    const ans = await import('../src/app/api/exam/attempt/[id]/answer/route.ts');
    const validAnswers = [
      { kind: 'CHOICE', selected: ['a', 'b'] },
      { kind: 'TEXT', text: 'پاسخ' },
      { kind: 'NUMERIC', value: '12.5' },
      { kind: 'MATCH', pairs: { a: '_one', b: 'دو' } },
      { kind: 'ORDER', order: ['a', 'b'] },
      { kind: 'FILE', fileId: 'f1' },
      { kind: 'FILE', files: [{ id: '1', name: 'a.pdf' }] },
      { kind: 'NONE' },
    ];
    for (const a of validAnswers) {
      const body = { attemptQuestionId: 12, answer: a, seq: 1, actionAt: new Date().toISOString() };
      ok(ans.attemptAnswerBodySchema.safeParse(body).success,
        `answer/${(a as { kind: string }).kind} با attemptQuestionId عددی پذیرفته می‌شود`);
    }
    ok(ans.attemptAnswerBodySchema.safeParse({ attemptQuestionId: '12', answer: { kind: 'NONE' } }).success,
      'attemptQuestionId رشتهٔ رقمی پذیرفته می‌شود');
    ok(!ans.attemptAnswerBodySchema.safeParse({ attemptQuestionId: 'abc' }).success, 'attemptQuestionId نامعتبر رد می‌شود');
    ok(!ans.attemptAnswerBodySchema.safeParse({ attemptQuestionId: 12, answer: { kind: 'UNKNOWN' } }).success,
      'answer با kind ناشناخته رد می‌شود');
    ok(!ans.attemptAnswerBodySchema.safeParse({ attemptQuestionId: 12, actionAt: 'not-a-date' }).success,
      'actionAt نامعتبر رد می‌شود');
    ok(ans.studentAnswerSchema.safeParse({ kind: 'CHOICE', selected: ['a'], extra: 1 }).success,
      'answer با فیلد اضافه (loose) پذیرفته می‌شود');

    const badBody = await parseJsonBody(reqJson('{bad'), ans.attemptAnswerBodySchema, { rawText: '{bad' });
    ok(!badBody.ok && "response" in badBody && badBody.response.status === 400,
      'بدنهٔ خراب مسیر پاسخ آزمون → ۴۰0 (نه ۵۰0)');
  }

  console.log('\n— ۹) گارد ایستای پوشش مسیرها —');
  {
    const here = fileURLToPath(new URL('..', import.meta.url));
    const walk = (dir: string): string[] => {
      const fs = requireCjs('node:fs') as typeof import('node:fs');
      const path = requireCjs('node:path') as typeof import('node:path');
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === 'student' || e.name === 'professor') return [];
          return walk(full);
        }
        return e.name === 'route.ts' ? [full] : [];
      });
    };
    const routes = walk(requireCjs('node:path').join(here, 'src/app/api'));
    ok(routes.length > 50, `تعداد مسیرهای بررسی‌شده: ${routes.length}`);
    const unguarded: string[] = [];
    for (const file of routes) {
      const src = readFileSync(file, 'utf8');
      if (!/\bawait\s+(?:req|request)\.json\(\)/.test(src)) continue;
      const guarded = /api-validation/.test(src) || (/try\s*\{/.test(src) && /safeParse/.test(src));
      if (!guarded) unguarded.push(file.replace(here, ''));
    }
    ok(unguarded.length === 0,
      `هیچ مسیرِ req.json() بدون گارد باقی نمانده است (${unguarded.join(', ') || 'هیچ'})`);
  }

  console.log('\n— ۱۰) گارد جامع‌تر B-P1-3: همهٔ ۱۱۷ مسیر (بدون استثنای student/professor) —');
  {
    const here = fileURLToPath(new URL('..', import.meta.url));
    const fs = requireCjs('node:fs') as typeof import('node:fs');
    const path = requireCjs('node:path') as typeof import('node:path');
    const walkAll = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? walkAll(full) : (e.name === 'route.ts' ? [full] : []);
    });
    const allRoutes = walkAll(path.join(here, 'src/app/api'));
    ok(allRoutes.length === 121, `همهٔ ۱۲۱ مسیر route.ts بررسی شد (یافت‌شده: ${allRoutes.length})`);

    const directJson: string[] = [];
    const writeBodyNoValidation: string[] = [];
    let apiValidationRoutes = 0;
    for (const file of allRoutes) {
      const src = readFileSync(file, 'utf8');
      const rel = file.replace(here, '');
      if (/\b(?:req|request)\.json\(\)/.test(src)) directJson.push(rel);
      const hasApiValidation = src.includes("from '@/lib/api-validation'");
      if (hasApiValidation) apiValidationRoutes += 1;
      const hasWriteMethod = /export\s+(?:async\s+function|const)\s+(?:POST|PUT|PATCH|DELETE)\b/.test(src);
      if (!hasWriteMethod || hasApiValidation) continue;
      // مسیرهای بدون api-validation نباید بدنهٔ JSON بخوانند (multipart formData یا بدون بدنه مجازند)
      if (src.includes('.formData()')) continue;
      if (/await\s+(?:req|request)\.json\(\)|JSON\.parse\s*\(\s*(?:raw|body|rawBody)\b/.test(src)) {
        writeBodyNoValidation.push(rel);
      }
    }
    ok(directJson.length === 0,
      `هیچ مسیرِ مدیریتی/دانشجویی دیگر مستقیم req.json() نمی‌خواند (${directJson.join(', ') || 'هیچ'})`);
    ok(writeBodyNoValidation.length === 0,
      `تمام مسیرهای نوشتنیِ خوانندهٔ JSON از api-validation می‌گذرند (${writeBodyNoValidation.join(', ') || 'هیچ'})`);
    ok(apiValidationRoutes >= 40,
      `مسیرهای متصل به api-validation: ${apiValidationRoutes} (پس از افزایش ۲۷ → ۴۱)`);
  }

  console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
