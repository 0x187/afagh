import { writeXlsx } from '@/lib/migration/xlsx';
import {
  BASE_HEAD, BASE_WIDTHS, COMMON_HEAD, COMMON_WIDTHS, QUESTION_BANK_TEMPLATE_SHEETS, STEMS,
} from '@/lib/online-exam-template-spec';

export { QUESTION_BANK_TEMPLATE_SHEETS } from '@/lib/online-exam-template-spec';

/** ساخت فایل قالب چندشیتی (هر شیت معادل یک نوع سؤال). */
export function buildQuestionBankTemplate(): Buffer {
  return writeXlsx(QUESTION_BANK_TEMPLATE_SHEETS.map(s => ({
    name: s.name,
    rows: [
      [...BASE_HEAD, ...s.specific, ...COMMON_HEAD],
      [s.type, STEMS[s.name] ?? '', ...s.sample, ...s.common],
    ],
    widths: [...BASE_WIDTHS, ...s.widths, ...COMMON_WIDTHS],
  })));
}
