// ══════════════════════════════════════════════════════════════════════
//  خروجی چندقالبی مرکز گزارش‌ها (P1-07)
//
//  GET /api/admin/reports/export?kind=<kind>&format=csv|xls|print
//      &columns=key1,key2   (اختیاری — همان ستون‌های انتخابی کاربر)
//      &signatures=0|1      (اختیاری — امضای اختیاری در نمای چاپی)
//      + فیلترهای سفید گزارش (term, status, facultyId, …)
//
//  🔒 کنترل‌ها:
//   • نقش‌های مجاز مراکز گزارش (همان فهرست اکشن‌های سرور)
//   • دانشگاه فعال باید واقعی باشد؛ دانشگاه از ورودی گرفته نمی‌شود
//   • فرمت/کلید ستون‌ها فقط از فهرست سفید؛ فیلترهای حساس/کنترلی پذیرفته نمی‌شوند
//   • هر خروجی از مسیر exportReport (با گارد مجوز گزارش و ممیزی غیرحساس) می‌آید
//   • هدرهای no-store/nosniff + نام فایل ایمن UTF-8؛ خطای خام به کلاینت نمی‌رود
// ══════════════════════════════════════════════════════════════════════

import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { exportReport } from '@/app/admin/reports/actions';
import type { ReportFilters } from '@/app/admin/reports/report-helpers';
import {
  REPORT_EXPORT_FORMATS,
  isReportExportFormat,
  type ReportExportFormat,
} from '@/lib/report-export-core';

export const dynamic = 'force-dynamic';

const ROLES: string[] = [
  'ADMIN',
  'EDU_EXPERT',
  'ARCHIVE_EXPERT',
  'MILITARY_OFFICER',
  'FINANCE_EXPERT',
  'FINANCE',
  'CASHIER',
];

const STRING_FILTER_KEYS = new Set([
  'term', 'terms', 'studentCodes', 'gender', 'quotaType', 'extraCols',
  'statusScope', 'status', 'scope', 'q', 'nationalCode', 'miss',
  'courseCode', 'dateFrom', 'dateTo', 'dossierStatus', 'gpaMode', 'gpaTerm',
  'gpaTermFrom', 'gradeStatus', 'ids', 'orderBy', 'professorCode', 'samaCode',
  'staffStatus', 'voucherNo',
]);
const NUMBER_FILTER_KEYS = new Set([
  'degreeId', 'facultyId', 'majorId', 'departmentId', 'entryYear', 'entryTerm',
  'entryYearFrom', 'entryYearTo', 'topN',
]);
const BOOLEAN_FILTER_KEYS = new Set(['onlyDebtors', 'onlyStale', 'showFinance']);

function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function parseFilters(url: URL, universityId: number): ReportFilters {
  const filters: ReportFilters = { page: 1 };
  for (const [key, rawValue] of url.searchParams.entries()) {
    if (key === 'universityId' || key === 'page' || key === 'pageSize') continue;
    const value = rawValue.trim();
    if (STRING_FILTER_KEYS.has(key)) {
      if (value.length <= 4000) filters[key] = value;
      continue;
    }
    if (NUMBER_FILTER_KEYS.has(key)) {
      if (/^\d{1,9}$/.test(value)) filters[key] = Number(value);
      continue;
    }
    if (BOOLEAN_FILTER_KEYS.has(key)) {
      const lowered = value.toLowerCase();
      if (lowered === '1' || lowered === 'true') filters[key] = true;
      else if (lowered === '0' || lowered === 'false' || lowered === '') filters[key] = false;
    }
  }
  // 🔒 دانشگاه همیشه از دامنهٔ فعال سرور؛ پارامتر universityId هرگز خوانده نمی‌شود.
  filters.universityId = universityId;
  return filters;
}

export async function GET(request: Request): Promise<Response> {
  try {
    await requireRole(ROLES);
  } catch {
    return jsonError('دسترسی غیرمجاز', 401);
  }

  try {
    const uni = await getCurrentUniversity();
    if (!isRealUniversityId(uni.id)) return jsonError('دانشگاه فعال یافت نشد', 403);

    const url = new URL(request.url);
    const kind = (url.searchParams.get('kind') || '').trim();
    if (!/^[a-z][a-z0-9-]{1,60}$/.test(kind)) {
      return jsonError('نوع گزارش نامعتبر است', 400);
    }

    const formatRaw = (url.searchParams.get('format') || 'csv').trim().toLowerCase();
    if (!isReportExportFormat(formatRaw) || !(REPORT_EXPORT_FORMATS as readonly string[]).includes(formatRaw)) {
      return jsonError('فرمت خروجی نامعتبر است (csv، xls یا print)', 400);
    }
    const format: ReportExportFormat = formatRaw;

    const columnsRaw = url.searchParams.get('columns');
    let columns: string[] | undefined;
    if (columnsRaw !== null && columnsRaw.trim() !== '') {
      const keys = columnsRaw.split(',').map(k => k.trim()).filter(Boolean);
      if (
        keys.length === 0 ||
        keys.length > 300 ||
        keys.some(k => !/^[\p{L}\p{N}_$-]{1,80}$/u.test(k))
      ) {
        return jsonError('فهرست ستون‌ها نامعتبر است', 400);
      }
      columns = [...new Set(keys)];
    }

    const signaturesRaw = (url.searchParams.get('signatures') || '').trim().toLowerCase();
    const includeSignatures = !(signaturesRaw === '0' || signaturesRaw === 'false' || signaturesRaw === 'no');
    const titleRaw = (url.searchParams.get('title') || '').trim();
    const title = titleRaw ? titleRaw.slice(0, 120) : undefined;

    const filters = parseFilters(url, uni.id);
    const result = await exportReport(kind, filters, {
      format,
      columns,
      title,
      includeSignatures,
    });

    const headers = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    headers.set('Content-Type', result.mimeType);
    const disposition = format === 'print' ? 'inline' : 'attachment';
    headers.set(
      'Content-Disposition',
      `${disposition}; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
    );
    return new Response(result.content, { status: 200, headers });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === 'NEXT_REDIRECT' || msg === 'NEXT_NOT_FOUND') throw e;
    if (msg.includes('دسترسی به این گزارش')) return jsonError('دسترسی به این گزارش داده نشده است', 403);
    if (msg.includes('فرمت خروجی نامعتبر')) return jsonError('فرمت خروجی نامعتبر است (csv، xls یا print)', 400);
    if (msg.includes('ستون انتخاب‌شده')) return jsonError('ستون انتخاب‌شده برای خروجی معتبر نیست', 400);
    console.error('[api] admin/reports/export failed:', msg || e);
    return jsonError('خطای داخلی سرور', 500);
  }
}
