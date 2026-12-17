import 'server-only';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  message_center_messages,
  message_center_recipients,
  roles,
  staff,
  students,
  user_roles,
  users,
} from '@/db/schema';
import { writeAuditEntry } from '@/lib/audit-writer';
import { notifyUserMultichannel } from '@/lib/messaging';
import {
  buildMessageReadAuditDetails,
  buildMessageSendAuditDetails,
  computeTotalPages,
  dedupeRecipientIds,
  deriveMessageStatus,
  normalizePage,
  normalizePageSize,
  rowToInboxItemDto,
  validateMessageCenterInput,
  type MessageCenterAudience,
  type MessageCenterDeliveryStatus,
  type MessageCenterInboxItemDto,
  type MessageCenterInput,
} from '@/lib/message-center-core';

export type ResolveRecipientsResult =
  | { ok: true; ids: number[] }
  | { ok: false; error: string };

async function professorIdsForUniversity(universityId: number): Promise<number[]> {
  const rows = (await db
    .selectDistinct({ id: users.id })
    .from(users)
    .innerJoin(staff, eq(staff.userId, users.id))
    .innerJoin(user_roles, eq(user_roles.userId, users.id))
    .innerJoin(roles, eq(roles.id, user_roles.roleId))
    .where(
      and(
        eq(staff.universityId, universityId),
        eq(users.isActive, 1),
        eq(roles.code, 'PROFESSOR'),
      )
    )
    .limit(5000)) as { id: number }[];
  return rows.map(r => r.id);
}

async function studentIdsForUniversity(universityId: number): Promise<number[]> {
  const rows = (await db
    .selectDistinct({ id: users.id })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .where(and(eq(students.universityId, universityId), eq(users.isActive, 1)))
    .limit(5000)) as { id: number }[];
  return rows.map(r => r.id);
}

/** حل مخاطبان در محدودهٔ دانشگاه فعال — همهٔ شناسه‌ها متعلق به همان دانشگاه و فعال‌اند. */
export async function resolveAudienceRecipientIds(
  universityId: number,
  audience: MessageCenterAudience,
  targetUserId: number | null,
): Promise<ResolveRecipientsResult> {
  if (!Number.isInteger(universityId) || universityId <= 0) {
    return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
  }

  if (audience === 'USER') {
    if (!targetUserId || !Number.isInteger(targetUserId) || targetUserId <= 0) {
      return { ok: false, error: 'شناسهٔ کاربر هدف نامعتبر است.' };
    }
    const [u] = await db
      .select({ id: users.id, universityId: users.universityId, isActive: users.isActive })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);
    if (!u || Number(u.isActive ?? 0) !== 1) {
      return { ok: false, error: 'کاربر هدف یافت نشد یا غیرفعال است.' };
    }
    if (u.universityId === universityId) return { ok: true, ids: [u.id] };
    const [stu] = await db
      .select({ id: students.id })
      .from(students)
      .where(and(eq(students.userId, u.id), eq(students.universityId, universityId)))
      .limit(1);
    if (stu) return { ok: true, ids: [u.id] };
    const [st] = await db
      .select({ id: staff.id })
      .from(staff)
      .where(and(eq(staff.userId, u.id), eq(staff.universityId, universityId)))
      .limit(1);
    if (st) return { ok: true, ids: [u.id] };
    return { ok: false, error: 'کاربر هدف متعلق به دانشگاه فعال نیست.' };
  }

  if (audience === 'STUDENT') {
    return { ok: true, ids: dedupeRecipientIds(await studentIdsForUniversity(universityId)) };
  }
  if (audience === 'PROFESSOR') {
    return { ok: true, ids: dedupeRecipientIds(await professorIdsForUniversity(universityId)) };
  }

  const [studentIds, professorIds] = await Promise.all([
    studentIdsForUniversity(universityId),
    professorIdsForUniversity(universityId),
  ]);
  return { ok: true, ids: dedupeRecipientIds([...studentIds, ...professorIds]) };
}

export type SendMessageCenterResult =
  | { ok: true; messageId: number; recipientCount: number }
  | { ok: false; error: string };

/**
 * ایجاد و ارسال پیام مرکز پیام.
 * پیام و گیرندگان در یک تراکنش ثبت می‌شوند، audit بدون PII نوشته می‌شود و
 * تحویل درون‌سامانه‌ای از مسیر notifyUserMultichannel (فقط کانال INAPP) انجام می‌گیرد.
 */
