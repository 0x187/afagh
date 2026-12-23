/**
 * خروجی Excel (CSV) گزارشِ فهرست دانشجویان.
 * همان شرط‌های پیش‌نمایشِ صفحه (`report-data.ts`) — یک منبع، دو مصرف‌کننده.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { requireRoleOrPermission } from '@/lib/permissions-enforcer';
import { getCurrentUniversity } from '@/lib/university-scope';
import { currentExpertFilters, scopedMajorIds } from '@/lib/expert-scope';
import {
  STUDENT_REPORT_PERMS,
  STUDENT_REPORT_ROLES,
  parseStudentReportFilters,
  studentReportCsv,
} from '../report-data';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  let user;
  try {
    // بدون redirect: در route handler خروجی باید JSON/فایل باشد، نه صفحهٔ ورود
    user = await requireRoleOrPermission(
      [...STUDENT_REPORT_ROLES],
      [...STUDENT_REPORT_PERMS],
    );
  } catch {
    return NextResponse.json({ error: 'دسترسی غیرمجاز' }, { status: 403 });
  }

  const sp: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((v, k) => { sp[k] = v; });
  const filters = parseStudentReportFilters(sp);

  const uni = await getCurrentUniversity().catch(() => null);
  let scope: number[] | null = null;
  if (user.roles.includes('EDU_EXPERT')) {
    const eff = await currentExpertFilters().catch(() => null);
    scope = await scopedMajorIds(eff, uni?.id ?? null).catch(() => null);
  }

  const csv = await studentReportCsv(filters, uni?.id ?? null, scope);
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="students-report-${stamp}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
