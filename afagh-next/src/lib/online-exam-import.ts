/**
 * واردسازی انبوه بانک سؤال — از Excel یا CSV، با اعتبارسنجی سطر‌به‌سطر.
 *
 * چرا این‌جا و نه در اکشن: پارس کردن فایل باید بدون DB و بدون Next قابل تست
 * باشد؛ اکشن فقط نتیجهٔ آماده را در تراکنش می‌نویسد. اگر سطری خطا داشته باشد،
 * هیچ سطری نوشته نمی‌شود و کاربر همان فایل را با گزارش دقیق اصلاح می‌کند.
 *
 * ستون‌های شناسایی‌شده (نام‌های فارسی/انگلیسی، بدون حساسیت به فاصله/زیرخط):
 *   نوع سؤال | صورت سؤال | گزینه ۱..۶ | پاسخ صحیح | پاسخ | تلورانس
 *   جفت‌ها | ترتیب | بارم | نمره منفی | سختی | برچسب‌ها | توضیح | کد درس | وضعیت
 */
import { headerKey, norm, num } from '@/lib/migration/normalize';
import { parseTabular, type Table } from '@/lib/migration/tabular';
import { normalizeAnswerText } from '@/lib/online-exam-core';
import type { AnswerKey, QuestionType } from '@/lib/online-exam-types';

export const MAX_IMPORT_ROWS = 500;
export const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export interface ImportedQuestion {
  type: QuestionType;
  stem: string;
  score: number;
  negativeScore: number;
  difficulty: number | null;
  topicTags: string | null;
  explanation: string | null;
  courseRef: string | null;
  status: 'DRAFT' | 'APPROVED';
  options: { label: string; body: string; isCorrect: boolean; matchKey: string | null }[];
  answerKey: AnswerKey | null;
}

export interface ImportRowResult {
  line: number;
  ok: boolean;
  errors: string[];
  question: ImportedQuestion | null;
  preview: { type: QuestionType | null; stem: string; options: string[] };
}

export interface ImportParseResult {
  sheet: string;
  headers: string[];
  total: number;
  rows: ImportRowResult[];
  headerErrors: string[];
}

// ─────────────────────── نگاشت نوع سؤال ───────────────────────

const RAW_TYPE_MAP: Record<string, QuestionType> = {
  mcq: 'MCQ_SINGLE', mcqsingle: 'MCQ_SINGLE', single: 'MCQ_SINGLE',
  'چندگزینه': 'MCQ_SINGLE', 'چندگزینهای': 'MCQ_SINGLE', 'تکپاسخ': 'MCQ_SINGLE',
  mcqmulti: 'MCQ_MULTI', multi: 'MCQ_MULTI', multiple: 'MCQ_MULTI',
  'چندپاسخ': 'MCQ_MULTI', 'چندگزینهایچندپاسخ': 'MCQ_MULTI',
  tf: 'TRUE_FALSE', truefalse: 'TRUE_FALSE', 'درستغلط': 'TRUE_FALSE', 'صحیحغلط': 'TRUE_FALSE',
  short: 'SHORT_ANSWER', shortanswer: 'SHORT_ANSWER', 'پاسخکوتاه': 'SHORT_ANSWER', 'کوتاه': 'SHORT_ANSWER',
  numeric: 'NUMERICAL', numerical: 'NUMERICAL', 'عددی': 'NUMERICAL',
  matching: 'MATCHING', match: 'MATCHING', 'جورکردن': 'MATCHING', 'تطبیق': 'MATCHING',
  ordering: 'ORDERING', order: 'ORDERING', 'مرتبسازی': 'ORDERING', 'ترتیب': 'ORDERING',
  essay: 'ESSAY', 'تشریحی': 'ESSAY',
  description: 'DESCRIPTION', 'توضیح': 'DESCRIPTION', 'راهنما': 'DESCRIPTION',
};

/** کلیدها با همان تابع سرستون نرمال می‌شوند تا نیم‌فاصله/فاصله/ی عربی تفاوت نسازد. */
const TYPE_MAP: Record<string, QuestionType> = Object.fromEntries(
  Object.entries(RAW_TYPE_MAP).map(([k, v]) => [headerKey(k), v]),
);

const typeKey = (s: string) => headerKey(s);

