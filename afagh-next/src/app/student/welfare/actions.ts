'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { submitWelfareRequest } from '@/lib/welfare-server';

export async function submitWelfareRequestAction(formData: FormData) {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) redirect(`/student/welfare?err=${encodeURIComponent('پرونده دانشجویی یافت نشد.')}`);
  if (!me.universityId) redirect(`/student/welfare?err=${encodeURIComponent('دانشگاه دانشجو نامشخص است.')}`);

  const kind = String(formData.get('kind') ?? '');
  const title = String(formData.get('title') ?? '');
  const details = String(formData.get('details') ?? '');

  const res = await submitWelfareRequest({
    userId: user.id,
    studentId: me.id,
    universityId: me.universityId,
    kind,
    title,
    details,
  });

  if (!res.ok) {
    redirect(`/student/welfare?err=${encodeURIComponent(res.error)}`);
  }

  revalidatePath('/student/welfare');
  redirect('/student/welfare?ok=1');
}
