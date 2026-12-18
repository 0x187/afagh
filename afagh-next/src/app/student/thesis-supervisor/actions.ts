'use server';

import { actionFail } from '@/lib/error-engine';
import { revalidatePath } from 'next/cache';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { getSelectedTerm } from '@/lib/term-scope';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import {
  createSupervisionRequest,
  cancelSupervisionRequest,
  evaluateThesisEligibility,
  reviseReturnedRequest,
  setRequestAttachments,
} from '@/lib/thesis/request-engine';
import { db } from '@/db';
import { document_categories } from '@/db/schema';
import { eq } from 'drizzle-orm';

const PATH = '/student/thesis-supervisor';

const fail = (e: unknown) => actionFail(e, { message: 'در ثبت درخواست استاد راهنما مشکلی پیش آمد. لطفاً دوباره تلاش کنید.' });

async function ctx() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) throw new Error('پروندهٔ دانشجویی شما پیدا نشد. لطفاً دوباره وارد شوید یا با آموزش تماس بگیرید.');
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !isRealUniversityId(uni.id)) throw new Error('دانشگاه فعال مشخص نیست. لطفاً دوباره وارد شوید و دانشگاه خود را انتخاب کنید.');
  const term = await getSelectedTerm(uni.id);
  return { user, me, uni, term };
}

/** دستهٔ پیوست‌های درخواست راهنمایی — مشترک بین همهٔ دانشجویان، فقط بار اول ساخته می‌شود. */
export async function attachmentCategoryAction() {
  try {
    await ctx();
    const TITLE = 'پیوست درخواست راهنمایی';
    const [found] = await db.select({ id: document_categories.id }).from(document_categories)
      .where(eq(document_categories.title, TITLE)).limit(1);
    if (found) return { ok: true as const, categoryId: found.id };
    const [ins] = await db.insert(document_categories).values({ title: TITLE, scope: 'STUDENT' })
      .returning({ id: document_categories.id });
    return { ok: true as const, categoryId: ins.id };
  } catch (e) { return fail(e); }
}

export async function submitSupervisorRequestAction(input: {
  quotaId: number; requestedResearchAreaId?: number | null;
  titleFa: string; titleEn?: string; abstractText?: string; keywords?: string;
  /** پیوست‌های بارگذاری‌شده (پیشینهٔ تحقیق و …) — شناسهٔ سند + برچسب */
  attachments?: { documentId: number; label?: string | null }[];
}) {
  try {
    const { user, me, uni, term } = await ctx();
    if (!term?.id) return { ok: false as const, error: 'ترم انتخاب‌شده نامشخص است.' };
    const eligibility = await evaluateThesisEligibility({ studentId: me.id, termId: term.id });
    const res = await createSupervisionRequest({
      studentId: me.id,
      universityId: uni.id,
      quotaId: Number(input.quotaId),
      termId: term.id,
      requestedResearchAreaId: input.requestedResearchAreaId ?? null,
      titleFa: input.titleFa,
      titleEn: input.titleEn,
      abstractText: input.abstractText,
      keywords: input.keywords,
      actorUserId: user.id,
      eligibility,
    });
    if (res.ok && Array.isArray(input.attachments) && input.attachments.length > 0) {
      const att = await setRequestAttachments({
        requestId: res.requestId,
        studentId: me.id,
        universityId: uni.id,
        items: input.attachments,
      });
      if (!att.ok) return { ok: true as const, requestId: res.requestId, warning: att.error };
    }
    if (res.ok) { revalidatePath(PATH); revalidatePath('/student/thesis-proposal'); revalidatePath('/professor/thesis-requests'); }
    return res;
  } catch (e) { return fail(e); }
}

/** اصلاح و ارسال مجدد درخواستِ ارجاع‌شده (RETURNED → SUBMITTED). */
export async function reviseSupervisorRequestAction(input: {
  requestId: number;
  titleFa?: string;
  titleEn?: string;
  abstractText?: string;
  keywords?: string;
  attachments?: { documentId: number; label?: string | null }[];
}) {
  try {
    const { user, me, uni } = await ctx();
    const res = await reviseReturnedRequest({
      requestId: Number(input.requestId),
      universityId: uni.id,
      studentId: me.id,
      actorUserId: user.id,
      titleFa: input.titleFa,
      titleEn: input.titleEn,
      abstractText: input.abstractText,
      keywords: input.keywords,
    });
    if (res.ok && Array.isArray(input.attachments)) {
      await setRequestAttachments({
        requestId: Number(input.requestId),
        studentId: me.id,
        universityId: uni.id,
        items: input.attachments,
      });
    }
    if (res.ok) { revalidatePath(PATH); revalidatePath('/professor/thesis-requests'); }
    return res;
  } catch (e) { return fail(e); }
}

export async function cancelSupervisorRequestAction(input: { requestId: number }) {
  try {
    const { user, me, uni } = await ctx();
    const res = await cancelSupervisionRequest({
      requestId: Number(input.requestId),
      universityId: uni.id,
      studentId: me.id,
      actorUserId: user.id,
    });
    if (res.ok) revalidatePath(PATH);
    return res;
  } catch (e) { return fail(e); }
}
