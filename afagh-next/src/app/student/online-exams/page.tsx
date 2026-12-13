import { getSessionUser, getStudentByUser } from '@/lib/auth';
import { listStudentExams } from '@/lib/online-exam-attempt-engine';
import StudentExamsClient from './StudentExamsClient';

export const dynamic = 'force-dynamic';

export default async function StudentOnlineExamsPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const me = await getStudentByUser(user.id);
  if (!me) return null;

  const rows = await listStudentExams(user.id);
  return <StudentExamsClient rows={rows} />;
}
