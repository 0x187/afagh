// ═══ Executable restore + MinIO object management client (cluster 2) ═══
import { apiGet, apiPost } from './api';

export type RestorePlan = {
  validSignature: boolean;
  isDr: boolean;
  redacted?: boolean;
  manifest?: string;
  targetTables: number;
  statements: number;
  insertStatements: number;
  tables: number;
  dedicatedRole: boolean;
  mode: 'full-dr' | 'data-only';
  size: number;
};

export type BackupStats = {
  tables: number;
  totalRows: number;
  rowsEstimate: boolean;
  dbSizeBytes: number;
  dbSize: string;
  objects: number;
  objectsSize: number;
  objectsCapped: boolean;
  bucket?: string;
  minioReady: boolean;
  dedicatedRole: boolean;
};

export type MinioObject = { key: string; size: number; contentType?: string; lastModified: string };

export const getBackupStats = () =>
  apiGet<{ ok: boolean; data: BackupStats }>('/admin/backup/stats').then((r) => r.data);

export const planRestoreJob = (jobId: string) =>
  apiPost<{ ok: boolean; data: RestorePlan }>(`/admin/backup/restore/plan/${jobId}`).then((r) => r.data);

export const restoreFromJob = (jobId: string, confirm: string, force: boolean) =>
  apiPost<{ ok: boolean; jobId: string }>(`/admin/backup/restore/job/${jobId}`, { confirm, force }).then((r) => r.jobId);

export const restoreFilesFromJob = (jobId: string, confirm: string) =>
  apiPost<{ ok: boolean; jobId: string }>(`/admin/backup/restore/files/job/${jobId}`, { confirm }).then((r) => r.jobId);

async function postForm<T>(path: string, fd: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v2${path}`, { method: 'POST', body: fd, credentials: 'same-origin', headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('ارتباط با سرور برقرار نشد.');
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.ok) throw new Error(payload?.error || `خطای سرور (${res.status})`);
  return payload as T;
}

export async function planRestoreUpload(file: File): Promise<RestorePlan> {
  const fd = new FormData();
  fd.set('file', file);
  fd.set('dryRun', '1');
  const res = await postForm<{ data: RestorePlan }>('/admin/backup/restore/upload', fd);
  return res.data;
}

export async function restoreFromUpload(file: File, confirm: string, force: boolean): Promise<string> {
  const fd = new FormData();
  fd.set('file', file);
  fd.set('confirm', confirm);
  if (force) fd.set('force', '1');
  const res = await postForm<{ jobId: string }>('/admin/backup/restore/upload', fd);
  return res.jobId;
}

export async function restoreFilesFromUpload(file: File, confirm: string): Promise<string> {
  const fd = new FormData();
  fd.set('file', file);
  fd.set('confirm', confirm);
  const res = await postForm<{ jobId: string }>('/admin/backup/restore/files/upload', fd);
  return res.jobId;
}

export const listMinioObjects = (prefix = '', limit = 1000) =>
  apiGet<{ ok: boolean; data: { objects: MinioObject[]; truncated: boolean } }>(
    `/admin/backup/objects?prefix=${encodeURIComponent(prefix)}&limit=${limit}`,
  ).then((r) => r.data);

export function minioObjectDownloadUrl(key: string): string {
  return `/api/v2/admin/backup/objects/download?key=${encodeURIComponent(key)}`;
}

export async function uploadMinioObject(key: string, file: File): Promise<MinioObject> {
  const fd = new FormData();
  fd.set('key', key);
  fd.set('file', file);
  const res = await postForm<{ data: MinioObject }>('/admin/backup/objects/upload', fd);
  return res.data;
}

export const deleteMinioObject = (key: string, confirm: string) =>
  apiPost('/admin/backup/objects/delete', { key, confirm });
