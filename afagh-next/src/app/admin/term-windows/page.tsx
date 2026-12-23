import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { listTermsForUniversity } from '@/lib/term-scope';
import { getWindows } from '@/lib/term-windows';
import TermWindowsClient from './TermWindowsClient';

export const dynamic = 'force-dynamic';

type SP = { termId?: string; kind?: string };

export default async function TermWindowsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU']);
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = uni?.id ?? null;

  const sp = await searchParams;
  const terms = universityId ? await listTermsForUniversity(universityId, { includeSpecial: true, limit: 60 }) : [];

  const selectedTermId = sp.termId ? Number(sp.termId) : (terms.find((t) => t.isCurrent)?.id ?? terms[0]?.id ?? null);
  const kindFilter = (sp.kind ?? '').trim() || 'ALL';

  const windows = universityId && selectedTermId
    ? await getWindows({ universityId, termId: selectedTermId, kind: kindFilter === 'ALL' ? undefined : kindFilter })
    : [];

  // برای نمایش عنوان ترم در لیست (در صورت نیاز)
  const termRows = universityId
    ? await db
        .select({ id: academic_terms.id, termCode: academic_terms.termCode, title: academic_terms.title, isCurrent: academic_terms.isCurrent })
        .from(academic_terms)
        .where(eq(academic_terms.universityId, universityId))
        .orderBy(desc(academic_terms.id))
        .limit(120)
    : [];

  return (
    <TermWindowsClient
      universityName={uni?.title ?? ''}
      terms={termRows.map((t) => ({ id: t.id, termCode: t.termCode, title: t.title, isCurrent: !!t.isCurrent }))}
      selectedTermId={selectedTermId}
      kindFilter={kindFilter}
      windows={windows.map((w) => ({
        id: w.id,
        termId: w.termId,
        kind: w.kind,
        title: w.title,
        audience: w.audience,
        startsAt: w.startsAt.toISOString(),
        endsAt: w.endsAt.toISOString(),
        allowAdminOverride: w.allowAdminOverride === 1,
        isActive: w.isActive === 1,
      }))}
    />
  );
}