export async function createMessageCenterMessage(args: {
  actorUserId: number;
  universityId: number;
  input: MessageCenterInput;
}): Promise<SendMessageCenterResult> {
  const { actorUserId, universityId, input } = args;
  const validated = validateMessageCenterInput(input);
  if (!validated.ok || !validated.value) {
    return { ok: false, error: validated.errors.join(' ') || 'ورودی نامعتبر است.' };
  }
  const value = validated.value;

  let recipientIds: number[];
  try {
    const resolved = await resolveAudienceRecipientIds(universityId, value.audience, value.targetUserId);
    if (!resolved.ok) return resolved;
    recipientIds = resolved.ids;
  } catch {
    return { ok: false, error: 'خطا در تعیین مخاطبان پیام.' };
  }

  if (recipientIds.length === 0) {
    return { ok: false, error: 'هیچ مخاطب فعالی در دانشگاه با این مشخصات یافت نشد.' };
  }

  const now = new Date();
  let messageId = 0;
  try {
    messageId = await db.transaction(async tx => {
      const [inserted] = await tx
        .insert(message_center_messages)
        .values({
          universityId,
          senderUserId: actorUserId,
          title: value.title,
          body: value.body,
          audience: value.audience,
          targetUserId: value.targetUserId,
          createdAt: now,
        })
        .returning({ id: message_center_messages.id });
      const id = inserted?.id ?? 0;
      if (!id) throw new Error('INSERT_FAILED');

      for (let i = 0; i < recipientIds.length; i += 1000) {
        const chunk = recipientIds.slice(i, i + 1000);
        await tx.insert(message_center_recipients).values(
          chunk.map(userId => ({
            messageId: id,
            userId,
            universityId,
            isRead: 0,
            readAt: null,
            createdAt: now,
          }))
        );
      }

      await writeAuditEntry(tx, {
        actorUserId,
        action: 'MESSAGE_CENTER_SEND',
        entityType: 'message_center_message',
        entityId: id,
        details: JSON.stringify(
          buildMessageSendAuditDetails({
            universityId,
            messageId: id,
            audience: value.audience,
            recipientCount: recipientIds.length,
            targetUserId: value.targetUserId,
          })
        ),
      });
      return id;
    });
  } catch {
    return { ok: false, error: 'ثبت پیام انجام نشد.' };
  }

  // تحویل درون‌سامانه‌ای با استفاده از منطق موجود؛ هیچ کانال بیرونی فعالی ارسال نمی‌شود.
  const text = `${value.title}\n\n${value.body}`;
  const eventCode = `MSGCENTER_${messageId}`;
  for (let i = 0; i < recipientIds.length; i += 10) {
    const chunk = recipientIds.slice(i, i + 10);
    await Promise.allSettled(
      chunk.map(userId =>
        notifyUserMultichannel({ userId, eventCode, text, channels: ['INAPP'] })
      )
    );
  }

  return { ok: true, messageId, recipientCount: recipientIds.length };
}

export type AdminMessageDto = {
  id: number;
  title: string;
  body: string;
  audience: MessageCenterAudience;
  targetUserId: number | null;
  createdAt: string | null;
  delivery: MessageCenterDeliveryStatus;
};

export type AdminMessagesPage = {
  items: AdminMessageDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
};

