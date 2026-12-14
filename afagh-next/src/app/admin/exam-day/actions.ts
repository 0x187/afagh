'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { enrollments, online_exam_defs } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { auditChain } from '@/lib/audit-chain';

/**
 * حذف (DROPPED) غایبین یک آزمون — فقط ADMIN، فقط پس از پایان آزمون، و همیشه
 * با ذکر مصوبهٔ شورای آموزشی (شماره/تاریخ) که در ممیزی ثبت میشود.
 *
 * چرا حذفِ نرم (status='DROPPED') و نه DELETE ردیف: ثبتنام سند مالی/کارنامه
 * است؛ حذف فیزیکی ردیف، سابقهٔ غیبت را از بین میبرد و خلاف ممیزی است.
 * ردیفِ DROPPED در همهٔ گزارشها «ثبتنامی» حساب نمیشود و با ثبتِ مصوبه
 * قابلِ پیگیری و بازگشت است.
 */
export async function removeAbsenteesAction(formData: FormData): Promise<void> {
  const examId = Number(formData.get('examId') ?? 0);
  const resolution = String(formData.get('resolution') ?? '').trim();
  const back = `/admin/exam-day`;

  let error: string | null = null;
  let okMsg: string | null = null;
  try {
    const user = await requireRole(['ADMIN']);
    if (!Number.isFinite(examId) || examId <= 0) throw new Error('شناسهٔ آزمون نامعتبر است.');
    if (resolution.length < 5) throw new Error('شماره/متن مصوبهٔ شورای آموزشی را وارد کنید (حداقل ۵ نویسه).');

    const [exam] = await db.select({
      id: online_exam_defs.id,
      endAt: online_exam_defs.endAt,
      status: online_exam_defs.status,
    }).from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
    if (!exam) throw new Error('آزمون پیدا نشد.');
    if (exam.endAt && exam.endAt.getTime() > Date.now()) {
      throw new Error('آزمون هنوز تمام نشده است؛ حذف غایبین فقط پس از پایان آزمون مجاز است.');
    }

    const absent = await db.execute(sql`
      select distinct en.id
      from "enrollments" en
      join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
      where eo."examId" = ${examId}
        and en.status <> 'DROPPED'
        and not exists (
          select 1 from "online_exam_attempts" a
          where a."examId" = ${examId} and a."studentId" = en."studentId"
        )
    `);
    const ids = (absent.rows as { id: number }[]).map(r => Number(r.id));
    if (ids.length === 0) {
      okMsg = 'غایبی برای حذف نبود؛ همهٔ ثبتنامیها تلاش داشتهاند.';
    } else {
      await db.transaction(async (tx) => {
        await tx.update(enrollments)
          .set({ status: 'DROPPED', enrollOverrideReason: `حذف غایب آزمون آنلاین — مصوبهٔ شورای آموزشی: ${resolution}` })
          .where(inArray(enrollments.id, ids));
        await auditChain(tx, user.id, 'EXAM_ABSENTEE_REMOVE', 'online_exam_defs', examId, {
          removed: ids.length, enrollmentIds: ids.slice(0, 200), resolution,
        });
      });
      okMsg = `${ids.length} ثبتنامی غایب به وضعیت DROPPED رفت — مصوبه: ${resolution}`;
    }
    revalidatePath('/admin/exam-day');
    revalidatePath('/admin/online-exams');
  } catch (e) {
    error = e instanceof Error ? e.message : 'عملیات ناموفق بود.';
  }

  if (error) redirect(`/admin/exam-day?error=${encodeURIComponent(error)}`);
  redirect(`/admin/exam-day?msg=${encodeURIComponent(okMsg ?? 'انجام شد.')}`);
}
