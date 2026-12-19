import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { document_categories, document_requests, document_types, student_documents } from '@/db/schema';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { getTermScope } from '@/lib/term-scope';
import { QUALITY_STATUS_FA } from '@/lib/document-quality';
import DocumentRequestUploader from './DocumentRequestUploader';
import { formatJalaliDate } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

const stFa: Record<string, string> = { PENDING: 'در انتظار بررسی', VERIFIED: 'تاییدشده', REJECTED: 'ردشده' };
const stColor: Record<string, string> = { PENDING: 'bg-slate-100 text-slate-700', VERIFIED: 'bg-emerald-100 text-emerald-800', REJECTED: 'bg-red-100 text-red-700' };
const qColor: Record<string, string> = { PASS: 'bg-emerald-100 text-emerald-800', WARN: 'bg-amber-100 text-amber-900', FAIL: 'bg-red-100 text-red-700' };

export default async function MyDocuments() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  const [rows, requestRows, scope] = await Promise.all([
    db
      .select({
        id: student_documents.id, fileName: student_documents.fileName,
        status: student_documents.verificationStatus, reason: student_documents.rejectionReason,
        uploadedAt: student_documents.uploadedAt,
        qualityStatus: student_documents.qualityStatus, qualityScore: student_documents.qualityScore,
        category: document_categories.title, type: document_types.title,
      })
      .from(student_documents)
      .leftJoin(document_categories, eq(document_categories.id, student_documents.categoryId))
      .leftJoin(document_types, eq(document_types.id, student_documents.typeId))
      .where(eq(student_documents.personUserId, user.id))   // فقط مدارک خودم
      .orderBy(desc(student_documents.id)),
    db
      .select({
        id: document_requests.id, title: document_requests.title, note: document_requests.note,
        status: document_requests.status, dueDate: document_requests.dueDate,
        createdAt: document_requests.createdAt,
        qualityStatus: document_requests.qualityStatus, qualityScore: document_requests.qualityScore,
        qualityNotes: document_requests.qualityNotes, expertNote: document_requests.expertNote,
        documentId: document_requests.documentId,
      })
      .from(document_requests)
      .where(eq(document_requests.studentUserId, user.id))
      .orderBy(desc(document_requests.id)),
    getTermScope(me?.universityId ?? user.universityId),
  ]);
  const selectedTerm = scope.selectedId
    ? scope.terms.find(t => t.id === scope.selectedId) ?? null
    : null;
  void selectedTerm;

  return (
    <div className="space-y-3">
      <DocumentRequestUploader
        requests={requestRows.map(r => ({
          id: r.id, title: r.title, note: r.note, status: r.status,
          dueDate: r.dueDate ? r.dueDate.toISOString() : null,
          createdAt: r.createdAt ? r.createdAt.toISOString() : null,
          qualityStatus: r.qualityStatus, qualityScore: r.qualityScore, qualityNotes: r.qualityNotes,
          expertNote: r.expertNote, documentId: r.documentId,
        }))}
      />

      <div className="card">
        <h2 className="font-bold">مدارک من</h2>
        <p className="mt-1 text-xs text-slate-500">مشاهدهٔ فایل از طریق لینک امضاشدهٔ موقت؛ خود فایل در Object Storage نگهداری می‌شود.</p>
      </div>
      <div className="card space-y-2">
        {rows.length === 0 && <p className="text-sm text-slate-500">مدرکی بارگذاری نکرده‌اید.</p>}
        {rows.map(d => (
          <div key={d.id} className="flex flex-col gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-medium break-words">{d.type ?? d.category ?? 'مدرک'}</p>
              <p className="text-xs text-slate-500">{d.uploadedAt ? formatJalaliDate(d.uploadedAt) : ''}</p>
              {d.qualityStatus && (
                <p className="mt-0.5 text-3xs">
                  <span className={'inline-block rounded px-1.5 py-0.5 font-bold ' + (qColor[d.qualityStatus] ?? 'bg-slate-100 text-slate-600')}>
                    کیفیت خودکار: {QUALITY_STATUS_FA[d.qualityStatus] ?? d.qualityStatus}
                    {d.qualityScore != null ? ` (${d.qualityScore})` : ''}
                  </span>
                </p>
              )}
              {d.status === 'REJECTED' && d.reason && <p className="text-2xs text-red-600">دلیل رد: {d.reason}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className={'badge ' + (stColor[d.status ?? 'PENDING'] ?? '')}>{stFa[d.status ?? 'PENDING'] ?? d.status}</span>
              <a className="btn-ghost !min-h-11 !py-2 text-xs" href={'/api/archive/' + d.id} target="_blank" rel="noreferrer">مشاهده</a>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