export function parseQuestionType(raw: string): QuestionType | null {
  return TYPE_MAP[typeKey(raw)] ?? null;
}

// ─────────────────────── ستون‌ها ───────────────────────

const COLS = {
  type: ['نوع سؤال', 'نوع', 'type', 'question type'],
  stem: ['صورت سؤال', 'صورت', 'متن سؤال', 'stem', 'question'],
  option1: ['گزینه 1', 'گزینه1', 'option 1', 'option1'],
  option2: ['گزینه 2', 'گزینه2', 'option 2', 'option2'],
  option3: ['گزینه 3', 'گزینه3', 'option 3', 'option3'],
  option4: ['گزینه 4', 'گزینه4', 'option 4', 'option4'],
  option5: ['گزینه 5', 'گزینه5', 'option 5', 'option5'],
  option6: ['گزینه 6', 'گزینه6', 'option 6', 'option6'],
  correct: ['پاسخ صحیح', 'کلید', 'correct', 'answer key'],
  answer: ['پاسخ', 'answer', 'پاسخ کوتاه', 'مقدار'],
  tolerance: ['تلورانس', 'خطا', 'tolerance'],
  pairs: ['جفت ها', 'جفتها', 'pairs', 'تطبیق'],
  order: ['ترتیب صحیح', 'ترتیب', 'order'],
  score: ['بارم', 'نمره', 'score'],
  negative: ['نمره منفی', 'negative'],
  difficulty: ['سختی', 'difficulty'],
  tags: ['برچسب ها', 'برچسبها', 'موضوع', 'tags'],
  explanation: ['توضیح', 'پاسخ تشریحی', 'explanation'],
  course: ['کد درس', 'درس', 'course'],
  status: ['وضعیت', 'status'],
} as const;

function findCol(headers: string[], aliases: readonly string[]): number {
  const keys = headers.map(headerKey);
  for (const a of aliases) {
    const i = keys.indexOf(headerKey(a));
    if (i >= 0) return i;
  }
  // تطبیق نسبی فقط برای نامک‌های بلند، تا «پاسخ» با «پاسخ صحیح» قاطی نشود
  for (const a of aliases) {
    const k = headerKey(a);
    if (k.length < 5) continue;
    const hits: number[] = [];
    keys.forEach((h, i) => { if (h.includes(k)) hits.push(i); });
    if (hits.length === 1) return hits[0] as number;
  }
  return -1;
}

// ─────────────────────── کمکی‌ها ───────────────────────

function letterIndex(token: string): number {
  const t = norm(token).toLowerCase().replace(/[.\s]/g, '');
  const map: Record<string, number> = {
    a: 0, b: 1, c: 2, d: 3, e: 4, f: 5,
    'الف': 0, 'ا': 0, 'ب': 1, 'ج': 2, 'د': 3, 'ه': 4, 'و': 5,
    '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, '6': 5,
  };
  return map[t] ?? -1;
}

const splitTokens = (s: string): string[] =>
  norm(s).split(/[,|،;/]+/).map(x => x.trim()).filter(Boolean);

const truthy = (s: string): boolean | null => {
  const t = norm(s).toLowerCase().replace(/\s/g, '');
  if (!t) return null;
  if (['true', '1', 'درست', 'صحیح', 'بله', 't', 'y'].includes(t)) return true;
  if (['false', '0', 'غلط', 'نادرست', 'خیر', 'f', 'n'].includes(t)) return false;
  return null;
};

const tagList = (s: string): string | null => {
  const parts = norm(s).split(/[,|،;]+/).map(x => x.trim()).filter(Boolean);
  return parts.length ? parts.join(', ') : null;
};

/** کلید یکتای تشخیص تکرار در واردسازی (نوع + متن نرمال‌شدهٔ سؤال). */
export function questionDedupeKey(q: Pick<ImportedQuestion, 'type' | 'stem'>): string {
  return `${q.type}|${normalizeAnswerText(q.stem)}`;
}

// ─────────────────────── پارس ───────────────────────

