/**
 * هستهٔ خالص خروجی چندقالبی گزارش‌ها (P1-07).
 *
 * این ماژول هیچ وابستگی سروری/کلاینتی و هیچ کتابخانهٔ بیرونی ندارد تا هم در
 * اکشن‌های سرور، هم در route handler و هم در کامپوننت چاپ قابل استفاده باشد.
 * خروجی‌ها:
 *   • CSV با BOM و گارد تزریق فرمول (ستون‌های عددی خام می‌مانند)
 *   • صفحه‌گستردهٔ XML سازگار با پسوند .xls (بدون وابستگی جدید)
 *   • نمای HTML مستقل و آمادهٔ چاپ با واترمارک، نسخه، تاریخ شمسی و امضای اختیاری
 *
 * همهٔ متادیتای خروجی (عنوان، تاریخ شمسی تهران، نسخه، واترمارک، نام فایل ایمن)
 * از همین‌جا ساخته می‌شود تا سه قالب و مسیرهای مختلف یکسان رفتار کنند.
 */
import { csvFormulaPrefix } from './csv-injection';
import { faDigits, formatJalaliDate, formatJalaliDateTime } from './calendar';
import { faNum, formatReportCell } from './report-format';

export type ReportExportFormat = 'csv' | 'xls' | 'print';
export type ReportExportColumn = {
  key: string;
  title: string;
  format?: string;
  pair?: string;
  line?: 'top' | 'bottom';
};
type ReportRow = Record<string, unknown>;

export const REPORT_EXPORT_ACTION = 'REPORT_EXPORT';
export const REPORT_EXPORT_VERSION = '1.0';
export const REPORT_EXPORT_FORMATS: readonly ReportExportFormat[] = ['csv', 'xls', 'print'];
export const DEFAULT_EXPORT_SIGNERS: readonly string[] = [
  'تهیه‌کنندهٔ گزارش',
  'تأیید حسابدار',
  'مدیر مالی',
];

const FORMAT_INFO: Record<ReportExportFormat, { extension: string; mimeType: string; label: string }> = {
  csv: { extension: 'csv', mimeType: 'text/csv;charset=utf-8', label: 'CSV' },
  xls: { extension: 'xls', mimeType: 'application/vnd.ms-excel;charset=utf-8', label: 'صفحه‌گسترده (XLS)' },
  print: { extension: 'html', mimeType: 'text/html;charset=utf-8', label: 'نمای چاپی' },
};

export function isReportExportFormat(value: unknown): value is ReportExportFormat {
  return typeof value === 'string' && (REPORT_EXPORT_FORMATS as readonly string[]).includes(value);
}

function formatInfo(format: ReportExportFormat) {
  if (!isReportExportFormat(format)) throw new Error('فرمت خروجی نامعتبر است');
  return FORMAT_INFO[format];
}

export function exportFormatExtension(format: ReportExportFormat): string {
  return formatInfo(format).extension;
}

export function exportFormatMimeType(format: ReportExportFormat): string {
  return formatInfo(format).mimeType;
}

export function exportFormatLabel(format: ReportExportFormat): string {
  return formatInfo(format).label;
}

/** پاک‌سازی متن کوتاه برای متادیتا/عنوان (حذف کاراکترهای کنترلی و فاصله‌های اضافه) */
function cleanLabel(value: unknown, maxLength = 160): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** تاریخ شمسی به وقت تهران؛ با زمان یا فقط تاریخ. ورودی نامعتبر «—» می‌دهد. */
export function formatJalaliTehran(input: Date | string | number = new Date(), withTime = true): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return withTime ? formatJalaliDateTime(date) : formatJalaliDate(date);
}

export type ReportExportMetaInput = {
  title: string;
  kind: string;
  version?: string;
  generatedAt?: Date | string | number;
  universityTitle?: string;
  rowCount: number;
  total?: number;
  truncated?: boolean;
  /** undefined = برچسب‌های پیش‌فرض؛ [] = بدون امضا (امضای اختیاری) */
  signers?: readonly string[] | null;
};

