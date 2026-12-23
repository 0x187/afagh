import 'server-only';

import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  thesis_supervisor_quotas,
  thesis_supervisor_research_areas,
} from '@/db/schema';
import { getBool } from '@/lib/settings';
import { THESIS_SETTING_KEYS } from './types';

const fail = (error: string) => ({ ok: false as const, error });

export type ResearchAreaRow = {
  id: number;
  quotaId: number | null;
  supervisorStaffId: number;
  academicYear: number;
  majorId: number;
  title: string;
  description: string | null;
  keywords: string | null;
  isActive: boolean;
  sortOrder: number;
};

function toRow(r: typeof thesis_supervisor_research_areas.$inferSelect): ResearchAreaRow {
  return {
    id: r.id,
    quotaId: r.quotaId,
    supervisorStaffId: r.supervisorStaffId,
    academicYear: r.academicYear,
    majorId: r.majorId,
    title: r.title,
    description: r.description,
    keywords: r.keywords,
    isActive: r.isActive === 1,
    sortOrder: r.sortOrder,
  };
}

export async function listResearchAreas(input: {
  universityId: number;
  supervisorStaffId: number;
  academicYear?: number | null;
  includeInactive?: boolean;
}): Promise<ResearchAreaRow[]> {
  const where = [
    eq(thesis_supervisor_research_areas.universityId, input.universityId),
    eq(thesis_supervisor_research_areas.supervisorStaffId, input.supervisorStaffId),
  ];
  if (input.academicYear) where.push(eq(thesis_supervisor_research_areas.academicYear, input.academicYear));
  if (!input.includeInactive) where.push(eq(thesis_supervisor_research_areas.isActive, 1));

  const rows = await db
    .select()
    .from(thesis_supervisor_research_areas)
    .where(and(...where))
    .orderBy(asc(thesis_supervisor_research_areas.sortOrder), asc(thesis_supervisor_research_areas.title));
  return rows.map(toRow);
}

/** حوزه‌های فعال یک سهمیهٔ مشخص — برای فرم درخواست دانشجو. */
export async function listActiveAreasForQuota(quotaId: number): Promise<ResearchAreaRow[]> {
  const rows = await db
    .select()
    .from(thesis_supervisor_research_areas)
    .where(and(
      eq(thesis_supervisor_research_areas.quotaId, quotaId),
      eq(thesis_supervisor_research_areas.isActive, 1),
    ))
    .orderBy(asc(thesis_supervisor_research_areas.sortOrder), asc(thesis_supervisor_research_areas.title));
  return rows.map(toRow);
}

/**
 * ثبت حوزهٔ پژوهشی جدید.
 * فقط برای سهمیهٔ تأییدشدهٔ خودِ استاد و در سال تحصیلی همان سهمیه مجاز است.
 * انتخاب حوزه توسط دانشجو اختیاری می‌ماند؛ این تابع فقط دایرکتوری را می‌سازد.
 */
export async function createResearchArea(input: {
  universityId: number;
  supervisorStaffId: number;
  quotaId: number;
  title: string;
  description?: string | null;
  keywords?: string | null;
  sortOrder?: number | null;
}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const enabled = await getBool(THESIS_SETTING_KEYS.researchAreasEnabled).catch(() => true);
  if (!enabled) return fail('مدیریت حوزه‌های پژوهشی در تنظیمات سامانه غیرفعال است.');

  const title = input.title?.trim();
  if (!title) return fail('عنوان حوزهٔ پژوهشی الزامی است.');
  if (title.length > 200) return fail('عنوان حوزهٔ پژوهشی حداکثر ۲۰۰ نویسه است.');

  const [quota] = await db
    .select()
    .from(thesis_supervisor_quotas)
    .where(and(
      eq(thesis_supervisor_quotas.id, input.quotaId),
      eq(thesis_supervisor_quotas.universityId, input.universityId),
      eq(thesis_supervisor_quotas.supervisorStaffId, input.supervisorStaffId),
    ))
    .limit(1);

  if (!quota) return fail('سهمیهٔ انتخابی برای شما یافت نشد.');
  if (quota.status !== 'APPROVED') return fail('فقط پس از تأیید سهمیه می‌توانید حوزهٔ پژوهشی ثبت کنید.');

  try {
    const [created] = await db.insert(thesis_supervisor_research_areas).values({
      universityId: input.universityId,
      quotaId: quota.id,
      supervisorStaffId: input.supervisorStaffId,
      academicYear: quota.academicYear,
      majorId: quota.majorId,
      title,
      description: input.description?.trim() || null,
      keywords: input.keywords?.trim() || null,
      isActive: 1,
      sortOrder: Math.trunc(Number(input.sortOrder ?? 0)) || 0,
    }).returning({ id: thesis_supervisor_research_areas.id });
    return { ok: true as const, id: created.id };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ثبت حوزهٔ پژوهشی.');
  }
}

export async function updateResearchArea(input: {
  id: number;
  universityId: number;
  supervisorStaffId: number;
  title?: string;
  description?: string | null;
  keywords?: string | null;
  isActive?: boolean;
  sortOrder?: number | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const [area] = await db
    .select()
    .from(thesis_supervisor_research_areas)
    .where(and(
      eq(thesis_supervisor_research_areas.id, input.id),
      eq(thesis_supervisor_research_areas.universityId, input.universityId),
      eq(thesis_supervisor_research_areas.supervisorStaffId, input.supervisorStaffId),
    ))
    .limit(1);
  if (!area) return fail('حوزهٔ پژوهشی یافت نشد.');

  const title = input.title === undefined ? area.title : input.title.trim();
  if (!title) return fail('عنوان حوزهٔ پژوهشی الزامی است.');
  if (title.length > 200) return fail('عنوان حوزهٔ پژوهشی حداکثر ۲۰۰ نویسه است.');

  try {
    await db.update(thesis_supervisor_research_areas).set({
      title,
      description: input.description === undefined ? area.description : (input.description?.trim() || null),
      keywords: input.keywords === undefined ? area.keywords : (input.keywords?.trim() || null),
      isActive: input.isActive === undefined ? area.isActive : (input.isActive ? 1 : 0),
      sortOrder: input.sortOrder === undefined ? area.sortOrder : (Math.trunc(Number(input.sortOrder)) || 0),
      updatedAt: new Date(),
    }).where(eq(thesis_supervisor_research_areas.id, area.id));
    return { ok: true as const };
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'خطا در ویرایش حوزهٔ پژوهشی.');
  }
}

/** غیرفعال‌سازی نرم — رکورد برای سابقهٔ درخواست‌های قبلی حفظ می‌شود. */
export async function deactivateResearchArea(input: {
  id: number;
  universityId: number;
  supervisorStaffId: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return updateResearchArea({ ...input, isActive: false });
}
