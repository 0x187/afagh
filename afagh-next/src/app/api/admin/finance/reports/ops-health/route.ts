// ══════════════════════════════════════════════════════════════════════
//  گزارش عملیاتی مالی (P1-04) — API اسکوپ‌شده + خروجی CSV کنترل‌شده
//
//  GET /api/admin/finance/reports/ops-health
//    ?section=all|cheques|payments|formulas   (پیش‌فرض all)
//    &format=json|csv                         (پیش‌فرض json)
//    &studentId=<عدد مثبت>                     (drill-down امن یک دانشجو)
//
//  🔒 کنترل‌ها:
//   • نقش‌های مجاز: ADMIN | FINANCE_EXPERT | FINANCE | CASHIER
//   • دانشگاه فعال باید واقعی باشد (isRealUniversityId)
//   • بخش و فرمت فقط از فهرست سفید پذیرفته می‌شوند
//   • studentId فقط در محدودهٔ همان دانشگاه (مالکیت در لایهٔ داده بررسی می‌شود)
//   • خروجی CSV: BOM + Content-Disposition attachment + گارد تزریق فرمول
//   • هیچ پیام خام خطا/دیتابیس به کلاینت برنمی‌گردد؛ Cache-Control: no-store
// ══════════════════════════════════════════════════════════════════════

import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { buildOpsHealthCsv } from '@/lib/finance-reports/ops-health';
import {
  loadOpsHealthReport,
  OPS_HEALTH_SECTIONS,
  type OpsHealthSection,
} from '@/lib/finance-reports/ops-health-data';
import { CSV_CONTENT_TYPE, makeExportFilename } from '@/lib/export-doc';

export const dynamic = 'force-dynamic';

const ROLES: string[] = ['ADMIN', 'FINANCE_EXPERT', 'FINANCE', 'CASHIER'];
const FORMATS = ['json', 'csv'] as const;
type OpsHealthFormat = (typeof FORMATS)[number];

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

function parsePositiveInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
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
    const sectionRaw = (url.searchParams.get('section') || 'all').trim();
    if (!(OPS_HEALTH_SECTIONS as readonly string[]).includes(sectionRaw)) {
      return jsonError('بخش گزارش نامعتبر است (all، cheques، payments یا formulas)', 400);
    }
    const section = sectionRaw as OpsHealthSection;

    const formatRaw = (url.searchParams.get('format') || 'json').trim().toLowerCase();
    if (!(FORMATS as readonly string[]).includes(formatRaw)) {
      return jsonError('فرمت خروجی نامعتبر است (json یا csv)', 400);
    }
    const format = formatRaw as OpsHealthFormat;

    const sidRaw = (url.searchParams.get('studentId') ?? '').trim();
    let studentId: number | null = null;
    if (sidRaw) {
      studentId = parsePositiveInt(sidRaw);
      if (studentId === null) return jsonError('شناسه دانشجو نامعتبر است', 400);
    }

    // 🔒 مالکیت دانشجو (در صورت ارسال studentId) در همین لایه بررسی می‌شود؛
    //    null یعنی «یافت نشد یا متعلق به این دانشگاه نیست» — بدون افشای تفاوت.
    const report = await loadOpsHealthReport({ universityId: uni.id, studentId, section });
    if (!report) return jsonError('دانشجو یافت نشد', 404);

    const headers = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });

    if (format === 'csv') {
      const csv = buildOpsHealthCsv(report);
      headers.set('Content-Type', `${CSV_CONTENT_TYPE}; charset=utf-8`);
      headers.set(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(makeExportFilename(`finance-ops-health-${section}`, 'csv'))}`,
      );
      return new Response('\ufeff' + csv, { status: 200, headers });
    }

    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(report), { status: 200, headers });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === 'NEXT_REDIRECT' || msg === 'NEXT_NOT_FOUND') throw e;
    console.error('[api] finance/reports/ops-health failed:', msg || e);
    return jsonError('خطای داخلی سرور', 500);
  }
}