export type ReportExportMeta = {
  title: string;
  kind: string;
  version: string;
  generatedAtIso: string;
  generatedAtJalali: string;
  generatedDateJalali: string;
  watermarkText: string;
  universityTitle: string;
  rowCount: number;
  total: number;
  truncated: boolean;
  signatureLabels: string[];
};

/** ساخت متادیتای واحد خروجی: عنوان، تاریخ شمسی، نسخه، واترمارک و برچسب امضاها */
export function buildReportExportMeta(input: ReportExportMetaInput): ReportExportMeta {
  const kind = cleanLabel(input.kind, 100) || 'report';
  const title = cleanLabel(input.title, 200) || kind;
  const version = cleanLabel(input.version, 40) || REPORT_EXPORT_VERSION;
  const date =
    input.generatedAt === undefined
      ? new Date()
      : input.generatedAt instanceof Date
        ? input.generatedAt
        : new Date(input.generatedAt);
  const validDate = !Number.isNaN(date.getTime());
  const generatedAtIso = validDate ? date.toISOString() : '';
  const generatedDateJalali = validDate ? formatJalaliDate(date) : '—';
  const generatedAtJalali = validDate ? formatJalaliDateTime(date) : '—';
  const universityTitle = cleanLabel(input.universityTitle, 160) || 'سامانه جامع آفاق';
  const rowCount = Math.max(0, Math.trunc(Number(input.rowCount) || 0));
  const totalRaw = Number(input.total);
  const total = Number.isFinite(totalRaw) && totalRaw >= 0 ? Math.trunc(totalRaw) : rowCount;
  const truncated = Boolean(input.truncated);
  const rawSigners = input.signers === undefined ? DEFAULT_EXPORT_SIGNERS : (input.signers ?? []);
  const signatureLabels = rawSigners.map(s => cleanLabel(s, 80)).filter(Boolean);
  const watermarkText = `${universityTitle} — ${title} — نسخه ${faDigits(version)} — ${generatedDateJalali}`;
  return {
    title,
    kind,
    version,
    generatedAtIso,
    generatedAtJalali,
    generatedDateJalali,
    watermarkText,
    universityTitle,
    rowCount,
    total,
    truncated,
    signatureLabels,
  };
}

/**
 * نام فایل ایمن و قطعی: بدون مسیر/پسوند تکراری/کاراکتر کنترلی؛ فقط حروف و
 * ارقام یونیکد (از جمله فارسی)، خط تیره و زیرخط. پسوند فقط از فهرست سفید.
 */
export function safeExportFilename(
  base: string,
  format: ReportExportFormat,
  date: Date | string | number = new Date(),
): string {
  const info = formatInfo(format);
  let cleaned = String(base ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '-')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\.+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '');
  if (!cleaned) cleaned = 'report';
  const d = date instanceof Date ? date : new Date(date);
  const validDate = !Number.isNaN(d.getTime());
  const stamp = validDate
    ? d.toISOString().replace(/\.\d{3}Z$/, '').replace(/[-:]/g, '').replace('T', '-')
    : 'nodate';
  return `${cleaned}_${stamp}.${info.extension}`;
}

/**
 * انتخاب ستون‌ها با حفظ ترتیب اصلی و حذف تکراری‌ها.
 * کلیدهای نامعتبر حذف می‌شوند و اگر هیچ ستونی نماند نتیجه خالی است (fail-closed:
 * هرگز به‌طور پنهان ستون‌های پنهان‌شده/حساس را برنمی‌گرداند).
 */
export function selectReportColumns<T extends { key: string }>(
  columns: readonly T[],
  selectedKeys?: readonly string[] | null,
): T[] {
  const wanted =
    selectedKeys === undefined || selectedKeys === null || selectedKeys.length === 0
      ? null
      : new Set(selectedKeys.map(k => String(k)));
  const seen = new Set<string>();
  const out: T[] = [];
  for (const column of columns) {
    if (wanted && !wanted.has(column.key)) continue;
    if (seen.has(column.key)) continue;
    seen.add(column.key);
    out.push(column);
  }
  return out;
}

