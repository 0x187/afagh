import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { CardSampleData } from '@/lib/edu-api';
import { getStudentCardPrint } from '@/lib/student-cards-api';
import { PrintIssuerFooter } from '@/routes/admin/RemainingAdminPages';
import {
  DEFAULT_CARD_BACK,
  DEFAULT_CARD_DESIGN,
  StudentCardBackView,
  StudentCardView,
} from '@/routes/admin/StudentCardView';

// ═══ Printed student card with security-gate QR — port of
// admin/student-cards/card/[studentId]. Renders the design recorded on the
// card at issuance (front + back when enabled) at physical mm size. ═══

export function StudentCardPrintPage() {
  const { studentId: raw } = useParams();
  const studentId = Number(raw ?? 0);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['student-card-print', studentId],
    queryFn: () => getStudentCardPrint(studentId),
    enabled: studentId > 0,
    retry: false,
  });

  if (!studentId) {
    return (
      <div className="p-8 text-center text-sm font-bold text-rose-700" dir="rtl">
        دانشجو یافت نشد.
      </div>
    );
  }
  if (isLoading) return <Skeleton className="h-80 w-full" />;
  if (isError || !data) {
    return (
      <div className="p-8 text-center text-sm font-bold text-rose-700" dir="rtl">
        {error instanceof Error && error.message ? error.message : 'دانشجو یافت نشد.'}
      </div>
    );
  }

  const design = data.design ?? {
    id: 'default',
    title: 'طراحی پیش‌فرض',
    front: DEFAULT_CARD_DESIGN,
    back: DEFAULT_CARD_BACK,
    updatedAt: '',
  };
  const cardData: CardSampleData = {
    firstName: data.firstName ?? '',
    lastName: data.lastName ?? '',
    studentCode: data.studentCode ?? '',
    nationalCode: data.nationalCode,
    majorName: data.majorName,
    degreeTitle: data.degreeTitle,
    entryYear: data.entryYear,
    status: data.cardStatus,
    validUntil: data.validUntil,
    uniTitle: data.universityTitle || '',
    logoUrl: data.logoUrl,
    photoUserId: data.userId,
    hasPhoto: !!data.hasPhoto,
    qrSvg: data.qrSvg || '',
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4" dir="rtl">
      <div className="flex items-center justify-between print:hidden">
        <h1 className="text-sm font-black text-slate-800">
          <span aria-hidden="true">🪪</span> کارت دانشجویی — {data.firstName} {data.lastName}
        </h1>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link to="/admin/student-cards"><ArrowRight className="size-3.5" aria-hidden /> بازگشت</Link>
          </Button>
          <Button size="sm" onClick={() => openPrintStudio()}><Printer className="size-4" aria-hidden /> چاپ / ذخیره PDF</Button>
        </div>
      </div>

      {!data.cardToken && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900">
          برای این دانشجو کارتی صادر نشده است؛ ابتدا از فهرست «صدور و مدیریت کارت دانشجویی» کارت صادر کنید تا QR فعال شود.
        </div>
      )}

      <div className="print-area space-y-4">
        <StudentCardView
          design={{ ...design.front, footer: `${design.front.footer}${data.verifySuffix ?? ''}` }}
          data={cardData}
        />
        {design.back.enabled && (
          <div className="mt-6 print:mt-0 print:break-before-page">
            <p className="mb-1 text-2xs font-bold text-slate-500 print:hidden">پشت کارت</p>
            <StudentCardBackView
              design={design.back}
              data={cardData}
              widthMm={design.front.widthMm}
              heightMm={design.front.heightMm}
            />
          </div>
        )}
        <PrintIssuerFooter issuer={data.issuer} />
      </div>
    </div>
  );
}
