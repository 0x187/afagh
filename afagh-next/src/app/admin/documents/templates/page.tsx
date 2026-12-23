import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { docTemplateViews } from '@/lib/doc-template-server';
import DocTemplatesClient from './DocTemplatesClient';

export const dynamic = 'force-dynamic';

/**
 * «قالب اسناد» — تعریف قالب هر نوع سند رسمی (سراسری برای همهٔ بخش‌ها).
 *
 * این صفحه فقط قالب را تعریف می‌کند؛ صدور/چاپ در میز فارغ‌التحصیلی و صفحهٔ
 * چاپ اسناد انجام می‌شود. نبودِ تعریف = قالب پیش‌فرض کد.
 */
export default async function DocTemplatesPage() {
  await requireRole(['ADMIN', 'GRADUATEAFFAIRS']);
  const uni = await getCurrentUniversity().catch(() => null);
  const universityId = isRealUniversityId(uni?.id ?? null) ? (uni as { id: number }).id : null;
  const views = await docTemplateViews(universityId);

  return (
    <DocTemplatesClient
      initial={views}
      universityId={universityId}
      universityName={uni?.title ?? ''}
    />
  );
}
