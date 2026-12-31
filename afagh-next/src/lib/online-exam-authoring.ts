/**
 * منطق خالص موتور طرح سؤال (بدون React): پارس متن انبوه، اعتبارسنجی و تبدیل
 * به ردیف قالب ۸شیتی. وابسته به مرورگر/Node نیست و به‌صورت مستقل تست می‌شود.
 */
import { buildBrowserXlsx } from '@/lib/browser-xlsx';
import {
  CANONICAL_OPTION_LETTERS, MAX_AUTHORING_OPTIONS, parseAnswerKeyStrict,
  canonicalOptionIndex, formatAnswerKeyFa, parseAnswerKeyToCanonical,
} from '@/lib/option-labels';
import {
  BASE_HEAD, BASE_WIDTHS, COMMON_HEAD, COMMON_WIDTHS,
  QUESTION_BANK_TEMPLATE_SHEETS, type TemplateSheetSpec,
} from '@/lib/online-exam-template-spec';
import type { QuestionType } from '@/lib/online-exam-types';

export const AUTHORING_TYPES: { value: QuestionType; label: string; sheet: string; hint: string }[] = [
  { value: 'MCQ_SINGLE', label: 'چندگزینه‌ای تک‌پاسخ', sheet: 'چندگزینه تک', hint: 'صورت سؤال ⇥ گزینه1 ⇥ … (۲ تا ۸ گزینه) ⇥ الف' },
  { value: 'MCQ_MULTI', label: 'چندگزینه‌ای چندپاسخ', sheet: 'چندگزینه چند', hint: 'صورت سؤال ⇥ گزینه1 ⇥ … (۲ تا ۸ گزینه) ⇥ الف,ب' },
  { value: 'TRUE_FALSE', label: 'درست / غلط', sheet: 'درست غلط', hint: 'صورت سؤال ⇥ درست (یا غلط)' },
  { value: 'SHORT_ANSWER', label: 'پاسخ کوتاه', sheet: 'پاسخ کوتاه', hint: 'صورت سؤال ⇥ پاسخ1|پاسخ2' },
  { value: 'NUMERICAL', label: 'عددی', sheet: 'عددی', hint: 'صورت سؤال ⇥ 36 ⇥ تلورانس (اختیاری)' },
  { value: 'MATCHING', label: 'جورکردن', sheet: 'جورکردن', hint: 'صورت سؤال ⇥ ایران=تهران;فرانسه=پاریس' },
  { value: 'ORDERING', label: 'مرتبسازی', sheet: 'مرتبسازی', hint: 'صورت سؤال ⇥ مورد1|مورد2|مورد3' },
  { value: 'ESSAY', label: 'تشریحی (تصحیح دستی)', sheet: 'تشریحی', hint: 'فقط صورت سؤال در هر خط' },
];

export const SPEC_BY_TYPE = new Map<string, TemplateSheetSpec>(
  QUESTION_BANK_TEMPLATE_SHEETS.map(s => [AUTHORING_TYPES.find(t => t.sheet === s.name)?.value ?? '', s]),
);
export const TYPE_BY_VALUE = new Map(AUTHORING_TYPES.map(t => [t.value, t]));

export interface Draft {
  id: string;
  type: QuestionType;
  stem: string;
  options: string[];
  correct: string;
  answer: string;
  tolerance: string;
  pairs: string;
  order: string;
  score: number;
  negativeScore: number;
  difficulty: number | null;
  tags: string;
  explanation: string;
  course: string;
  courseGroup: string;
  status: 'DRAFT' | 'APPROVED';
  /** کلیدهای تصاویر بارگذاری‌شده توسط استاد، جدا شده با «,». */
  media: string;
}

export const emptyDraft = (type: QuestionType = 'MCQ_SINGLE'): Draft => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  type, stem: '', options: ['', '', '', ''], correct: '',
  answer: '', tolerance: '', pairs: '', order: '',
  score: 1, negativeScore: 0, difficulty: null,
  tags: '', explanation: '', course: '', courseGroup: '', status: 'DRAFT', media: '',
});

export const DELIMITERS = [
  { value: 'auto', label: 'خودکار (تشخیص از خط)' },
  { value: '\t', label: 'Tab' },
  { value: ',', label: 'ویرگول (,)' },
  { value: ';', label: 'سمی‌کولن (;)' },
  { value: '|', label: 'لوله (|)' },
  { value: '::', label: 'دو دونقطه (::)' },
  { value: '  ', label: 'چند فاصله' },
] as const;
export type Delimiter = (typeof DELIMITERS)[number]['value'];

