import { requireRole } from '@/lib/auth';
import ThesisRequestsClient from './ThesisRequestsClient';
import { decideSupervisorRequestAction, editRequestTitleAction, loadInboxAction, returnSupervisorRequestAction } from './actions';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

export default async function ProfessorThesisRequestsPage() {
  await requireRole(['PROFESSOR', 'DEP_HEAD', 'ADMIN']);
  const res = await loadInboxAction();
  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo"
        icon="📑"
        eyebrow="کارتابل استاد"
        title="درخواست‌های راهنمایی"
        subtitle="ظرفیت راهنمایی خود را می‌بینید؛ درخواست‌های پایان‌نامه/رساله را تأیید/رد کنید، برای اصلاح به دانشجو ارجاع دهید یا عنوان را ویرایش کنید."
      />
      {!res.ok ? (
        <div className="card p-6 text-center text-rose-700 font-bold">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</div>
      ) : (
        <ThesisRequestsClient
          initialRows={res.rows}
          quotas={res.quotas}
          academicYear={res.academicYear}
          onDecide={decideSupervisorRequestAction}
          onReturn={returnSupervisorRequestAction}
          onEditTitle={editRequestTitleAction}
        />
      )}
    </div>
  );
}