/** ستون‌هایی که مقدارشان در خروجی باید عدد خام بماند (قابل جمع در صفحه‌گسترده) */
export function isNumericReportFormat(format?: string): boolean {
  return format === 'MONEY' || format === 'AMOUNT' || format === 'NUMBER' || format === 'YEAR';
}

/** مقدار عددی خام یا null اگر ستون عددی نیست/مقدار نامعتبر است */
export function numericReportValue(value: unknown, format?: string): string | null {
  if (!isNumericReportFormat(format)) return null;
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : null;
}

/** مقدار یک سلول برای آرایه‌های سازگاری (بدون نقل‌قول CSV؛ متن گارد فرمول دارد) */
export function csvCellValue(value: unknown, format?: string): string {
  if (isNumericReportFormat(format)) return numericReportValue(value, format) ?? '';
  return csvFormulaPrefix(formatReportCell(value, format));
}

/** یک سلول کامل CSV: عددی خام و بدون گارد فرمول؛ متن نقل‌قول‌شده و خنثی‌شده */
export function csvReportCell(value: unknown, format?: string): string {
  if (isNumericReportFormat(format)) {
    const n = numericReportValue(value, format);
    return n === null ? '""' : n;
  }
  return `"${csvCellValue(value, format).replace(/"/g, '""')}"`;
}

export type ReportCsvOptions = {
  /** BOM برای نمایش درست فارسی در صفحه‌گسترده‌ها (پیش‌فرض: بله) */
  bom?: boolean;
  eol?: string;
};

/** ساخت CSV کامل از ستون‌ها و ردیف‌ها (ردیف اول = عنوان ستون‌ها) */
export function buildReportCsv(
  columns: readonly ReportExportColumn[],
  rows: readonly ReportRow[],
  options: ReportCsvOptions = {},
): string {
  const eol = options.eol ?? '\r\n';
  const header = columns.map(c => csvReportCell(c.title)).join(',');
  const body = rows.map(row => columns.map(c => csvReportCell(row[c.key], c.format)).join(',')).join(eol);
  const text = body ? `${header}${eol}${body}` : header;
  return (options.bom ?? true) ? `\ufeff${text}` : text;
}

