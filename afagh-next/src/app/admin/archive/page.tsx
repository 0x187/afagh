import { desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { document_categories, document_requests, document_types, student_documents, students, users } from '@/db/schema';
import { decryptPii } from '@/lib/pii';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import ArchiveClient from './ArchiveClient';

export const dynamic = 'force-dynamic';

const stFa: Record<string, string> = { PENDING: 'در انتظار', VERIFIED: 'تاییدشده', REJECTED: 'ردشده' };
const stColor: Record<string, string> = { PENDING: 'bg-slate-100 text-slate-700', VERIFIED: 'bg-emerald-100 text-emerald-800', REJECTED: 'bg-red-100 text-red-700' };

export default async function ArchivePage() {
 await requireRole(['ADMIN', 'ARCHIVE_EXPERT']);

 const currentUniversity = await getCurrentUniversity();
 const currentUniversityId = currentUniversity?.id ?? null;
 const scopeOf = (c: any) => (isRealUniversityId(currentUniversityId) ? or(eq(c, currentUniversityId), isNull(c)) : sql`1 = 0`);

 const rowsRaw = await db
 .select({
 id: student_documents.id,
 fileName: student_documents.fileName,
 mimeType: student_documents.mimeType,
 status: student_documents.verificationStatus,
 reason: student_documents.rejectionReason,
 uploadedAt: student_documents.uploadedAt,
 qualityStatus: student_documents.qualityStatus,
 qualityScore: student_documents.qualityScore,
 qualityNotes: student_documents.qualityNotes,
 firstName: users.firstName, lastName: users.lastName, nationalCodeEnc: users.nationalCodeEnc,
 category: document_categories.title,
 type: document_types.title,
 })
 .from(student_documents)
 .innerJoin(users, eq(users.id, student_documents.personUserId))
 .leftJoin(document_categories, eq(document_categories.id, student_documents.categoryId))
 .leftJoin(document_types, eq(document_types.id, student_documents.typeId))
 .where(scopeOf(student_documents.universityId))
 .orderBy(desc(student_documents.id));
 const rows = rowsRaw.map((r) => ({ ...r, nationalCode: decryptPii(r.nationalCodeEnc), nationalCodeEnc: undefined }));

 const cats = await db.select().from(document_categories).where(scopeOf(document_categories.universityId));
 const types = await db.select().from(document_types).where(scopeOf(document_types.universityId));

 // ── درخواست‌های مدرک از دانشجو (مهاجرت ۰۱۶۷) ──
 const requestRows = await db
 .select({
   id: document_requests.id,
   title: document_requests.title,
   note: document_requests.note,
   status: document_requests.status,
   dueDate: document_requests.dueDate,
   createdAt: document_requests.createdAt,
   qualityStatus: document_requests.qualityStatus,
   qualityScore: document_requests.qualityScore,
   qualityNotes: document_requests.qualityNotes,
   expertNote: document_requests.expertNote,
   documentId: document_requests.documentId,
   fileName: student_documents.fileName,
   docStatus: student_documents.verificationStatus,
   firstName: users.firstName, lastName: users.lastName, studentCode: students.studentCode,
 })
 .from(document_requests)
 .innerJoin(users, eq(users.id, document_requests.studentUserId))
 .leftJoin(students, eq(students.userId, document_requests.studentUserId))
 .leftJoin(student_documents, eq(student_documents.id, document_requests.documentId))
 .where(scopeOf(document_requests.universityId))
 .orderBy(desc(document_requests.id))
 .limit(200);

 return (
 <div className="space-y-4">
 <div className="card">
 <h1 className="font-bold">بایگانی الکترونیک مدارک</h1>
 <p className="mt-1 text-xs text-slate-500">
 فایل‌ها در فضای ذخیره‌سازی امن سامانه نگهداری می‌شوند؛ در دیتابیس فقط نشانی و اثر انگشت فایل ثبت می‌شود. مشاهدهٔ فایل با پیوند موقت و زمان‌دار انجام می‌شود.
 </p>
 </div>
 <ArchiveClient
 rows={rows.map(r => ({
 id: r.id, fileName: r.fileName, status: r.status ?? 'PENDING', reason: r.reason,
 uploadedAt: r.uploadedAt ? r.uploadedAt.toISOString() : null,
 student: r.firstName + ' ' + r.lastName, nationalCode: r.nationalCode,
 category: r.category ?? '—', type: r.type ?? '—',
 qualityStatus: r.qualityStatus, qualityScore: r.qualityScore, qualityNotes: r.qualityNotes,
 }))}
 requests={requestRows.map(r => ({
   id: r.id, title: r.title, note: r.note, status: r.status,
   dueDate: r.dueDate ? r.dueDate.toISOString() : null,
   createdAt: r.createdAt ? r.createdAt.toISOString() : null,
   qualityStatus: r.qualityStatus, qualityScore: r.qualityScore, qualityNotes: r.qualityNotes,
   expertNote: r.expertNote, documentId: r.documentId, fileName: r.fileName, docStatus: r.docStatus,
   student: `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim(), studentCode: r.studentCode,
 }))}
 stFa={stFa} stColor={stColor}
 cats={cats.map(c => ({ id: c.id, title: c.title }))}
 types={types.map(t => ({ id: t.id, title: t.title, categoryId: t.categoryId }))}
 />
 </div>
 );
}