export function parseQuestionImport(fileName: string, buf: Buffer): ImportParseResult {
  let tables: Table[] = [];
  try {
    tables = parseTabular(fileName, buf);
  } catch {
    return { sheet: '', headers: [], total: 0, rows: [], headerErrors: ['فایل قابل خواندن نیست؛ فقط xlsx یا CSV معتبر بفرستید.'] };
  }

  if (tables.length === 0) {
    return { sheet: '', headers: [], total: 0, rows: [], headerErrors: ['فایل خالی است.'] };
  }

  const table = tables[0] as Table;
  const headers = table.headers;

  const idx = {
    type: findCol(headers, COLS.type),
    stem: findCol(headers, COLS.stem),
    correct: findCol(headers, COLS.correct),
    answer: findCol(headers, COLS.answer),
    tolerance: findCol(headers, COLS.tolerance),
    pairs: findCol(headers, COLS.pairs),
    order: findCol(headers, COLS.order),
    score: findCol(headers, COLS.score),
    negative: findCol(headers, COLS.negative),
    difficulty: findCol(headers, COLS.difficulty),
    tags: findCol(headers, COLS.tags),
    explanation: findCol(headers, COLS.explanation),
    course: findCol(headers, COLS.course),
    status: findCol(headers, COLS.status),
    options: [COLS.option1, COLS.option2, COLS.option3, COLS.option4, COLS.option5, COLS.option6]
      .map(a => findCol(headers, a)),
  };

  const headerErrors: string[] = [];
  if (idx.type < 0) headerErrors.push('ستون «نوع سؤال» پیدا نشد.');
  if (idx.stem < 0) headerErrors.push('ستون «صورت سؤال» پیدا نشد.');
  if (headerErrors.length) {
    return { sheet: table.sheet, headers, total: 0, rows: [], headerErrors };
  }

  const rows: ImportRowResult[] = [];
  const dataRows = table.rows;

  if (dataRows.length > MAX_IMPORT_ROWS) {
    headerErrors.push(`حداکثر ${MAX_IMPORT_ROWS} سؤال در هر فایل مجاز است؛ فایل ${dataRows.length} سطر دارد.`);
  }

  dataRows.slice(0, MAX_IMPORT_ROWS).forEach((cells, i) => {
    const line = i + 2; // سطر ۱ = سرستون
    const at = (col: number) => (col >= 0 ? String(cells[col] ?? '').trim() : '');
    const errors: string[] = [];

    const type = parseQuestionType(at(idx.type));
    const stem = at(idx.stem);
    if (!type) errors.push('نوع سؤال ناشناخته است.');
    if (!stem) errors.push('صورت سؤال خالی است.');

    const scoreRaw = num(at(idx.score));
    const score = scoreRaw == null ? 1 : scoreRaw;
    if (score < 0) errors.push('بارم نمی‌تواند منفی باشد.');
    const negative = Math.max(0, num(at(idx.negative)) ?? 0);

    const difficultyRaw = num(at(idx.difficulty));
    const difficulty = difficultyRaw != null && difficultyRaw >= 1 && difficultyRaw <= 5
      ? Math.round(difficultyRaw) : null;

    const statusRaw = norm(at(idx.status)).toUpperCase();
    const status: 'DRAFT' | 'APPROVED' = statusRaw === 'APPROVED' || statusRaw === 'تایید' || statusRaw === 'تأیید'
      ? 'APPROVED' : 'DRAFT';

    // گزینه‌ها
    const optionBodies: string[] = [];
    let gap = false;
    idx.options.forEach((col, oi) => {
      const body = at(col);
      if (body) {
        if (optionBodies.length !== oi) gap = true;
        optionBodies.push(body);
      }
    });
    if (gap) errors.push('گزینه‌ها باید از گزینه ۱ پیوسته پر شوند.');

    let options: ImportedQuestion['options'] = [];
    let answerKey: AnswerKey | null = null;

    if (type === 'MCQ_SINGLE' || type === 'MCQ_MULTI') {
      if (optionBodies.length < 2) errors.push('حداقل دو گزینه لازم است.');
      const correctTokens = splitTokens(at(idx.correct));
      const correctIdx = correctTokens.map(letterIndex).filter(x => x >= 0);
      if (correctIdx.length === 0) errors.push('ستون «پاسخ صحیح» خالی یا نامعتبر است (مثلاً B یا A,C).');
      if (type === 'MCQ_SINGLE' && correctIdx.length > 1) errors.push('سؤال تک‌پاسخ فقط یک کلید دارد.');
      if (correctIdx.some(x => x >= optionBodies.length)) errors.push('کلید به گزینه‌ای اشاره می‌کند که وجود ندارد.');
      const labels = correctIdx.map(x => OPTION_LETTERS[x] as string);
      options = optionBodies.map((body, oi) => ({
        label: OPTION_LETTERS[oi] as string,
        body,
        isCorrect: labels.includes(OPTION_LETTERS[oi] as string),
        matchKey: null,
      }));
      answerKey = { kind: 'CHOICE', correctLabels: labels };
    } else if (type === 'TRUE_FALSE') {
      const t = truthy(at(idx.correct));
      if (t == null) errors.push('پاسخ درست/غلط را در ستون «پاسخ صحیح» بنویسید (درست یا غلط).');
      options = [
        { label: 'TRUE', body: 'درست', isCorrect: t === true, matchKey: null },
        { label: 'FALSE', body: 'غلط', isCorrect: t === false, matchKey: null },
      ];
      answerKey = { kind: 'CHOICE', correctLabels: [t ? 'TRUE' : 'FALSE'] };
    } else if (type === 'SHORT_ANSWER' || type === 'RANDOM_MATCHING') {
      const accepted = at(idx.answer).split('|').map(x => x.trim()).filter(Boolean);
      if (accepted.length === 0) errors.push('برای پاسخ کوتاه، ستون «پاسخ» را پر کنید (چند پاسخ با | جدا شود).');
      answerKey = { kind: 'TEXT', accepted };
    } else if (type === 'NUMERICAL') {
      const accepted = at(idx.answer).split(/[|,،]/).map(x => num(x)).filter((x): x is number => x != null);
      if (accepted.length === 0) errors.push('برای سؤال عددی، ستون «پاسخ» باید عدد باشد.');
      const tolerance = Math.max(0, num(at(idx.tolerance)) ?? 0);
      answerKey = { kind: 'NUMERIC', accepted, tolerance };
    } else if (type === 'MATCHING') {
      const pairsRaw = at(idx.pairs) || at(idx.answer);
      const pairs: Record<string, string> = {};
      const lefts: string[] = [];
      pairsRaw.split(';').map(x => x.trim()).filter(Boolean).forEach(pair => {
        const m = pair.split(/=|→|->/);
        const left = (m[0] ?? '').trim();
        const right = (m[1] ?? '').trim();
        if (left && right) { lefts.push(left); pairs[left] = right; }
      });
      if (lefts.length < 2) {
        errors.push('برای جورکردن، ستون «جفت‌ها» را به شکل «چپ=راست;چپ۲=راست۲» پر کنید (حداقل دو جفت).');
      }
      options = lefts.map((left, oi) => ({
        label: OPTION_LETTERS[oi] as string,
        body: left,
        isCorrect: false,
        matchKey: pairs[left] ?? null,
      }));
      const keyedPairs: Record<string, string> = {};
      options.forEach(o => { if (o.matchKey) keyedPairs[o.label] = o.matchKey; });
      answerKey = { kind: 'MATCH', pairs: keyedPairs };
    } else if (type === 'ORDERING') {
      const orderItems = at(idx.order).split('|').map(x => x.trim()).filter(Boolean);
      if (orderItems.length < 2) errors.push('برای مرتب‌سازی، ستون «ترتیب صحیح» را با | جدا کنید (حداقل دو مورد).');
      options = orderItems.map((body, oi) => ({
        label: OPTION_LETTERS[oi] as string, body, isCorrect: false, matchKey: null,
      }));
      answerKey = { kind: 'ORDER', order: options.map(o => o.label) };
    } else if (type === 'ESSAY') {
      answerKey = { kind: 'MANUAL' };
    } else if (type === 'DESCRIPTION') {
      answerKey = null;
    }

    const question: ImportedQuestion | null = type && stem && errors.length === 0
      ? {
        type, stem, score, negativeScore: negative, difficulty,
        topicTags: tagList(at(idx.tags)),
        explanation: at(idx.explanation) || null,
        courseRef: at(idx.course) || null,
        status, options, answerKey,
      }
      : null;

    rows.push({
      line,
      ok: errors.length === 0 && question != null,
      errors,
      question,
      preview: {
        type,
        stem: stem.slice(0, 140),
        options: optionBodies.slice(0, 6),
      },
    });
  });

  return { sheet: table.sheet, headers, total: rows.length, rows, headerErrors };
}
