// ═══ Sanjesh conversion entry client — port of admin/sanjesh/page.tsx ═══
//
// List/upload/delete for /admin/sanjesh; the drill-down steps live in
// sanjesh-drilldown-api.ts. Backend: RegisterSanjeshEntry
// (backend-go/internal/httpapi/admin_sanjesh_entry.go).

import { ApiError, apiGet, apiPost } from './api';
import type { SanjeshCounters, SanjeshFile, SanjeshTemplate } from './sanjesh-drilldown-api';

export type SanjeshEntryFile = SanjeshFile & { counters: SanjeshCounters };
export type SanjeshEntryTerm = { id: number; termCode: string };
export type SanjeshEntryView = {
  files: SanjeshEntryFile[];
  templates: SanjeshTemplate[];
  terms: SanjeshEntryTerm[];
};

export type SanjeshIngestResult = {
  fileId: number;
  templateKey: string | null;
  encoding: string;
  columnCount: number;
  rowCount: number;
  extraColumns: number[];
  missingColumns: number[];
  warnings: string[];
  mappedFields: number;
  unmappedFields: number;
  invalidNationalCodes: number;
  repairedNationalCodes: number;
  duplicatesInFile: number;
};

export async function getSanjeshEntry(): Promise<SanjeshEntryView> {
  const res = await apiGet<{ ok: boolean; data: SanjeshEntryView }>('/admin/sanjesh/files');
  return res.data;
}

export type SanjeshUploadForm = {
  file: File;
  title: string;
  templateKey: string;
  examYear: string;
  termId: string;
  separator: string;
  encoding: string;
};

export async function uploadSanjeshFile(
  form: SanjeshUploadForm,
): Promise<{ message: string; data: SanjeshIngestResult }> {
  const fd = new FormData();
  fd.set('file', form.file);
  fd.set('title', form.title);
  fd.set('templateKey', form.templateKey);
  fd.set('examYear', form.examYear);
  fd.set('termId', form.termId);
  fd.set('separator', form.separator);
  fd.set('encoding', form.encoding);
  let res: Response;
  try {
    res = await fetch('/api/v2/admin/sanjesh/files/upload', {
      method: 'POST',
      body: fd,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new ApiError('ارتباط با سرور برقرار نشد.', 0);
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const msg =
      payload && typeof payload === 'object' && 'error' in payload &&
      typeof (payload as { error: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `خطای سرور (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  const p = payload as { message?: string; data: SanjeshIngestResult };
  return { message: p.message ?? '', data: p.data };
}

export async function deleteSanjeshFile(fileId: number): Promise<string> {
  const res = await apiPost<{ ok: boolean; message?: string }>(
    `/admin/sanjesh/files/${fileId}/delete`,
    {},
  );
  return res.message ?? 'فایل و همهٔ ردیف‌های آن حذف شد.';
}