/** تشخیص خودکار جداکننده براساس بیشترین تکرار، با حذف گزینه‌های متداخل با محتوای نوع سؤال. */
export function resolveDelimiter(line: string, delimiter: string, type: QuestionType): string {
  if (delimiter !== 'auto') return delimiter;
  const candidates = ['\t', '\u21E5', '::', ';', ',', '|', '  '].filter(c =>
    !(type === 'MATCHING' && (c === ';' || c === '|')) &&
    !((type === 'SHORT_ANSWER' || type === 'ORDERING') && c === '|'),
  );
  let best = '\t';
  let count = 0;
  for (const c of candidates) {
    const n = c === '  ' ? (line.match(/[ \u00A0]{2,}/g) ?? []).length : line.split(c).length - 1;
    if (n > count) { count = n; best = c === '\u21E5' ? '\t' : c; }
  }
  return best;
}

/**
 * جداکنندهٔ Tab گاهی هنگام کپی از صفحه به ⇥ (U+21E5) یا چند فاصله تبدیل می‌شود.
 * پیش از تقسیم، آن‌ها را به Tab حقیقی برمی‌گردانیم تا خط طبق انتظار پارس شود.
 */
export function normalizeDelimiterLine(line: string, delimiter: string): string {
  if (delimiter !== '\t') return line;
  let out = line.replace(/\u21E5/g, '\t');
  if (!out.includes('\t')) out = out.replace(/ {2,}|\u00A0{2,}/g, '\t');
  return out;
}

export function splitDelimited(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  const multiSpace = delimiter === '  ';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && multiSpace && (ch === ' ' || ch === '\u00A0')) {
      let j = i;
      while (j < line.length && (line[j] === ' ' || line[j] === '\u00A0')) j++;
      if (j - i >= 2) { out.push(field.trim()); field = ''; i = j - 1; }
      else field += ch;
    } else if (!quoted && !multiSpace && line.startsWith(delimiter, i)) {
      out.push(field.trim()); field = ''; i += delimiter.length - 1;
    } else field += ch;
  }
  out.push(field.trim());
  return out;
}

export function parseBulkLine(line: string, type: QuestionType, delimiter: string, base: Draft): Draft {
  const resolved = resolveDelimiter(line, delimiter, type);
  const parts = splitDelimited(normalizeDelimiterLine(line, resolved), resolved);
  const d: Draft = { ...base, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, type };
  const [stem, ...rest] = parts;
  d.stem = stem ?? '';
  switch (type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI': {
      // کلید را هم به حروف فارسی (الف..ز) و هم به A..H / اعداد می‌پذیریم
      // و در داخل به کلید کاننیک A..H تبدیل می‌کنیم.
      const asKey = (v: string): string | null => {
        // «الف و ب»، «الف/ب» و «الف,ب» همه کلید می‌شوند؛ اعداد خالص کلید نیستند (متن گزینهٔ عددی)
        const toks = v.split(/[,|،;]+|\s+و\s+|\s*\/\s*/).map(x => x.trim()).filter(Boolean);
        if (!toks.length) return null;
        // متن گزینه ممکن است عدد باشد؛ اعداد را کلید حساب نکن (کلید فقط حروف الف..ز / A..H)
        if (toks.some(t => /^[0-9۰-۹٠-٩]+$/.test(t))) return null;
        const idxs = toks.map(canonicalOptionIndex);
        if (idxs.some(i => i < 0 || i >= CANONICAL_OPTION_LETTERS.length)) return null;
        // کلید تکراری («الف,ا») یک‌بار حساب می‌شود
        const letters: string[] = [];
        for (const i of idxs) {
          const letter = CANONICAL_OPTION_LETTERS[i] as string;
          if (!letters.includes(letter)) letters.push(letter);
        }
        return letters.join(',');
      };
      const keys = rest.map(asKey);
      const keyIdx = keys.findIndex((v, idx) => idx > 0 && v !== null);
      if (keyIdx > 0) {
        d.options = rest.slice(0, keyIdx).slice(0, MAX_AUTHORING_OPTIONS);
        d.correct = keys[keyIdx]!;
      } else {
        d.options = rest.slice(0, MAX_AUTHORING_OPTIONS);
        d.correct = '';
      }
      break;
    }
    case 'TRUE_FALSE':
      d.correct = rest[0] ?? '';
      break;
    case 'SHORT_ANSWER':
      d.answer = rest[0] ?? '';
      break;
    case 'NUMERICAL':
      d.answer = rest[0] ?? '';
      d.tolerance = rest[1] ?? '';
      break;
    case 'MATCHING':
      d.pairs = rest.join(';');
      break;
    case 'ORDERING':
      d.order = rest.join('|');
      break;
    default:
      break;
  }
  return d;
}

