'use server';

import { actionFail } from '@/lib/error-engine';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { docTemplateViews, resetDocTemplate, saveDocTemplate } from '@/lib/doc-template-server';
import { isDocKind } from '@/lib/doc-template';

// ═══ کنش‌های «قالب اسناد» (ADMIN و GRADUATEAFFAIRS) ═══
// جدا از میز فارغ‌التحصیلی: مرز دسترسیِ ویرایش قالب رسمی باید مستقل بماند.

const fail = (e: unknown) => actionFail(e, { message: 'خطای نامشخص' });

async function guard() {
  return requireRole(['ADMIN', 'GRADUATEAFFAIRS']);
}

async function activeUniversityId(): Promise<number | null> {
  const uni = await getCurrentUniversity().catch(() => null);
  const id = uni?.id ?? null;
  return isRealUniversityId(id) ? id : null;
}

const PATHS = ['/admin/documents/templates', '/admin/graduation', '/admin/documents/print'];

export async function saveDocTemplateAction(input: {
  kind: string;
  title: string;
  templateHtml: string;
  templateKind?: string;
  qrSource?: string;
  qrUrlTemplate?: string;
  orientation?: string;
  requiresMinistryCode?: boolean;
  isActive?: boolean;
}) {
  const user = await guard();
  try {
    if (!isDocKind(input.kind)) throw new Error('نوع سند نامعتبر است.');
    const universityId = await activeUniversityId();
    await saveDocTemplate({ ...input, kind: input.kind, userId: user.id, universityId });
    PATHS.forEach((p) => revalidatePath(p));
    return { ok: true as const, views: await docTemplateViews(universityId) };
  } catch (e) { return fail(e); }
}

export async function resetDocTemplateAction(kind: string) {
  const user = await guard();
  try {
    if (!isDocKind(kind)) throw new Error('نوع سند نامعتبر است.');
    const universityId = await activeUniversityId();
    await resetDocTemplate(kind, user.id, universityId);
    PATHS.forEach((p) => revalidatePath(p));
    return { ok: true as const, views: await docTemplateViews(universityId) };
  } catch (e) { return fail(e); }
}

export async function toggleDocTemplateAction(kind: string, isActive: boolean) {
  const user = await guard();
  try {
    if (!isDocKind(kind)) throw new Error('نوع سند نامعتبر است.');
    const universityId = await activeUniversityId();
    const views = await docTemplateViews(universityId);
    const view = views.find((v) => v.kind === kind);
    if (!view) throw new Error('نوع سند یافت نشد.');
    if (!view.def) throw new Error('برای این نوع سند تعریفی ذخیره نشده است؛ ابتدا ذخیره کنید.');
    await saveDocTemplate({
      kind,
      title: view.def.title,
      templateHtml: view.def.templateHtml,
      templateKind: view.def.templateKind,
      qrSource: view.def.qrSource,
      qrUrlTemplate: view.def.qrUrlTemplate ?? '',
      orientation: view.def.orientation,
      requiresMinistryCode: view.def.requiresMinistryCode,
      isActive,
      userId: user.id,
      universityId,
    });
    PATHS.forEach((p) => revalidatePath(p));
    return { ok: true as const, views: await docTemplateViews(universityId) };
  } catch (e) { return fail(e); }
}
