import { getSessionUser, getStudentByUser } from '@/lib/auth';
import { listStudentExams } from '@/lib/online-exam-attempt-engine';
import StudentExamsClient from './StudentExamsClient';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

export default async function StudentOnlineExamsPage() {
  const user = await getSessionUser();
  if (!user) return null;
  const me = await getStudentByUser(user.id);
  if (!me) return null;

  const rows = await listStudentExams(user.id);
  const active = rows.filter((r: any) => r.status === 'PUBLISHED' || r.status === 'ACTIVE' || r.status === 'IN_PROGRESS').length;
  const done = rows.filter((r: any) => r.status === 'SUBMITTED' || r.status === 'GRADED' || r.status === 'COMPLETED').length;
  const fa = (n: number) => n.toLocaleString('fa-IR');
  return (
    <div className="space-y-4">
      <PanelHero
        tone="emerald"
        icon="🧪"
        eyebrow="کارتابل دانشجو"
        title="آزمون‌های آنلاین"
        subtitle="آزمون‌های درس‌هایی که ثبت‌نام کرده‌اید — با زمان‌سنج سرور و ذخیرهٔ خودکار"
        stats={[
          { label: 'همه آزمون‌ها', value: fa(rows.length), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'فعال/در دسترس', value: fa(active), tone: 'text-emerald-700 dark:text-emerald-300' },
          { label: 'پاسخ‌داده/پایان‌یافته', value: fa(done), tone: 'text-indigo-700 dark:text-indigo-300' },
        ]}
      />
      <StudentExamsClient rows={rows} />
    </div>
  );
}
