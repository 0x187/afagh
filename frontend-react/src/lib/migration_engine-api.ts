// ═══ Entity migration engine client (cluster 1) ═══
import { apiGet } from './api';

export type MigEntity = { id: string; title: string; sample: string };
export type MigField = { key: string; title: string; aliases: string[]; required?: boolean; hint?: string };
export type MigEntitiesData = {
  entities: MigEntity[];
  fields: Record<string, MigField[]>;
  templateKinds: MigEntity[];
  maxUploadMb: number;
  maxArchiveMb: number;
};

export type MigInspectField = {
  key: string; title: string; required: boolean; hint?: string;
  detectedIndex: number; detectedHeader?: string;
};
export type MigInspectSheet = {
  sheet: string; headers: string[]; rowCount: number;
  fields: MigInspectField[]; missingRequired: string[]; sample: string[][];
};
export type MigInspectResult = { kind: string; fileName: string; sheets: MigInspectSheet[]; best?: string };

export type MigRowMsg = { row: number; msg: string };
export type MigEngineReport = {
  entity: string; fileName: string; sheet?: string; sheets?: string[];
  total: number; invalid: number; willInsert: number; existing: number;
  errors: MigRowMsg[]; warnings: MigRowMsg[]; sample: Record<string, unknown>[];
};

export type MigPhotoReport = {
  fileName: string; mode: string; totalEntries: number; matched: number;
  stored: number; replaced: number;
  orphans: { path: string; reason: string }[];
  skipped: { path: string; reason: string }[];
  missingCount: number; missingSample: Record<string, unknown>[];
  errors: string[]; sample: Record<string, unknown>[];
};

export type MigRun = Record<string, unknown>;

export const getMigEntities = () =>
  apiGet<{ ok: boolean; data: MigEntitiesData }>('/admin/migration/engine/entities').then((r) => r.data);

export const getMigRuns = (limit = 30) =>
  apiGet<{ ok: boolean; data: { runs: MigRun[] } }>(`/admin/migration/engine/runs?limit=${limit}`).then((r) => r.data.runs);

export function migTemplateUrl(kind: string): string {
  return `/api/v2/admin/migration/engine/template?kind=${encodeURIComponent(kind)}`;
}

export function migExportUrl(kind: string, params: { sourceCode?: string; domain?: string; termCode?: string; runId?: number } = {}): string {
  const q = new URLSearchParams({ kind });
  if (params.sourceCode) q.set('sourceCode', params.sourceCode);
  if (params.domain) q.set('domain', params.domain);
  if (params.termCode) q.set('termCode', params.termCode);
  if (params.runId) q.set('runId', String(params.runId));
  return `/api/v2/admin/migration/engine/export?${q.toString()}`;
}

async function postForm<T>(path: string, fd: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v2${path}`, { method: 'POST', body: fd, credentials: 'same-origin', headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('ارتباط با سرور برقرار نشد.');
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.ok) throw new Error(payload?.error || `خطای سرور (${res.status})`);
  return payload.data as T;
}

export type MigRunOptions = {
  entity: string;
  file: File;
  sourceCode?: string;
  universityId?: number | null;
  sheet?: string;
  columnMap?: Record<string, number>;
  rewriteCodes?: boolean;
};

function runForm(opts: MigRunOptions): FormData {
  const fd = new FormData();
  fd.set('entity', opts.entity);
  fd.set('file', opts.file);
  if (opts.sourceCode) fd.set('sourceCode', opts.sourceCode);
  if (opts.universityId) fd.set('universityId', String(opts.universityId));
  if (opts.sheet) fd.set('sheet', opts.sheet);
  if (opts.columnMap && Object.keys(opts.columnMap).length > 0) fd.set('columnMap', JSON.stringify(opts.columnMap));
  if (opts.rewriteCodes) fd.set('rewriteCodes', 'true');
  return fd;
}

export const inspectMigFile = (entity: string, file: File) => {
  const fd = new FormData();
  fd.set('entity', entity);
  fd.set('file', file);
  return postForm<MigInspectResult>('/admin/migration/engine/inspect', fd);
};

export const dryRunMig = (opts: MigRunOptions) =>
  postForm<MigEngineReport>('/admin/migration/engine/dry-run', runForm(opts));

export const commitMig = (opts: MigRunOptions) =>
  postForm<MigEngineReport>('/admin/migration/engine/commit', runForm(opts));

export const importMigPhotos = (opts: {
  file: File; scope: string; mode: 'dry' | 'commit'; universityId?: number | null;
}) => {
  const fd = new FormData();
  fd.set('file', opts.file);
  fd.set('scope', opts.scope);
  fd.set('mode', opts.mode);
  if (opts.universityId) fd.set('universityId', String(opts.universityId));
  return postForm<MigPhotoReport>('/admin/migration/engine/photos', fd);
};
