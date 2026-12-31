import { getSessionUser } from '@/lib/auth';
import { redirect } from 'next/navigation';
import AttemptRunner from './AttemptRunner';

export const dynamic = 'force-dynamic';

export default async function AttemptPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await getSessionUser();
  const { attemptId } = await params;
  if (!user) redirect(`/login?next=${encodeURIComponent(`/student/online-exams/attempt/${attemptId}`)}`);
  const id = Number(attemptId);
  if (!Number.isFinite(id) || id <= 0) redirect('/student/online-exams');
  return <AttemptRunner attemptId={id} />;
}
