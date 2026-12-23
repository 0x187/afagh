// ═══ Auth API client (phase 1 contract) ═══
import { ApiError, apiGet, apiPost } from './api';

export type LoginCandidate = {
  id: number;
  name: string;
  staffCodes: string[];
  universityTitle: string | null;
  roles: string[];
};

export type LoginResponse =
  | { ok: true; mustChange: boolean }
  | { ok: false; error: string }
  | { ok: false; needChoice: true; token: string; candidates: LoginCandidate[] };

export type SimpleAuthResponse = { ok: boolean; error?: string; mustChange?: boolean };

/** Login — digits are normalized by the input field and the backend. */
export function login(identifier: string, password: string, remember = false): Promise<LoginResponse> {
  return apiPost<LoginResponse>('/auth/login', { identifier, password, remember });
}

/** Account selection when one identity has multiple accounts sharing a password. */
export function chooseAccount(token: string, userId: number, remember = false): Promise<SimpleAuthResponse> {
  return apiPost<SimpleAuthResponse>('/auth/choose-account', { token, userId, remember });
}

// ── Gov SSO (cutover): config-gated; button renders only when enabled ──
export async function getGovSsoEnabled(): Promise<boolean> {
  try {
    const res = await apiGet<{ ok: boolean; enabled: boolean }>('/auth/gov-sso/status');
    return res.enabled === true;
  } catch {
    return false;
  }
}

export async function getGovSsoChoice(): Promise<{ token: string; candidates: LoginCandidate[] } | null> {
  try {
    const res = await apiGet<{ ok: boolean; choice: { token: string; candidates: LoginCandidate[] } | null }>(
      '/auth/gov-sso/choice',
    );
    return res.choice;
  } catch {
    return null;
  }
}

export function logout(): Promise<{ ok: boolean }> {
  return apiPost<{ ok: boolean }>('/auth/logout');
}

export function changePassword(currentPassword: string, newPassword: string): Promise<SimpleAuthResponse> {
  return apiPost<SimpleAuthResponse>('/auth/change-password', { currentPassword, newPassword });
}

export type SiblingAccount = {
  kind: 'staff' | 'student';
  code: string;
  name: string;
  universityTitle: string | null;
};

export function getSiblingAccounts(): Promise<{ ok: boolean; accounts: SiblingAccount[]; error?: string }> {
  return apiGet<{ ok: boolean; accounts: SiblingAccount[]; error?: string }>('/auth/siblings');
}

export function switchAccount(kind: 'staff' | 'student', code: string, password: string): Promise<SimpleAuthResponse> {
  return apiPost<SimpleAuthResponse>('/auth/switch-account', { kind, code, password });
}

export { ApiError };

// ── Login page public showcase (no session) ──
export type ShowcaseUniversity = { id: number; code: string; title: string; logoUrl: string | null };
export type ShowcaseNotice = { id: number; title: string; body: string; kind: string };
export type ShowcaseSlide = { id: number; title: string; subtitle: string; imageUrl: string; linkUrl: string };
export type LoginShowcase = {
  universities: ShowcaseUniversity[];
  university: ShowcaseUniversity;
  notices: ShowcaseNotice[];
  slides: ShowcaseSlide[];
  /** SESSION_REMEMBER_DAYS; 0 hides the remember-device checkbox. */
  rememberDays?: number;
};

export async function getLoginShowcase(u?: string): Promise<LoginShowcase> {
  const res = await apiGet<{ ok: boolean; showcase: LoginShowcase }>(
    `/public/login-showcase${u ? `?u=${encodeURIComponent(u)}` : ''}`,
  );
  return res.showcase;
}
