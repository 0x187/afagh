import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { db } from '@/db';
import { z } from 'zod';
import { teaching_coefficients } from '@/db/schema';
import { and, eq, isNull, or } from 'drizzle-orm';
import { getCurrentUniversity } from '@/lib/university-scope';
import { assertCsrf } from '@/lib/security';
import { jsonObjectSchema, parseJsonBody } from '@/lib/api-validation';

const coefficientSchema = z.object({
  ruleName: z.string().trim().min(1).max(100),
  multiplier: z.coerce.number().min(0).max(9.99),
});

export async function GET() {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const uni = await getCurrentUniversity().catch(() => null);
    const rows = await db.select().from(teaching_coefficients)
      .where(uni ? or(eq(teaching_coefficients.universityId, uni.id), isNull(teaching_coefficients.universityId)) : undefined);
    return NextResponse.json({ ok: true, coefficients: rows });
  } catch (err) {
    // 🔒 پیام خام به کلاینت برنمی‌گردد — فقط لاگ سرور.
    console.error('[api] payroll/coefficients GET failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'خطای ناشناخته' }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  // 🔒 گیت CSRF — این مسیر هیچ گیت same-origin نداشت، یعنی تغییر ضریب
  //    حق‌التدریس با یک POST سایه‌ای از صفحهٔ مهاجم ممکن بود.
  const csrf = assertCsrf(req);
  if (csrf) return csrf;
  try {
    const user = await requireRole(['ADMIN']);
    const rawParsed = await parseJsonBody(req, jsonObjectSchema);
    if (!rawParsed.ok) return rawParsed.response;
    const result = coefficientSchema.safeParse(rawParsed.data);
    if (!result.success) {
      return NextResponse.json({ ok: false, error: 'پارامتر‌های نامعتبر' }, { status: 400 });
    }
    const { ruleName, multiplier } = result.data;
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return NextResponse.json({ ok: false, error: 'دانشگاه فعال نامشخص است.' }, { status: 400 });
    const uniScope = or(eq(teaching_coefficients.universityId, uni.id), isNull(teaching_coefficients.universityId));

    const existing = await db
      .select()
      .from(teaching_coefficients)
      .where(and(eq(teaching_coefficients.ruleName, ruleName), uniScope))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(teaching_coefficients)
        .set({ multiplier: String(multiplier) })
        .where(and(eq(teaching_coefficients.ruleName, ruleName), uniScope));
    } else {
      await db.insert(teaching_coefficients).values({ universityId: uni.id, ruleName, multiplier: String(multiplier) });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    // 🔒 پیام خام به کلاینت برنمی‌گردد — فقط لاگ سرور.
    console.error('[api] payroll/coefficients POST failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'خطای ناشناخته' }, { status: 401 });
  }
}