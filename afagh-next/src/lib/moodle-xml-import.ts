/**
 * واردسازی خودکار فایل XML مودل (خروجی ابزار «سازندهٔ سوالات مودل» یا صادرات
 * خود Moodle) به همان ساختار `ImportedQuestion` که بانک سؤال آفاق استفاده می‌کند.
 *
 * هیچ تبدیل دستیِ Excel لازم نیست: کافی است فایل .xml در «واردسازی انبوه»
 * بارگذاری شود تا پیش‌نمایش و ثبت، دقیقاً مثل اکسل چندشیتی انجام شود.
 */
import { XMLParser } from 'fast-xml-parser';
import { OPTION_LETTERS, type ImportedQuestion, type ImportRowResult } from '@/lib/online-exam-import';
import type { AnswerKey, QuestionType } from '@/lib/online-exam-types';

type XmlNode = string | number | Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  isArray: (name) => ['question', 'answer', 'subquestion', 'unit', 'dataset_definition'].includes(name),
  trimValues: true,
  parseTagValue: false,
  // 🔒 S16: ورودی XML از استاد نامعتبر تلقی می‌شود؛ گسترش موجودیتها را خاموش
  // می‌کنیم تا Billion Laughs / Entity Expansion حتی در حد محافظتهای داخلی
  // fast-xml-parser رخ ندهد (Classic XXE همواره در این کتابخانه پشتیبانی نشده است).
  processEntities: false,
});

const asArray = (v: unknown): Record<string, unknown>[] => {
  if (v == null) return [];
  if (Array.isArray(v)) return v.filter((x): x is Record<string, unknown> => x && typeof x === 'object');
  return typeof v === 'object' ? [v as Record<string, unknown>] : [];
};

const textOf = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return textOf(o['#text'] ?? o.text ?? o['#cdata'] ?? '');
  }
  return '';
};

/**
 * دیکد امن موجودیتهای استاندارد XML (و ارجاعات عددی) پس از پارس، بدون اجازهٔ
 * موجودیت خارجی/پارامتری.-fast-xml-parser با processEntities:false اینها را دست‌نخورده
 * می‌گذارد تا از Billion Laughs جلوگیری شود؛ اینجا فقط موارد ایمن را آشکار می‌کنیم.
 */
const decodeXmlEntities = (s: string): string => s
  .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, (m) => ({
    '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ',
  }[m.toLowerCase()] ?? m))
  .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, code: string) => {
    const n = /^x/i.test(code) ? parseInt(code.slice(1), 16) : parseInt(code, 10);
    // فقط کدپوینتهای معتبر یونیکد (بدون کنترل‌کاراکتر)
    if (!Number.isFinite(n) || n < 32 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return m;
    return String.fromCodePoint(n);
  });

/** پاک‌سازی HTML سبک مودل (p/br/span) و نرمال‌سازی فاصله‌ها.
 *  موجودیت‌ها پیش از حذف تگ‌ها دیکد می‌شوند تا «&lt;script&gt;» نتواند از فیلتر تگ‌ها رد شود. */
const cleanText = (v: unknown): string => decodeXmlEntities(textOf(v).replace(/&nbsp;/gi, ' '))
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

/** خواندن امن بافر XML: UTF-8/UTF-16 با BOM؛ انکودینگ‌های قدیمی به‌جای خرابی بی‌صدا، خطای صریح می‌دهند. */
function decodeXmlBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  let text = buf.subarray(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0).toString('utf8');
  const decl = text.slice(0, 256).match(/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
  if (decl && /utf-?16/.test(decl)) return text;
  if (decl && !/^utf-?8$/.test(decl)) {
    throw new Error('رمزگذاری فایل XML مودل UTF-8 نیست؛ لطفاً فایل را با رمزگذاری UTF-8 ذخیره و دوباره وارد کنید.');
  }
  return text;
}

const numOf = (v: unknown, fallback = 0): number => {
  const n = Number(String(textOf(v) || '').replace(/,/g, '.'));
  return Number.isFinite(n) ? n : fallback;
};

const fractionOf = (a: Record<string, unknown>): number => numOf(a['@_fraction'], 0);

