'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import type { MessageCenterInput } from '@/lib/message-center-core';
import {
  createMessageCenterMessage,
  markMessageCenterRead,
} from '@/lib/message-center';

export type SendMessageCenterResult =
  | { ok: true; messageId: number; recipientCount: number }
  | { ok: false; error: string };

/** ارسال پیام/اطلاعیه از مرکز پیام — فقط ADMIN و محدود به دانشگاه فعال */
export async function adminSendMessageCenterAction(
  input: MessageCenterInput,
): Promise<SendMessageCenterResult> {
  let actor: { id: number };
  try {
    actor = await requireRole(['ADMIN']);
  } catch {
    return { ok: false, error: 'فقط مدیر سیستم (ADMIN) اجازه این عملیات را دارد.' };
  }
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const result = await createMessageCenterMessage({
    actorUserId: actor.id,
    universityId: uni.id,
    input,
  });
  if (!result.ok) return result;

  revalidatePath('/admin/messages');
  revalidatePath('/student/messages');
  revalidatePath('/professor/messages');
  return result;
}

/** پیگیری وضعیت: علامت‌گذاری پیام به‌عنوان خوانده‌شده توسط گیرنده */
export async function markMessageCenterReadAction(
  messageId: number,
): Promise<{ ok: true; alreadyRead: boolean } | { ok: false; error: string }> {
  let actor: { id: number };
  try {
    actor = await requireRole(['STUDENT', 'PROFESSOR']);
  } catch {
    return { ok: false, error: 'دسترسی به این عملیات ندارید.' };
  }
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const result = await markMessageCenterRead(actor.id, uni.id, messageId);
  if (!result.ok) return result;

  revalidatePath('/student/messages');
  revalidatePath('/professor/messages');
  revalidatePath('/admin/messages');
  return result;
}
