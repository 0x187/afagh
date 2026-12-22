import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import ThesisQuotasClient from './ThesisQuotasClient';
import { adjustQuotaCapacityAction, confirmRequestAction, loadBoardAction, loadCohortStudentsAction, loadSupervisionTeamAction, proposeQuotaAction, reviewQuotaAction, setSupervisionTeamAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function AdminThesisQuotasPage() {
  await requireRole(['ADMIN', 'DEP_HEAD', 'VICE_EDU', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !isRealUniversityId(uni.id)) {
    return <div className="card p-6 text-center text-rose-700 font-bold">دانشگاه فعال نامشخص است.</div>;
  }

  const res = await loadBoardAction();
  if (!res.ok) {
    return <div className="card p-6 text-center text-rose-700 font-bold">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</div>;
  }

  return (
    <div className="space-y-4">
      <div className="card !p-4 bg-white border-slate-300 shadow-sm flex items-center justify-between">
        <div>
          <h1 className="text-base font-extrabold text-slate-900"><span aria-hidden="true">📊</span> سهمیهٔ راهنمایی و درخواست‌های پایان‌نامه</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            پیشنهاد ظرفیت استادان، تأیید معاون آموزش و نهایی سازی درخواست دانشجویان.
          </p>
        </div>
      </div>
      <ThesisQuotasClient
        initial={res.board}
        onPropose={proposeQuotaAction}
        onReview={reviewQuotaAction}
        onAdjustCapacity={adjustQuotaCapacityAction}
        onConfirmRequest={confirmRequestAction}
        onRefresh={loadBoardAction}
        onLoadCohortStudents={loadCohortStudentsAction}
        onLoadSupervisionTeam={loadSupervisionTeamAction}
        onSetSupervisionTeam={setSupervisionTeamAction}
      />
    </div>
  );
}