/** فهرست پیام‌های ارسالی دانشگاه با وضعیت تحویل/خوانده‌شدن (بدون نمایش اطلاعات هویتی گیرندگان). */
export async function listAdminMessages(
  universityId: number,
  pageInput: unknown,
  pageSizeInput?: unknown,
): Promise<AdminMessagesPage> {
  const pageSize = normalizePageSize(pageSizeInput);
  const [countRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(message_center_messages)
    .where(eq(message_center_messages.universityId, universityId));
  const total = Number(countRow?.n ?? 0);
  const totalPages = computeTotalPages(total, pageSize);
  const page = Math.min(normalizePage(pageInput), totalPages);
  const offset = (page - 1) * pageSize;

  const rows = (await db
    .select({
      id: message_center_messages.id,
      title: message_center_messages.title,
      body: message_center_messages.body,
      audience: message_center_messages.audience,
      targetUserId: message_center_messages.targetUserId,
      createdAt: message_center_messages.createdAt,
      totalRecipients: sql<number>`count(${message_center_recipients.id})::int`,
      readCount: sql<number>`coalesce(sum(case when ${message_center_recipients.isRead} = 1 then 1 else 0 end), 0)::int`,
    })
    .from(message_center_messages)
    .leftJoin(message_center_recipients, eq(message_center_recipients.messageId, message_center_messages.id))
    .where(eq(message_center_messages.universityId, universityId))
    .groupBy(message_center_messages.id)
    .orderBy(desc(message_center_messages.createdAt), desc(message_center_messages.id))
    .limit(pageSize)
    .offset(offset)) as {
      id: number;
      title: string | null;
      body: string | null;
      audience: string | null;
      targetUserId: number | null;
      createdAt: Date | null;
      totalRecipients: number;
      readCount: number;
    }[];

  const items: AdminMessageDto[] = rows.map(r => ({
    id: r.id,
    title: r.title ?? '',
    body: r.body ?? '',
    audience: (String(r.audience ?? 'ALL').toUpperCase() as MessageCenterAudience),
    targetUserId: r.targetUserId ?? null,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
    delivery: deriveMessageStatus(r.totalRecipients, r.readCount),
  }));

  return {
    items,
    page,
    pageSize,
    total,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
  };
}

export type InboxPage = {
  items: MessageCenterInboxItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
  unreadCount: number;
};

/** صندوق پیام‌های کاربر در دانشگاه فعال — فقط گیرنده‌های همان کاربر و همان دانشگاه. */
export async function listInboxForUser(
  userId: number,
  universityId: number,
  pageInput: unknown,
  pageSizeInput?: unknown,
): Promise<InboxPage> {
  const pageSize = normalizePageSize(pageSizeInput);
  const scope = and(
    eq(message_center_recipients.userId, userId),
    eq(message_center_recipients.universityId, universityId),
    eq(message_center_messages.universityId, universityId)
  );

  const [countRow] = await db
    .select({
      n: sql<number>`count(*)::int`,
      unread: sql<number>`coalesce(sum(case when ${message_center_recipients.isRead} = 0 then 1 else 0 end), 0)::int`,
    })
    .from(message_center_recipients)
    .innerJoin(message_center_messages, eq(message_center_messages.id, message_center_recipients.messageId))
    .where(scope);
  const total = Number(countRow?.n ?? 0);
  const unreadCount = Number(countRow?.unread ?? 0);
  const totalPages = computeTotalPages(total, pageSize);
  const page = Math.min(normalizePage(pageInput), totalPages);
  const offset = (page - 1) * pageSize;

  const rows = (await db
    .select({
      messageId: message_center_messages.id,
      recipientId: message_center_recipients.id,
      universityId: message_center_recipients.universityId,
      title: message_center_messages.title,
      body: message_center_messages.body,
      audience: message_center_messages.audience,
      isRead: message_center_recipients.isRead,
      readAt: message_center_recipients.readAt,
      createdAt: message_center_messages.createdAt,
    })
    .from(message_center_recipients)
    .innerJoin(message_center_messages, eq(message_center_messages.id, message_center_recipients.messageId))
    .where(scope)
    .orderBy(desc(message_center_messages.createdAt), desc(message_center_recipients.id))
    .limit(pageSize)
    .offset(offset)) as Parameters<typeof rowToInboxItemDto>[0][];

  return {
    items: rows.map(rowToInboxItemDto),
    page,
    pageSize,
    total,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    unreadCount,
  };
}

export type MarkReadResult =
  | { ok: true; alreadyRead: boolean }
  | { ok: false; error: string };

/** علامت‌گذاری پیام به‌عنوان خوانده‌شده — فقط گیرندهٔ همان پیام و همان دانشگاه. */
export async function markMessageCenterRead(
  userId: number,
  universityId: number,
  messageIdInput: number,
): Promise<MarkReadResult> {
  const messageId = Number(messageIdInput);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    return { ok: false, error: 'شناسه پیام نامعتبر است.' };
  }
  try {
    const outcome = await db.transaction(async tx => {
      const [row] = await tx
        .select({ id: message_center_recipients.id, isRead: message_center_recipients.isRead })
        .from(message_center_recipients)
        .innerJoin(message_center_messages, eq(message_center_messages.id, message_center_recipients.messageId))
        .where(
          and(
            eq(message_center_recipients.messageId, messageId),
            eq(message_center_recipients.userId, userId),
            eq(message_center_recipients.universityId, universityId),
            eq(message_center_messages.universityId, universityId),
          )
        )
        .limit(1);
      if (!row) throw new Error('NOT_FOUND');
      if (Number(row.isRead ?? 0) === 1) return { alreadyRead: true };

      await tx
        .update(message_center_recipients)
        .set({ isRead: 1, readAt: new Date() })
        .where(eq(message_center_recipients.id, row.id));

      await writeAuditEntry(tx, {
        actorUserId: userId,
        action: 'MESSAGE_CENTER_READ',
        entityType: 'message_center_message',
        entityId: messageId,
        details: JSON.stringify(buildMessageReadAuditDetails({ universityId, messageId, read: true })),
      });
      return { alreadyRead: false };
    });
    return { ok: true, alreadyRead: outcome.alreadyRead };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_FOUND') {
      return { ok: false, error: 'پیام یافت نشد یا متعلق به شما/دانشگاه فعال نیست.' };
    }
    return { ok: false, error: 'ثبت وضعیت خوانده‌شدن انجام نشد.' };
  }
}
