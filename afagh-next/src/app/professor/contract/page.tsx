import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { decryptPii } from '@/lib/pii';
import { electronic_documents, universities, users } from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { formatJalaliDateTime } from '@/lib/calendar';
import { getStaffByUser, requireRole } from '@/lib/auth';
import { ensureContractDocument } from '@/lib/contract-engine';
import { universityTitle } from '@/lib/professor-data';
import { professorTermFilter, demoProfessorTermFilterNotice } from '@/lib/professor-term-filter';
import { isDemoProfessorUser } from '@/lib/demo-accounts';
import { DEMO_UNIVERSITY_TITLE, demoContractView } from '@/lib/demo-professor-data';
import ProfessorContractClient, { type ContractView } from './ProfessorContractClient';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

/** قرارداد تدریس — همهٔ ارقام از درس‌های واقعی استاد و تنظیمات سامانه محاسبه می‌شود */
export default async function ProfessorContractPage({ embedded = false }: { embedded?: boolean }) {
  const user = await requireRole(['PROFESSOR']);
  const me = await getStaffByUser(user.id);

  if (!me) {
    return (
      <div className="card text-center p-8">
        <p className="text-slate-600 font-bold">پروندهٔ هیئت علمی یافت نشد.</p>
      </div>
    );
  }

  const [identity] = await db.select({ nationalCodeEnc: users.nationalCodeEnc }).from(users).where(eq(users.id, user.id)).limit(1);
  const nationalCode = decryptPii(identity?.nationalCodeEnc) || '';
  const demo = await isDemoProfessorUser(user.id);
  const universityId = me.universityId ?? user.universityId ?? null;
  const { term, selectedTerm } = await professorTermFilter(universityId);

  if (demo) {
    return (
      <div className="space-y-3">
      {!embedded && (
        <PanelHero tone="indigo" icon="📑" eyebrow={undefined} title="قرارداد و مالی" subtitle="فرم رسمی قرارداد حق‌التدریس، جزئیات مالی و امضای دیجیتال شما" />
      )}
      {selectedTerm && (
        <div className="space-y-2 print:hidden">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
            نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
          </p>
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-600">
            {demoProfessorTermFilterNotice(selectedTerm.title)}
          </p>
        </div>
      )}
        <ProfessorContractClient
          demo
          initialContract={demoContractView({
            professorName: user.name,
            nationalCode,
            staffCode: me.staffCode,
            academicRank: me.academicRank ?? '',
          })}
          universityTitle={DEMO_UNIVERSITY_TITLE}
        />
      </div>
    );
  }

  if (!term) {
    return (
      <div className="card text-center p-8 space-y-2">
        <p className="text-slate-600 font-bold">نیمسال تحصیلی جاری برای دانشگاه شما تعیین نشده است.</p>
        <p className="text-xs text-slate-500">پس از تعیین نیمسال جاری توسط اداره آموزش، فرم قرارداد تدریس همین‌جا ساخته می‌شود.</p>
      </div>
    );
  }

  const res = await ensureContractDocument(me.id, term.id, { name: user.name, nationalCode });
  if (!res.ok) {
    return (
      <div className="space-y-3">
      {selectedTerm && (
        <div className="space-y-2 print:hidden">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
            نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
          </p>
        </div>
      )}
        <div className="card text-center p-8">
          <p className="text-rose-700 font-bold">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</p>
        </div>
      </div>
    );
  }

  if (res.contract.lines.length === 0) {
    return (
      <div className="space-y-3">
      {selectedTerm && (
        <div className="space-y-2 print:hidden">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
            نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
          </p>
        </div>
      )}
        <div className="card text-center p-8 space-y-2">
          <p className="text-slate-600 font-bold">
            {selectedTerm
              ? `در نیمسال «${selectedTerm.title}» درسی به شما تخصیص نیافته است.`
              : 'در این نیمسال درسی به شما تخصیص نیافته است.'}
          </p>
          <p className="text-xs text-slate-500">
            تا زمانی که جدول دروس مصوب شما خالی باشد، مبلغ و ساعات قرارداد قابل محاسبه نیست.
          </p>
        </div>
      </div>
    );
  }

  const [doc] = await db
    .select({ hash: electronic_documents.documentHash, signedAt: electronic_documents.signedAt })
    .from(electronic_documents).where(eq(electronic_documents.id, res.documentId)).limit(1);

  const universityTitleText = await universityTitle(universityId);
  const [uniLogoRow] = universityId
    ? await db.select({ logoUrl: universities.logoUrl }).from(universities).where(eq(universities.id, universityId)).limit(1)
    : [];
  const universityLogoUrl = uniLogoRow?.logoUrl || (await getSetting('UNIVERSITY_LOGO').catch(() => '')) || null;

  const contract: ContractView = {
    ...res.contract,
    signatureStatus: res.signed ? 'SIGNED' : 'PENDING',
    signedAt: doc?.signedAt ? formatJalaliDateTime(doc.signedAt) : null,
    digitalHash: doc?.hash ?? null,
  };

  return (
    <div className="space-y-3">
      {!embedded && (
        <PanelHero tone="indigo" icon="📑" eyebrow={undefined} title="قرارداد و مالی" subtitle="فرم رسمی قرارداد حق‌التدریس، جزئیات مالی و امضای دیجیتال شما" />
      )}
      {selectedTerm && (
        <div className="space-y-2 print:hidden">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-2xs text-slate-700">
            نمایش: <b className="font-bold text-slate-900">{selectedTerm.title}</b>
          </p>
        </div>
      )}
      <ProfessorContractClient
        initialContract={contract}
        universityTitle={universityTitleText ?? ''}
        universityLogoUrl={universityLogoUrl}
      />
    </div>
  );
}
