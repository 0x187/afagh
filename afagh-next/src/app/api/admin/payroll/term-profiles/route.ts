import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { db } from '@/db';
import { z } from 'zod';
import { academic_terms, professor_term_profiles } from '@/db/schema';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { getCurrentUniversity } from '@/lib/university-scope';
import { jsonObjectSchema, parseJsonBody } from '@/lib/api-validation';

/**
 * مشخصات ترمی استاد (مهاجرت 0155) — رتبه/پایه هر نیمسال.
 * اگر برای استادی در ترم سطر ثبت نشده باشد، موتور از پروندهٔ استاد می‌خواند.
 */

const profileSchema = z.object({
  staffId: z.coerce.number().int().positive(),
  academicRank: z.string().trim().max(50).nullable().optional(),
  academicBase: z.string().trim().max(20).nullable().optional(),
});

async function currentTermId(): Promise<number | null> {
  const rows = await db.select({ id: academic_terms.id })
    .from(academic_terms)
    .where(eq(academic_terms.isCurrent, 1))
    .limit(1);
  return rows[0]?.id ?? null;
}

/** اساتیدی که در ترم جاری تدریس دارند + مقادیر پروندهٔ آن‌ها */
async function termStaffOptions() {
  const res = await db.execute(sql`
    select distinct s.id as "staffId", s."staffCode" as "staffCode",
           s."academicRank" as "academicRank", s."academicBase" as "academicBase",
           trim(concat(u."firstName", ' ', u."lastName")) as "name"
    from staff s
    join users u on u.id = s."userId"
    where (
      exists (
        select 1 from course_offerings o join academic_terms t on t.id = o."termId"
        where t."isCurrent" = 1 and o."isActive" = 1 and o."professorId" = s.id
      )
      or exists (
        select 1 from offering_professors op
        join course_offerings o2 on o2.id = op."offeringId"
        join academic_terms t2 on t2.id = o2."termId"
        where t2."isCurrent" = 1 and o2."isActive" = 1 and op."staffId" = s.id
      )
    )
    order by 5
  `);
  return (res.rows ?? []) as Array<{
    staffId: number; staffCode: string | null; academicRank: string | null;
    academicBase: string | null; name: string;
  }>;
}

export async function GET() {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'FINANCE_EXPERT', 'FINANCE']);
    const uni = await getCurrentUniversity().catch(() => null);
    const termId = await currentTermId();
    if (!termId) return NextResponse.json({ ok: true, termId: null, profiles: [], staffOptions: [] });
    const rows = await db
      .select()
      .from(professor_term_profiles)
      .where(and(
        eq(professor_term_profiles.termId, termId),
        uni ? or(eq(professor_term_profiles.universityId, uni.id), isNull(professor_term_profiles.universityId)) : undefined,
      ))
      .orderBy(professor_term_profiles.id);
    const staffOptions = await termStaffOptions();
    return NextResponse.json({ ok: true, termId, profiles: rows, staffOptions });
  } catch (err) {
    console.error('[api] payroll/term-profiles GET failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'خطای ناشناخته' }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrf = assertCsrf(req);
    if (csrf) return csrf;
    await requireRole(['ADMIN', 'EDU_EXPERT', 'FINANCE_EXPERT', 'FINANCE']);
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return NextResponse.json({ ok: false, error: 'دانشگاه فعال نامشخص است.' }, { status: 400 });
    const termId = await currentTermId();
    if (!termId) return NextResponse.json({ ok: false, error: 'ترم جاری مشخص نیست.' }, { status: 400 });

    const rawParsed = await parseJsonBody(req, jsonObjectSchema);
    if (!rawParsed.ok) return rawParsed.response;
    const parsed = profileSchema.safeParse(rawParsed.data);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? 'داده نامعتبر است.' }, { status: 400 });
    }
    const v = parsed.data;
    const rank = v.academicRank == null || String(v.academicRank).trim() === ''
      ? null
      : String(v.academicRank).trim();
    const base = v.academicBase == null || String(v.academicBase).trim() === ''
      ? null
      : String(v.academicBase).trim();
    if (rank == null && base == null) {
      return NextResponse.json({ ok: false, error: 'دست‌کم رتبه یا پایه باید پر شود؛ در غیر این صورت سطری ثبت نکنید.' }, { status: 400 });
    }

    const [existing] = await db.select({ id: professor_term_profiles.id })
      .from(professor_term_profiles)
      .where(and(eq(professor_term_profiles.termId, termId), eq(professor_term_profiles.staffId, v.staffId)))
      .limit(1);

    if (existing) {
      await db.update(professor_term_profiles).set({
        academicRank: rank,
        academicBase: base,
        updatedAt: new Date(),
      }).where(eq(professor_term_profiles.id, existing.id));
      return NextResponse.json({ ok: true, id: existing.id });
    }

    const [row] = await db.insert(professor_term_profiles).values({
      termId,
      staffId: v.staffId,
      academicRank: rank,
      academicBase: base,
      universityId: uni.id,
    }).returning({ id: professor_term_profiles.id });
    return NextResponse.json({ ok: true, id: row?.id ?? null });
  } catch (err) {
    console.error('[api] payroll/term-profiles POST failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'خطای ناشناخته' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const csrf = assertCsrf(req);
    if (csrf) return csrf;
    await requireRole(['ADMIN', 'EDU_EXPERT', 'FINANCE_EXPERT', 'FINANCE']);
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return NextResponse.json({ ok: false, error: 'دانشگاه فعال نامشخص است.' }, { status: 400 });
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ ok: false, error: 'invalid_id' }, { status: 400 });
    }
    const [own] = await db.select({ universityId: professor_term_profiles.universityId })
      .from(professor_term_profiles).where(eq(professor_term_profiles.id, id)).limit(1);
    if (!own) return NextResponse.json({ ok: false, error: 'سطر یافت نشد.' }, { status: 404 });
    if (own.universityId !== null && own.universityId !== uni.id) {
      return NextResponse.json({ ok: false, error: 'سطر متعلق به دانشگاه دیگری است.' }, { status: 403 });
    }
    await db.delete(professor_term_profiles).where(and(
      eq(professor_term_profiles.id, id),
      or(eq(professor_term_profiles.universityId, uni.id), isNull(professor_term_profiles.universityId)),
    ));
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api] payroll/term-profiles DELETE failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'خطای ناشناخته' }, { status: 500 });
  }
}
