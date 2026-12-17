'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireRoleOrPermission } from '@/lib/permissions-enforcer';
import { normalizeNationalIdInput, SEARCH_NID_FILTER_COOKIE } from '@/lib/advanced-search-core';

/** کوکی HttpOnly و کوتاه‌مدتِ فیلتر کد ملی — مقدار خام هرگز در URL/Referer نمی‌رود. */
const NID_COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/admin/search',
  maxAge: 15 * 60,
};

export async function setNationalIdFilterAction(formData: FormData): Promise<void> {
  await requireRoleOrPermission(
    ['ADMIN', 'EDU_EXPERT', 'ARCHIVE_EXPERT', 'MILITARY_OFFICER', 'VICE_EDU', 'DEP_HEAD', 'GRADUATEAFFAIRS'],
    ['students:view_dossier'],
  );
  const store = await cookies();
  const clear = formData.get('clear') === '1';
  const raw = formData.get('nationalId');
  const clean = clear ? '' : normalizeNationalIdInput(typeof raw === 'string' ? raw : '');
  if (clean) {
    store.set(SEARCH_NID_FILTER_COOKIE, clean, NID_COOKIE_OPTS);
  } else {
    store.set(SEARCH_NID_FILTER_COOKIE, '', { ...NID_COOKIE_OPTS, maxAge: 0 });
  }
  revalidatePath('/admin/search');
}
