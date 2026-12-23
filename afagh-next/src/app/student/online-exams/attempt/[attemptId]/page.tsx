import { getSessionUser } from '@/lib/auth';
import AttemptRunner from './AttemptRunner';

export const dynamic = 'force-dynamic';

export default async function AttemptPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const user = await getSessionUser();
  if (!user) return null;
  const { attemptId } = await params;
  const id = Number(attemptId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return <AttemptRunner attemptId={id} />;
}
