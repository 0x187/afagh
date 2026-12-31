// ═══ University branding/logo/Samin + login-showcase full edit (cluster 7) ═══
// Port of admin/universities (brand/logo/Samin-connection parts) and
// admin/login-showcase (full edit + slide-image upload) from upstream FINAL.
// Backend: internal/admin/branding_showcase.go + httpapi/branding_showcase.go.
import { apiGet, apiPost } from '@/lib/api';

export type UniTheme = {
  header: string; badge: string; ring: string; soft: string;
  navPanel: string; navBorder: string; navHover: string; navActive: string;
  navMuted: string; navInput: string;
};

export const BRAND_FIELDS: { key: keyof UniTheme; label: string }[] = [
  { key: 'header', label: 'هدر (header)' },
  { key: 'badge', label: 'نشان (badge)' },
  { key: 'ring', label: 'حاشیه (ring)' },
  { key: 'soft', label: 'نرم (soft)' },
  { key: 'navPanel', label: 'پنل ناوبری (navPanel)' },
  { key: 'navBorder', label: 'مرز ناوبری (navBorder)' },
  { key: 'navHover', label: 'هاور ناوبری (navHover)' },
  { key: 'navActive', label: 'فعال ناوبری (navActive)' },
  { key: 'navMuted', label: 'کمرنگ ناوبری (navMuted)' },
  { key: 'navInput', label: 'ورودی ناوبری (navInput)' },
];

// Stock themes (lib/university-theme.ts UNI_THEMES) for the preset picker.
export const UNI_THEMES: Record<string, UniTheme> = {
  AFAGH: {
    header: 'bg-indigo-950', badge: 'bg-indigo-700 hover:bg-indigo-600 border-indigo-500',
    ring: 'border-indigo-700/60', soft: 'bg-indigo-900/80 text-indigo-200',
    navPanel: 'bg-indigo-600 text-white border-indigo-500 dark:bg-indigo-950 dark:border-indigo-700/50',
    navBorder: 'border-indigo-200', navHover: 'hover:bg-indigo-500 dark:hover:bg-indigo-900/70',
    navActive: 'bg-indigo-700 font-bold', navMuted: 'text-indigo-200 dark:text-indigo-400',
    navInput: 'bg-white border-indigo-200 dark:bg-indigo-900/70 dark:border-indigo-700/60 placeholder:text-indigo-400 focus:border-indigo-500 dark:focus:border-indigo-400',
  },
  ZARINE: {
    header: 'bg-orange-950', badge: 'bg-orange-700 hover:bg-orange-600 border-orange-500',
    ring: 'border-orange-700/60', soft: 'bg-orange-900/80 text-orange-200',
    navPanel: 'bg-orange-600 text-white border-orange-500 dark:bg-orange-950 dark:border-orange-700/50',
    navBorder: 'border-orange-200', navHover: 'hover:bg-orange-500 dark:hover:bg-orange-900/70',
    navActive: 'bg-orange-700 font-bold', navMuted: 'text-orange-200 dark:text-orange-400',
    navInput: 'bg-white border-orange-200 dark:bg-orange-900/70 dark:border-orange-700/60 placeholder:text-orange-400 focus:border-orange-500 dark:focus:border-orange-400',
  },
  ALLAME: {
    header: 'bg-emerald-950', badge: 'bg-emerald-700 hover:bg-emerald-600 border-emerald-500',
    ring: 'border-emerald-700/60', soft: 'bg-emerald-900/80 text-emerald-200',
    navPanel: 'bg-emerald-600 text-white border-emerald-500 dark:bg-emerald-950 dark:border-emerald-700/50',
    navBorder: 'border-emerald-200', navHover: 'hover:bg-emerald-500 dark:hover:bg-emerald-900/70',
    navActive: 'bg-emerald-700 font-bold', navMuted: 'text-emerald-200 dark:text-emerald-400',
    navInput: 'bg-white border-emerald-200 dark:bg-emerald-900/70 dark:border-emerald-700/60 placeholder:text-emerald-400 focus:border-emerald-500 dark:focus:border-emerald-400',
  },
  SHAMS: {
    header: 'bg-rose-950', badge: 'bg-rose-700 hover:bg-rose-600 border-rose-500',
    ring: 'border-rose-700/60', soft: 'bg-rose-900/80 text-rose-200',
    navPanel: 'bg-rose-600 text-white border-rose-500 dark:bg-rose-950 dark:border-rose-700/50',
    navBorder: 'border-rose-200', navHover: 'hover:bg-rose-500 dark:hover:bg-rose-900/70',
    navActive: 'bg-rose-700 font-bold', navMuted: 'text-rose-200 dark:text-rose-400',
    navInput: 'bg-white border-rose-200 dark:bg-rose-900/70 dark:border-rose-700/60 placeholder:text-rose-400 focus:border-rose-500 dark:focus:border-rose-400',
  },
  NAZHAND: {
    header: 'bg-cyan-950', badge: 'bg-cyan-700 hover:bg-cyan-600 border-cyan-500',
    ring: 'border-cyan-700/60', soft: 'bg-cyan-900/80 text-cyan-200',
    navPanel: 'bg-cyan-600 text-white border-cyan-500 dark:bg-cyan-950 dark:border-cyan-700/50',
    navBorder: 'border-cyan-200', navHover: 'hover:bg-cyan-500 dark:hover:bg-cyan-900/70',
    navActive: 'bg-cyan-700 font-bold', navMuted: 'text-cyan-200 dark:text-cyan-400',
    navInput: 'bg-white border-cyan-200 dark:bg-cyan-900/70 dark:border-cyan-700/60 placeholder:text-cyan-400 focus:border-cyan-500 dark:focus:border-cyan-400',
  },
};

