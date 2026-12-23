import { getSessionUser } from '@/lib/auth';
import GradingClient from './GradingClient';

export const dynamic = 'force-dynamic';

export default async function GradingPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return null;
  const { id } = await params;
  const examId = Number(id);
  if (!Number.isFinite(examId) || examId <= 0) return null;
  return <GradingClient examId={examId} />;
}