function xmlEscape(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function htmlEscape(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanSheetName(name: string): string {
  const cleaned = cleanLabel(name, 31)
    .replace(/[\[\]:*?/\\]+/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31)
    .trim();
  return cleaned || 'Report';
}

const SPREADSHEET_BORDERS =
  '<Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#888888"/>' +
  '<Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#888888"/>' +
  '<Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#888888"/>' +
  '<Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#888888"/>';

const SPREADSHEET_STYLES = `<Styles>
<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Top" ss:WrapText="1"/><Font ss:FontName="Tahoma" ss:Size="10"/></Style>
<Style ss:ID="sTitle"><Font ss:Bold="1" ss:Size="14"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style>
<Style ss:ID="sMeta"><Font ss:Size="9" ss:Color="#444444"/><Alignment ss:Horizontal="Right" ss:Vertical="Center" ss:WrapText="1"/></Style>
<Style ss:ID="sHeader"><Font ss:Bold="1"/><Interior ss:Color="#E8E8E8" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/><Borders>${SPREADSHEET_BORDERS}</Borders></Style>
<Style ss:ID="sCell"><Alignment ss:Horizontal="Right" ss:Vertical="Top" ss:WrapText="1"/><Borders>${SPREADSHEET_BORDERS}</Borders></Style>
<Style ss:ID="sNum"><Alignment ss:Horizontal="Right" ss:Vertical="Top"/><Borders>${SPREADSHEET_BORDERS}</Borders></Style>
<Style ss:ID="sTotal"><Font ss:Bold="1"/><Interior ss:Color="#F0F0F0" ss:Pattern="Solid"/><Alignment ss:Horizontal="Right" ss:Vertical="Top"/><Borders>${SPREADSHEET_BORDERS}</Borders></Style>
<Style ss:ID="sTotalNum"><Font ss:Bold="1"/><Interior ss:Color="#F0F0F0" ss:Pattern="Solid"/><Alignment ss:Horizontal="Right" ss:Vertical="Top"/><Borders>${SPREADSHEET_BORDERS}</Borders></Style>
</Styles>`;

function spreadsheetDataCell(
  value: unknown,
  format: string | undefined,
  textStyle: string,
  numberStyle: string,
): string {
  if (isNumericReportFormat(format)) {
    const n = numericReportValue(value, format);
    if (n === null) return `<Cell ss:StyleID="${textStyle}"/>`;
    return `<Cell ss:StyleID="${numberStyle}"><Data ss:Type="Number">${n}</Data></Cell>`;
  }
  const text = csvFormulaPrefix(formatReportCell(value, format));
  return `<Cell ss:StyleID="${textStyle}"><Data ss:Type="String">${xmlEscape(text)}</Data></Cell>`;
}

export type SpreadsheetBuildInput = {
  columns: readonly ReportExportColumn[];
  rows: readonly ReportRow[];
  meta?: ReportExportMeta;
  totals?: ReportRow;
};

/** ساخت صفحه‌گستردهٔ XML (SpreadsheetML) بدون هیچ وابستگی جدید */
export function buildSpreadsheetXml(input: SpreadsheetBuildInput): string {
  const { columns, rows, meta, totals } = input;
  const rowsXml: string[] = [];
  const mergeAcross = columns.length > 1 ? ` ss:MergeAcross="${columns.length - 1}"` : '';

  if (meta) {
    const metaLine =
      `تاریخ تهیۀ گزارش: ${meta.generatedAtJalali} — نسخه: ${faDigits(meta.version)} — ` +
      `تعداد ردیف‌ها: ${faDigits(meta.rowCount)}` +
      (meta.truncated ? ` از ${faDigits(meta.total)} (خروجی ناقص)` : '');
    rowsXml.push(
      `<Row><Cell ss:StyleID="sTitle"${mergeAcross}><Data ss:Type="String">${xmlEscape(meta.title)}</Data></Cell></Row>`,
    );
    rowsXml.push(
      `<Row><Cell ss:StyleID="sMeta"${mergeAcross}><Data ss:Type="String">${xmlEscape(metaLine)}</Data></Cell></Row>`,
    );
    rowsXml.push(
      `<Row><Cell ss:StyleID="sMeta"${mergeAcross}><Data ss:Type="String">${xmlEscape(meta.watermarkText)}</Data></Cell></Row>`,
    );
    rowsXml.push('<Row/>');
  }

  const headerCells = columns
    .map(
      c =>
        `<Cell ss:StyleID="sHeader"><Data ss:Type="String">${xmlEscape(csvFormulaPrefix(c.title))}</Data></Cell>`,
    )
    .join('');
  rowsXml.push(`<Row>${headerCells}</Row>`);

  for (const row of rows) {
    rowsXml.push(`<Row>${columns.map(c => spreadsheetDataCell(row[c.key], c.format, 'sCell', 'sNum')).join('')}</Row>`);
  }
  if (totals) {
    rowsXml.push(
      `<Row>${columns.map(c => spreadsheetDataCell(totals[c.key], c.format, 'sTotal', 'sTotalNum')).join('')}</Row>`,
    );
  }

  const columnCount = Math.max(1, columns.length);
  const sheetName = cleanSheetName(meta?.title || 'Report');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
    'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    SPREADSHEET_STYLES +
    `<Worksheet ss:Name="${xmlEscape(sheetName)}">` +
    `<Table ss:ExpandedColumnCount="${columnCount}" ss:ExpandedRowCount="${rowsXml.length}" ss:DefaultRowHeight="15">` +
    rowsXml.join('') +
    '</Table></Worksheet></Workbook>'
  );
}

export type ReportPrintHtmlInput = {
  columns: readonly ReportExportColumn[];
  rows: readonly ReportRow[];
  meta: ReportExportMeta;
  subtitle?: string;
  summary?: string;
  totals?: ReportRow;
  includeSignatures?: boolean;
  orientation?: 'portrait' | 'landscape';
};

/** ساخت نمای HTML مستقل و آمادهٔ چاپ (RTL) با واترمارک، نسخه، تاریخ و امضای اختیاری */
export function buildReportPrintHtml(input: ReportPrintHtmlInput): string {
  const { columns, rows, meta } = input;
  const displayCols = columns.filter(c => c.line !== 'bottom');
  const orientation = input.orientation ?? (displayCols.length >= 7 ? 'landscape' : 'portrait');
  const signs = input.includeSignatures === false ? [] : meta.signatureLabels;

  const pairBottom = (column: ReportExportColumn): ReportExportColumn | undefined =>
    column.pair ? columns.find(x => x.pair === column.pair && x.line === 'bottom') : undefined;

  const renderCell = (row: ReportRow, column: ReportExportColumn): string => {
    const bottom = pairBottom(column);
    if (bottom) {
      const topText = formatReportCell(row[column.key], column.format);
      const bottomText = formatReportCell(row[bottom.key], bottom.format);
      return `<td class="pair" dir="ltr"><div>${htmlEscape(topText)}</div><div>${htmlEscape(bottomText)}</div></td>`;
    }
    const formatted = formatReportCell(row[column.key], column.format);
    const text = column.format ? formatted : faNum(formatted);
    const numeric = isNumericReportFormat(column.format) || /^[\d\u06F0-\u06F9,.،\s\-−]+$/.test(text);
    return `<td${numeric ? ' class="num" dir="ltr"' : ''}>${htmlEscape(text)}</td>`;
  };

  const headerHtml = displayCols
    .map(c => {
      const bottom = pairBottom(c);
      const label = bottom ? `${c.title} / ${bottom.title}` : c.title;
      return `<th scope="col">${htmlEscape(label)}</th>`;
    })
    .join('');

  const bodyHtml = rows
    .map(row => {
      if (row.__kind === 'band') {
        return `<tr class="band"><td colspan="${Math.max(1, displayCols.length)}">${htmlEscape(row.__label ?? '')}</td></tr>`;
      }
      return `<tr>${displayCols.map(c => renderCell(row, c)).join('')}</tr>`;
    })
    .join('\n');

  const totalsHtml =
    input.totals && displayCols.length
      ? `<tfoot><tr>${displayCols.map(c => renderCell(input.totals as ReportRow, c)).join('')}</tr></tfoot>`
      : '';

  const signsHtml = signs.length
    ? `<div class="signatures">${signs
        .map(
          s =>
            `<div class="sig"><div class="sig-line"></div><div class="sig-label">${htmlEscape(s)}</div></div>`,
        )
        .join('')}</div>`
    : '';

  const subtitleHtml = input.subtitle ? `<div class="sub">${htmlEscape(input.subtitle)}</div>` : '';
  const summaryHtml = input.summary ? `<div class="summary">${htmlEscape(input.summary)}</div>` : '';
  const countText =
    `تعداد ردیف‌ها: ${meta.rowCount.toLocaleString('en-US')}` +
    (meta.truncated ? ` از ${meta.total.toLocaleString('en-US')} (خروجی ناقص)` : '');

  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${htmlEscape(meta.title)}</title>
<style>
  @page { size: A4 ${orientation}; margin: 10mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #f1f5f9; color: #111827; }
  body { font-family: Vazirmatn, Tahoma, sans-serif; direction: rtl; line-height: 1.6; }
  .toolbar { padding: 12px; text-align: center; }
  .toolbar button { border: 0; border-radius: 8px; background: #3730a3; color: #fff; font: inherit; font-weight: 700; padding: 8px 18px; cursor: pointer; }
  .page { position: relative; z-index: 1; max-width: 1180px; margin: 0 auto 24px; background: #fff; padding: 18px; box-shadow: 0 1px 6px rgba(0,0,0,.08); }
  .watermark { position: fixed; inset: 0; z-index: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
  .watermark span { transform: rotate(-32deg); font-size: 42px; font-weight: 800; color: rgba(0,0,0,.075); white-space: nowrap; letter-spacing: .5px; overflow: hidden; max-width: 140vw; }
  .head { border-bottom: 1.5px solid #111; padding-bottom: 8px; margin-bottom: 10px; }
  .brand { font-size: 15px; font-weight: 800; }
  .system { font-size: 11px; color: #4b5563; }
  .title { font-size: 19px; font-weight: 800; margin-top: 6px; }
  .sub { font-size: 12px; color: #374151; }
  .meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 18px; font-size: 12px; margin-top: 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; font-size: 12px; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #6b7280; padding: 4px 6px; text-align: right; vertical-align: top; overflow-wrap: anywhere; }
  th { background: #eef0f3; font-weight: 800; }
  td.num { direction: ltr; text-align: right; font-variant-numeric: tabular-nums; }
  td.pair div + div { border-top: 1px dotted #9ca3af; margin-top: 2px; padding-top: 2px; }
  tr.band td { background: #eceff3; font-weight: 800; }
  tfoot td { background: #f3f4f6; font-weight: 800; border-top: 2px solid #1f2937; }
  .summary { margin-top: 10px; padding-top: 6px; border-top: 1px solid #111; font-size: 12px; font-weight: 700; }
  .signatures { display: flex; justify-content: space-between; gap: 18px; margin-top: 34px; }
  .sig { flex: 1 1 0; text-align: center; font-size: 12px; }
  .sig-line { border-top: 1px solid #374151; margin-bottom: 5px; height: 1px; }
  .foot { margin-top: 18px; padding-top: 6px; border-top: 1px solid #9ca3af; font-size: 11px; color: #374151; text-align: center; }
  @media print {
    html, body { background: #fff; }
    .no-print { display: none !important; }
    .page { max-width: none; margin: 0; padding: 0; box-shadow: none; }
    .watermark span { font-size: 34px; }
  }
</style>
</head>
<body>
<div class="toolbar no-print"><button type="button" onclick="window.print()">چاپ / ذخیرهٔ PDF</button></div>
<div class="watermark" aria-hidden="true"><span>${htmlEscape(meta.watermarkText)}</span></div>
<div class="page">
  <div class="head">
    <div class="brand">${htmlEscape(meta.universityTitle)}</div>
    <div class="system">سامانهٔ جامع مدیریت دانشگاهی آفاق</div>
    <div class="title">${htmlEscape(meta.title)}</div>
    ${subtitleHtml}
    <div class="meta">
      <span>${htmlEscape(countText)}</span>
      <span>نسخه: ${htmlEscape(faNum(meta.version))}</span>
      <span>تاریخ تهیۀ گزارش: ${htmlEscape(meta.generatedAtJalali)}</span>
    </div>
  </div>
  <table>
    <thead><tr>${headerHtml}</tr></thead>
    <tbody>
${bodyHtml}
    </tbody>
    ${totalsHtml}
  </table>
  ${summaryHtml}
  ${signsHtml}
  <div class="foot">${htmlEscape(meta.universityTitle)} — ${htmlEscape(meta.title)} — نسخه ${htmlEscape(faNum(meta.version))} — ${htmlEscape(meta.generatedAtJalali)}</div>
</div>
</body>
</html>`;
}

export type ReportExportAuditInput = {
  universityId: number;
  kind: string;
  format: ReportExportFormat;
  rowCount: number;
  total: number;
  truncated: boolean;
  version?: string;
  columnCount?: number;
};

export type ReportExportAuditDetails = {
  universityId: number;
  kind: string;
  format: ReportExportFormat;
  rowCount: number;
  total: number;
  truncated: boolean;
  version: string;
  columnCount: number;
};

/**
 * جزئیات ممیزی غیرحساس: فقط دامنهٔ دانشگاه، نوع/قالب خروجی، شمارش‌ها و نسخه؛
 * هیچ فیلتری (کد ملی، فهرست دانشجویان، جست‌وجو و…) اینجا ثبت نمی‌شود.
 */
export function buildReportExportAuditDetails(input: ReportExportAuditInput): ReportExportAuditDetails {
  const toCount = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  };
  return {
    universityId: toCount(input.universityId),
    kind: cleanLabel(input.kind, 100) || 'report',
    format: input.format,
    rowCount: toCount(input.rowCount),
    total: toCount(input.total),
    truncated: Boolean(input.truncated),
    version: cleanLabel(input.version, 40) || REPORT_EXPORT_VERSION,
    columnCount: toCount(input.columnCount),
  };
}