export type ShowcaseNotice = {
  id: number; universityId: number | null; title: string; body: string;
  kind: string; isActive: boolean; sortOrder: number;
};
export type ShowcaseSlide = {
  id: number; universityId: number | null; title: string; subtitle: string;
  imageUrl: string; linkUrl: string; isActive: boolean; sortOrder: number;
};
export type ShowcaseUniversity = {
  id: number; code: string; title: string; logoUrl: string | null;
  brand: UniTheme; dot: string; hasBrand: boolean;
};
export type ShowcaseAdminData = {
  notices: ShowcaseNotice[]; slides: ShowcaseSlide[]; universities: ShowcaseUniversity[];
};
export type UniversityBranding = {
  id: number; code: string; title: string; logoUrl: string | null;
  brand: UniTheme; hasBrand: boolean;
  saminConnection: {
    apiBaseUrl: string; authBaseUrl: string; clientId: string | null;
    username: string | null; isEnabled: boolean; lastSyncAt: string | null;
    hasSecret: boolean;
  } | null;
};

export const getShowcaseFull = () =>
  apiGet<{ ok: boolean; data: ShowcaseAdminData }>('/admin/login-showcase/full').then((r) => r.data);

export const saveShowcaseNotice = (body: Omit<ShowcaseNotice, 'id'> & { id?: number }) =>
  apiPost<{ ok: boolean; id: number }>('/admin/login-showcase/notice/save', body);
export const removeShowcaseNotice = (id: number) =>
  apiPost('/admin/login-showcase/notice/remove', { id });
export const saveShowcaseSlide = (body: Omit<ShowcaseSlide, 'id'> & { id?: number }) =>
  apiPost<{ ok: boolean; id: number }>('/admin/login-showcase/slide/save', body);
export const removeShowcaseSlide = (id: number) =>
  apiPost('/admin/login-showcase/slide/remove', { id });

async function uploadImage(path: string, field: string, file: File): Promise<string> {
  const fd = new FormData();
  fd.append(field, file);
  const res = await fetch(`/api/v2${path}`, { method: 'POST', credentials: 'same-origin', body: fd });
  const payload = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
  if (!res.ok || !payload?.url) throw new Error(payload?.error ?? `آپلود ناموفق بود (${res.status}).`);
  return payload.url;
}

export const uploadSlideImage = (file: File) =>
  uploadImage('/admin/login-showcase/slide-image', 'image', file);
export const uploadUniversityLogo = (universityId: number, file: File) =>
  uploadImage(`/admin/universities/${universityId}/logo`, 'logo', file);
export const deleteUniversityLogo = (universityId: number) =>
  apiPost(`/admin/universities/${universityId}/logo/delete`, {});

export const getUniversityBranding = (universityId: number) =>
  apiGet<{ ok: boolean; data: UniversityBranding }>(`/admin/universities/${universityId}/branding`).then((r) => r.data);
export const saveUniversityBrand = (universityId: number, brand: UniTheme) =>
  apiPost(`/admin/universities/${universityId}/brand`, { brand });
export const resetUniversityBrand = (universityId: number) =>
  apiPost(`/admin/universities/${universityId}/brand/reset`, {});
export const saveSaminConnection = (universityId: number, body: {
  clientId: string; clientSecret: string; username: string; password: string;
  apiBaseUrl: string; authBaseUrl: string;
}) => apiPost(`/admin/universities/${universityId}/samin-connection`, body);
