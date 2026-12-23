// ═══ Integration consumers client (wave 4 settings consumers) ═══
import { apiGet, apiPost } from './api';

export type IntegrationService = {
  serviceName: string;
  titleFa: string;
  baseUrl: string;
  authType: string;
  description: string;
  sampleEndpoint: string;
  configured: boolean;
  settingKey: string;
};

export type ApiAuditRow = {
  id: number;
  serviceName: string;
  requestUrl: string;
  responseStatus: number | null;
  durationMs: number | null;
  isSuccess: number | null;
  executedAt: string | null;
};

export async function getIntegrations(): Promise<{ services: IntegrationService[]; audit: ApiAuditRow[] }> {
  const res = await apiGet<{ ok: boolean; data: { services: IntegrationService[]; audit: ApiAuditRow[] } }>('/admin/integrations');
  return res.data;
}

export type MoodleTestResult = {
  configured: boolean;
  url: string;
  hasToken: boolean;
  site?: { siteName: string; siteUrl: string; release: string; version: string; functions: number };
  error?: string;
};

export async function testMoodleConnection(): Promise<MoodleTestResult> {
  const res = await apiPost<{ ok: boolean; data: MoodleTestResult }>('/admin/integrations/moodle/test', {});
  return res.data;
}

export type BroadcastResult = {
  channel: string;
  target: string | null;
  status: string;
  error?: string;
};

export async function broadcastToChannels(text: string, channels: string[]): Promise<BroadcastResult[]> {
  const res = await apiPost<{ ok: boolean; data: { results: BroadcastResult[] } }>('/admin/templates/broadcast', { text, channels });
  return res.data.results;
}