/** تشخیص XML مودل پیش از تلاش برای خواندن به‌عنوان xlsx/CSV. */
export function isMoodleXml(fileName: string, buf: Buffer): boolean {
  if (!/\.xml$/i.test(fileName)) return false;
  try {
    const head = decodeXmlBuffer(buf.subarray(0, 8192)).replace(/^\uFEFF/, '').trim();
    return /^(?:<\?xml[\s\S]{0,256}?)?<quiz[\s>]/i.test(head);
  } catch {
    return false;
  }
}

function makeRow(
  line: number,
  question: ImportedQuestion | null,
  errors: string[],
  previewType: QuestionType | null,
  stem: string,
  options: string[],
): ImportRowResult {
  return { line, sheet: 'Moodle XML', ok: errors.length === 0 && question != null, errors, question, preview: { type: previewType, stem: stem.slice(0, 140), options: options.slice(0, 6) } };
}

export function parseMoodleXml(buf: Buffer): { rows: ImportRowResult[]; headerErrors: string[] } {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(decodeXmlBuffer(buf)) as Record<string, unknown>;
  } catch (e) {
    return { rows: [], headerErrors: [e instanceof Error && e.message.includes('رمزگذاری')
      ? e.message : 'فایل XML مودل خوانده نشد؛ ساختار نامعتبر است.'] };
  }
  const quiz = doc.quiz as Record<string, unknown> | undefined;
  if (!quiz || typeof quiz !== 'object') {
    return { rows: [], headerErrors: ['ریشهٔ <quiz> در فایل XML مودل پیدا نشد.'] };
  }

  const questions = asArray(quiz.question);
  if (questions.length === 0) {
    return { rows: [], headerErrors: ['هیچ سؤالی در فایل XML مودل پیدا نشد.'] };
  }

  const rows: ImportRowResult[] = [];
  let line = 0;

  for (const q of questions) {
    line++;
    const moodleType = String(q['@_type'] ?? '').trim().toLowerCase();
    if (!moodleType || moodleType === 'category') continue;

    const stem = cleanText(q.questiontext);
    const explanation = cleanText(q.generalfeedback) || null;
    const score = Math.max(0, numOf(q.defaultgrade, 1));
    const answers = asArray(q.answer);
    const errors: string[] = [];
    if (!stem) errors.push('صورت سؤال خالی است.');

    let type: QuestionType | null = null;
    let options: ImportedQuestion['options'] = [];
    let answerKey: AnswerKey | null = null;
    let negativeScore = 0;
    let partialCreditMode: ImportedQuestion['partialCreditMode'] = 'PROPORTIONAL';

    if (moodleType === 'multichoice') {
      type = String(q.single ?? 'true').toLowerCase() === 'false' ? 'MCQ_MULTI' : 'MCQ_SINGLE';
      const bodies = answers.map(a => cleanText(a.text));
      const correctIdx = answers.map((a, i) => fractionOf(a) > 0 ? i : -1).filter(i => i >= 0);
      const worstFraction = answers.reduce((m, a) => Math.min(m, fractionOf(a)), 0);
      if (worstFraction < 0) negativeScore = Math.round((Math.abs(worstFraction) * score + Number.EPSILON) * 100) / 100;
      const shuffleRaw = q.shuffleanswers ?? q['@_shuffleanswers'] ?? 'true';
      const shuffle = !['false', '0', 'no'].includes(String(textOf(shuffleRaw)).trim().toLowerCase());
      if (type === 'MCQ_MULTI' && !shuffle) partialCreditMode = 'ALL_OR_NOTHING';
      if (bodies.length < 2) errors.push('حداقل دو گزینه لازم است.');
      if (bodies.length > OPTION_LETTERS.length) errors.push(`تعداد گزینه‌ها (${bodies.length}) بیش از حداکثر ${OPTION_LETTERS.length} گزینه مجاز است.`);
      if (correctIdx.length === 0) errors.push('هیچ گزینهٔ درستی (fraction > 0) یافت نشد.');
      if (type === 'MCQ_SINGLE' && correctIdx.length > 1) errors.push('سؤال تک‌پاسخ فقط یک کلید دارد.');
      const labels = correctIdx.map(i => OPTION_LETTERS[i] as string);
      options = bodies.map((body, i) => ({
        label: OPTION_LETTERS[i] as string,
        body,
        isCorrect: labels.includes(OPTION_LETTERS[i] as string),
        matchKey: null,
      }));
      answerKey = { kind: 'CHOICE', correctLabels: labels };
    } else if (moodleType === 'truefalse') {
      type = 'TRUE_FALSE';
      const worstFraction = answers.reduce((m, a) => Math.min(m, fractionOf(a)), 0);
      if (worstFraction < 0) negativeScore = Math.round((Math.abs(worstFraction) * score + Number.EPSILON) * 100) / 100;
      const correct = answers.find(a => fractionOf(a) > 0);
      const raw = cleanText(correct?.text).toLowerCase();
      if (raw !== 'true' && raw !== 'false') errors.push('پاسخ درست/غلط نامعتبر است.');
      options = [
        { label: 'TRUE', body: 'درست', isCorrect: raw === 'true', matchKey: null },
        { label: 'FALSE', body: 'غلط', isCorrect: raw === 'false', matchKey: null },
      ];
      answerKey = { kind: 'CHOICE', correctLabels: [raw === 'false' ? 'FALSE' : 'TRUE'] };
    } else if (moodleType === 'shortanswer') {
      type = 'SHORT_ANSWER';
      // '=' بخشی از پاسخ است (مثلاً x=2) و نباید به چند پاسخ جدا تقسیم شود.
      const accepted = answers.filter(a => fractionOf(a) > 0).map(a => cleanText(a.text)).filter(Boolean);
      if (!accepted.length) errors.push('هیچ پاسخ پذیرفته‌شده‌ای یافت نشد.');
      answerKey = { kind: 'TEXT', accepted };
    } else if (moodleType === 'numerical') {
      type = 'NUMERICAL';
      const positives = answers.filter(a => fractionOf(a) > 0);
      const accepted = positives.map(a => numOf(a.text, NaN)).filter(Number.isFinite);
      if (!accepted.length) errors.push('پاسخ عددی نامعتبر است.');
      // اگر چند پاسخ با تلورانس متفاوت باشد، سخت‌گیرانه‌ترین تلورانس را می‌گیریم.
      const tolerances = positives.map(a => Math.max(0, numOf(a.tolerance, 0))).filter(Number.isFinite);
      answerKey = { kind: 'NUMERIC', accepted, tolerance: tolerances.length ? Math.min(...tolerances) : 0 };
    } else if (moodleType === 'matching') {
      type = 'MATCHING';
      const subs = asArray(q.subquestion);
      const lefts: string[] = [];
      const pairs: Record<string, string> = {};
      options = subs.map((s, i) => {
        const left = cleanText(s.text);
        const right = cleanText((asArray(s.answer)[0] ?? {}).text);
        if (left) lefts.push(left);
        const label = OPTION_LETTERS[i] as string;
        if (left && right) pairs[label] = right;
        return { label, body: left, isCorrect: false, matchKey: right || null };
      });
      if (subs.length > OPTION_LETTERS.length) errors.push(`تعداد جفت‌های جورکردن (${subs.length}) بیش از حداکثر ${OPTION_LETTERS.length} مجاز است.`);
      if (Object.keys(pairs).length < 2) errors.push('برای جورکردن حداقل دو جفت لازم است.');
      answerKey = { kind: 'MATCH', pairs };
    } else if (moodleType === 'essay') {
      type = 'ESSAY';
      answerKey = { kind: 'MANUAL' };
    } else if (moodleType === 'description') {
      type = 'DESCRIPTION';
      answerKey = null;
    } else {
      errors.push(`نوع مودل «${moodleType}» در واردسازی انبوه آفاق پشتیبانی نمی‌شود.`);
    }

    const question: ImportedQuestion | null = type && stem && errors.length === 0
      ? {
        type, stem, score, negativeScore, difficulty: null,
        topicTags: null, explanation, courseRef: null, courseGroupRef: null, status: 'DRAFT',
        partialCreditMode, options, answerKey,
      }
      : null;

    rows.push(makeRow(line + 1, question, errors, type, stem, options.map(o => o.body)));
  }

  return { rows, headerErrors: [] };
}