export function validateDraft(d: Draft): string[] {
  const e: string[] = [];
  if (!d.stem.trim()) e.push('صورت سؤال خالی است.');
  if (d.score < 0) e.push('بارم نمی‌تواند منفی باشد.');
  if (d.type === 'MCQ_SINGLE' || d.type === 'MCQ_MULTI') {
    const opts = d.options.filter(x => x.trim());
    if (opts.length < 2) e.push('حداقل دو گزینه لازم است.');
    const keyParsed = parseAnswerKeyStrict(d.correct);
    if (!keyParsed.ok) e.push(`پاسخ صحیح نامعتبر: ${keyParsed.error}`);
    const keys = keyParsed.ok ? keyParsed.key.split(',').filter(Boolean) : [];
    if (d.type === 'MCQ_SINGLE' && keys.length > 1) e.push('تک‌پاسخ فقط یک کلید دارد.');
    if (keys.some(k => {
      const i = CANONICAL_OPTION_LETTERS.indexOf(k as typeof CANONICAL_OPTION_LETTERS[number]);
      return i < 0 || i >= opts.length;
    })) e.push('کلید به گزینهٔ موجود اشاره نمی‌کند.');
  } else if (d.type === 'TRUE_FALSE') {
    if (!['درست', 'صحیح', 'true', '1', 'غلط', 'نادرست', 'false', '0'].includes(d.correct.trim().toLowerCase())) {
      e.push('پاسخ را «درست» یا «غلط» بگذارید.');
    }
  } else if (d.type === 'SHORT_ANSWER') {
    if (!d.answer.trim()) e.push('ستون پاسخ را پر کنید (چند پاسخ با |).');
  } else if (d.type === 'NUMERICAL') {
    const vals = d.answer.split(/[|,،]/).map(x => Number(x.trim())).filter(Number.isFinite);
    if (!vals.length) e.push('پاسخ عددی معتبر بدهید.');
    if (d.tolerance && !Number.isFinite(Number(d.tolerance))) e.push('تلورانس باید عدد باشد.');
  } else if (d.type === 'MATCHING') {
    const pairs = d.pairs.split(';').filter(p => /=/.test(p));
    if (pairs.length < 2) e.push('حداقل دو جفت به شکل «چپ=راست;چپ۲=راست۲» لازم است.');
  } else if (d.type === 'ORDERING') {
    const items = d.order.split('|').map(x => x.trim()).filter(Boolean);
    if (items.length < 2) e.push('حداقل دو مورد با | جدا کنید.');
  }
  return e;
}

export function draftToRow(d: Draft): (string | number)[] {
  const spec = SPEC_BY_TYPE.get(d.type)!;
  const specific: (string | number)[] = spec.specific.map(col => {
    if (/^گزینه\s*\d+$/.test(col)) {
      return d.options[Number(col.replace(/\D/g, '')) - 1] ?? '';
    }
    if (col === 'پاسخ صحیح') return formatAnswerKeyFa(d.correct);
    if (col === 'پاسخ') return d.answer;
    if (col === 'تلورانس') return d.tolerance;
    if (col === 'جفت ها') return d.pairs;
    if (col === 'ترتیب صحیح') return d.order;
    return '';
  });
  return [
    spec.type, d.stem, ...specific,
    d.score, d.negativeScore, d.difficulty ?? '', d.tags,
    d.explanation, d.course, d.courseGroup, d.status, d.media,
  ];
}

export function buildDraftsXlsx(drafts: Draft[]): Uint8Array {
  const bySheet = new Map<string, Draft[]>();
  for (const d of drafts) {
    const s = TYPE_BY_VALUE.get(d.type)?.sheet ?? 'سوالات';
    bySheet.set(s, [...(bySheet.get(s) ?? []), d]);
  }
  return buildBrowserXlsx(QUESTION_BANK_TEMPLATE_SHEETS
    .filter(s => bySheet.has(s.name))
    .map(s => ({
      name: s.name,
      rows: [
        [...BASE_HEAD, ...s.specific, ...COMMON_HEAD],
        ...bySheet.get(s.name)!.map(draftToRow),
      ],
      widths: [...BASE_WIDTHS, ...s.widths, ...COMMON_WIDTHS],
    })));
}
