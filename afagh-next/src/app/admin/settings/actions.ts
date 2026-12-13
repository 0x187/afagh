'use server';

import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { classrooms,
  exam_halls, departments, faculties, schedules } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { classroomOwnedBy, readClassroomUni } from '@/lib/offering-scheduling';

export interface SaveClassroomResult {
  ok: boolean;
  msg?: string;
  err?: string;
  /** شناسهٔ کلاسِ تازه‌ساخته‌شده (فقط برای حالت افزودن) */
  newId?: number;
}

/**
 * ذخیره/افزودن کلاس از سطح تنظیمات (ادمین). هم‌راستا با group-manager/classrooms
 * اما با گارد ادمین؛ فقط کلاسِ همین دانشگاه (fail-closed).
 *
 * بدون redirect تا پس از ذخیره صفحه نویگیت نشود و اسکرولِ کاربر (مخصوصاً برای
 * کلاس‌های پایینِ لیست) از دست نرود — نتیجه را برمی‌گرداند و فرمِ سمت‌کلاینت
 * پیام را سرجای خودش نشان می‌دهد.
 */
export async function adminSaveClassroomAction(
  _prev: SaveClassroomResult | null,
  fd: FormData,
): Promise<SaveClassroomResult> {
  /**
   * حذف از همان فرمِ ردیف می‌آید (دکمهٔ «حذف؟» با `intent=delete`).
   *
   * چرا؟ ردیف‌های جدولِ کلاس‌ها حالا هرکدام یک grid هستند و ستون‌ها باید زیر
   * سرسطر بنشینند؛ فرمِ دومِ تودرتو (حذف) این چیدمان را می‌شکست و HTML هم
   * فرمِ تودرتو را مجاز نمی‌داند.
   */
  if (String(fd.get('intent') ?? '') === 'delete') {
    return adminDeleteClassroomAction(_prev, fd);
  }
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const id = fd.get('id') ? Number(fd.get('id')) : 0;
    const name = String(fd.get('name') ?? '').trim();
    const cap = Number(fd.get('cap')) || 0;
    if (!name || cap <= 0) return { ok: false, err: 'نام کلاس و ظرفیت مثبت الزامی است.' };
    // کد کلاس اختیاری است (درخواست کاربر) — رشتهٔ خالی ⇒ NULL در پایگاه داده
    const code = String(fd.get('code') ?? '').trim() || null;
    const uni = await getCurrentUniversity().catch(() => null);
    const myUni = uni?.id ?? null;
    if (id) {
      const room = await readClassroomUni(db, id);
      if (!room || !classroomOwnedBy(room.universityId ?? null, myUni)) {
        return { ok: false, err: 'این کلاس متعلق به دانشگاه شما نیست.' };
      }
    }
    /**
     * دانشکده — جای «ساختمان» (درخواست آموزش: ساختمان در سامانه تعریف ندارد).
     * فقط دانشکده‌های همان دانشگاهِ فعال پذیرفته می‌شوند تا با سوییچ دانشگاه
     * ناسازگاری پیش نیاید.
     */
    let facultyId: number | null = null;
    let facultyName: string | null = null;
    const facultyRaw = String(fd.get('facultyId') ?? '').trim();
    if (facultyRaw) {
      const fid = Number(facultyRaw);
      const owned = Number.isInteger(fid) && fid > 0 && myUni != null
        ? await db
            .select({ id: faculties.id, name: faculties.name })
            .from(faculties)
            .where(and(eq(faculties.id, fid), eq(faculties.universityId, myUni)))
            .limit(1)
        : [];
      if (!owned.length) {
        return { ok: false, err: 'دانشکدهٔ انتخاب‌شده متعلق به دانشگاه فعال نیست.' };
      }
      facultyId = fid;
      facultyName = owned[0].name;
    }

    /**
     * «گروه مسئول» اتاق — اختیاری.
     *
     * برای اتاقی که مالِ یک گروه مشخص است، نه کل دانشکده: باشگاه‌ها و استخر مالِ
     * «گروه مشترک تربیت بدنی» هستند. تخصیص خودکار سهمیه (allocateRoomQuotas)
     * هر دو شیفتِ چنین اتاقی را مستقیم به همین گروه می‌دهد و آن را در توزیع
     * ظرفیت‌محور دانشکده شرکت نمی‌دهد.
     *
     * دامنه: فقط گروه‌های همین دانشگاه یا ردیف‌های عمومی (`universityId = NULL`).
     */
    let departmentId: number | null = null;
    const deptRaw = String(fd.get('departmentId') ?? '').trim();
    if (deptRaw) {
      const did = Number(deptRaw);
      const ownedDept = Number.isFinite(did) && myUni
        ? await db
            .select({ id: departments.id })
            .from(departments)
            .where(and(
              eq(departments.id, did),
              or(eq(departments.universityId, myUni), isNull(departments.universityId)),
            ))
            .limit(1)
        : [];
      if (!ownedDept.length) {
        return { ok: false, err: 'گروه انتخاب‌شده متعلق به دانشگاه فعال نیست.' };
      }
      departmentId = did;
    }

    const vals = {
      name,
      code,
      capacity: cap,
      roomType: String(fd.get('roomType') ?? '') || null,
      facultyId,
      departmentId,
      /**
       * نام دانشکده در ستون قدیمیِ `buildingName` هم نوشته می‌شود.
       *
       * چرا؟ ده‌ها صفحه (حضور و غیاب، تخصیص کارشناس، سالن امتحان، گزارش کلاس‌ها)
       * همین ستون را به‌عنوان «ساختمان کلاس» نمایش می‌دهند. تا وقتی همهٔ آن‌ها به
       * `facultyId` منتقل نشده‌اند، این هم‌نویسی از نمایشِ «بدون ساختمان» جلوگیری
       * می‌کند. `facultyId` منبع حقیقت است؛ این ستون فقط برای نمایش.
       */
      buildingName: facultyName,
      floor: String(fd.get('floor') ?? '') || null,
      rowsCount: Number(fd.get('rows')) || null,
      colsCount: Number(fd.get('cols')) || null,
      isActive: fd.get('isActive') == null ? 1 : (Number(fd.get('isActive')) ? 1 : 0),
      // مقدار «۰» (خیر) هم معتبر است؛ نباید مثل گذشته هر مقدارِ غیرِ null را «۱» کرد.
      isExamHall: fd.get('isExamHall') == null ? 0 : (Number(fd.get('isExamHall')) ? 1 : 0),
      examCapacity: Number(fd.get('examCapacity')) || null,
    };
        let savedClassroomId = id;
    if (id) {
      await db.update(classrooms).set(vals).where(eq(classrooms.id, id));
    } else {
      const [row] = await db.insert(classrooms).values({ ...vals, universityId: myUni }).returning({ id: classrooms.id });
      savedClassroomId = row?.id ?? null;
      if (row) {
        // کلاس تازه ساخته شد؛ id را برای سینک سالن امتحان نگه می‌داریم
      }
    }

    // همگام‌سازی با برنامه‌ریز امتحانات: اگر کلاس «سالن امتحان» علامت‌دار شد
    // رکورد متناظر را در exam_halls ایجاد/به‌روزرسانی می‌کنیم تا در
    // برنامه‌ریزی امتحان بدون درج دستی و تنظیم مجدد قابل استفاده باشد.
    if (vals.isExamHall === 1) {
      const hallPayload = {
        name,
        buildingName: vals.buildingName ?? null,
        totalCapacity: vals.examCapacity ?? vals.capacity ?? 1,
        rowsCount: vals.rowsCount ?? null,
        colsCount: vals.colsCount ?? null,
        universityId: myUni ?? null,
      };
      const existingHall = await db
        .select({ id: exam_halls.id })
        .from(exam_halls)
        .where(and(eq(exam_halls.name, name), myUni ? eq(exam_halls.universityId, myUni) : isNull(exam_halls.universityId)))
        .limit(1);
      if (existingHall[0]) {
        await db.update(exam_halls).set(hallPayload).where(eq(exam_halls.id, existingHall[0].id));
      } else {
        await db.insert(exam_halls).values(hallPayload);
      }
    }

    revalidatePath('/admin/settings');
    revalidatePath('/admin/weekly-board');
    revalidatePath('/admin/exams');
    return { ok: true, msg: vals.isExamHall === 1 ? `کلاس «${name}» ذخیره شد و به سالن‌های امتحان برنامه‌ریزی اضافه شد.` : `کلاس «${name}» ذخیره شد.`, newId: savedClassroomId ?? undefined };
  } catch (e) {
    return { ok: false, err: (e as Error)?.message ?? 'خطا در ذخیرهٔ کلاس.' };
  }
}

export async function adminDeleteClassroomAction(
  _prev: SaveClassroomResult | null,
  fd: FormData,
): Promise<SaveClassroomResult> {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const id = Number(fd.get('id'));
    const uni = await getCurrentUniversity().catch(() => null);
    const myUni = uni?.id ?? null;
    const room = await readClassroomUni(db, id);
    if (!room || !classroomOwnedBy(room.universityId ?? null, myUni)) {
      return { ok: false, err: 'این کلاس متعلق به دانشگاه شما نیست.' };
    }
    const used = await db.select({ id: schedules.id }).from(schedules).where(eq(schedules.roomId, id)).limit(1);
    if (used.length) {
      return { ok: false, err: 'این کلاس در برنامهٔ هفتگی استفاده می‌شود — ابتدا برنامه را حذف کنید.' };
    }
    await db.delete(classrooms).where(eq(classrooms.id, id));
    revalidatePath('/admin/settings');
    revalidatePath('/admin/weekly-board');
    return { ok: true, msg: 'کلاس حذف شد.' };
  } catch (e) {
    return { ok: false, err: (e as Error)?.message ?? 'خطا در حذف کلاس.' };
  }
}

/**
 * عملیات گروهی روی کلاس‌های انتخاب‌شده (تیک‌های کنار هر ردیف).
 *
 * `op` یکی از: `activate` | `deactivate` | `delete` · `ids` فهرستِ جداشده با کاما.
 *
 * قواعد:
 * - مالکیت تک‌تک بررسی می‌شود (`classroomOwnedBy`) — نه فقط با فیلتر دانشگاه،
 *   تا اگر شناسه‌ای از دانشگاه دیگر در فرم دستکاری شد، بی‌صدا نادیده گرفته شود.
 * - حذف گروهی، کلاس‌های دارای برنامهٔ هفتگی را رد می‌کند و بقیه را حذف می‌کند
 *   (به‌جای شکستِ کلِ دسته) و نتیجه را شفاف گزارش می‌دهد.
 */
export async function adminBulkClassroomAction(
  _prev: SaveClassroomResult | null,
  fd: FormData,
): Promise<SaveClassroomResult> {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const op = String(fd.get('op') ?? '');
    const ids = [...new Set(
      String(fd.get('ids') ?? '')
        .split(',')
        .map(s => Number(s.trim()))
        .filter(n => Number.isInteger(n) && n > 0),
    )];
    if (!ids.length) return { ok: false, err: 'هیچ کلاسی انتخاب نشده است.' };

    const uni = await getCurrentUniversity().catch(() => null);
    const myUni = uni?.id ?? null;
    const rows = await db
      .select({ id: classrooms.id, universityId: classrooms.universityId })
      .from(classrooms)
      .where(inArray(classrooms.id, ids));
    const owned = rows.filter(r => classroomOwnedBy(r.universityId ?? null, myUni)).map(r => r.id);
    const rejected = ids.length - owned.length;
    if (!owned.length) return { ok: false, err: 'کلاس‌های انتخاب‌شده متعلق به دانشگاه فعال نیستند.' };

    const tail = rejected ? ` (${rejected} مورد خارج از دانشگاه فعال نادیده گرفته شد)` : '';

    if (op === 'activate' || op === 'deactivate') {
      const on = op === 'activate';
      await db.update(classrooms).set({ isActive: on ? 1 : 0 }).where(inArray(classrooms.id, owned));
      revalidatePath('/admin/settings');
      revalidatePath('/admin/weekly-board');
      return { ok: true, msg: `${owned.length} کلاس ${on ? 'فعال' : 'غیرفعال'} شد.${tail}` };
    }

    if (op === 'update') {
      const set: { isActive?: number; isExamHall?: number } = {};
      const activeRaw = String(fd.get('isActive') ?? '').trim();
      if (activeRaw === '1' || activeRaw === '0') set.isActive = Number(activeRaw);
      const examRaw = String(fd.get('isExamHall') ?? '').trim();
      if (examRaw === '1' || examRaw === '0') set.isExamHall = Number(examRaw);
      if (Object.keys(set).length === 0) return { ok: false, err: 'هیچ تغییری انتخاب نشده است.' };

      await db.update(classrooms).set(set).where(inArray(classrooms.id, owned));

      // همگام‌سازی سالن امتحان (مثل ذخیرهٔ تکی): وقتی سالن امتحان «بله» شد.
      if (set.isExamHall === 1) {
        const full = await db
          .select({
            id: classrooms.id,
            name: classrooms.name,
            buildingName: classrooms.buildingName,
            capacity: classrooms.capacity,
            examCapacity: classrooms.examCapacity,
            rowsCount: classrooms.rowsCount,
            colsCount: classrooms.colsCount,
            universityId: classrooms.universityId,
          })
          .from(classrooms)
          .where(inArray(classrooms.id, owned));
        for (const r of full) {
          const hallPayload = {
            name: r.name,
            buildingName: r.buildingName ?? null,
            totalCapacity: r.examCapacity ?? r.capacity ?? 1,
            rowsCount: r.rowsCount ?? null,
            colsCount: r.colsCount ?? null,
            universityId: r.universityId ?? null,
          };
          const existingHall = await db
            .select({ id: exam_halls.id })
            .from(exam_halls)
            .where(and(eq(exam_halls.name, r.name), r.universityId ? eq(exam_halls.universityId, r.universityId) : isNull(exam_halls.universityId)))
            .limit(1);
          if (existingHall[0]) {
            await db.update(exam_halls).set(hallPayload).where(eq(exam_halls.id, existingHall[0].id));
          } else {
            await db.insert(exam_halls).values(hallPayload);
          }
        }
      }

      revalidatePath('/admin/settings');
      revalidatePath('/admin/weekly-board');
      revalidatePath('/admin/exams');
      const parts: string[] = [];
      if (set.isActive !== undefined) parts.push(set.isActive ? 'فعال' : 'غیرفعال');
      if (set.isExamHall !== undefined) parts.push(set.isExamHall ? 'سالن امتحان: بله' : 'سالن امتحان: خیر');
      return { ok: true, msg: `${owned.length.toLocaleString('fa-IR')} کلاس به‌روزرسانی شد (${parts.join('، ')}).${tail}` };
    }

    if (op === 'delete') {
      const used = await db
        .selectDistinct({ roomId: schedules.roomId })
        .from(schedules)
        .where(inArray(schedules.roomId, owned));
      const usedSet = new Set(used.map(u => u.roomId));
      const deletable = owned.filter(id => !usedSet.has(id));
      const blocked = owned.length - deletable.length;
      if (!deletable.length) {
        return { ok: false, err: `هیچ‌کدام حذف نشد — هر ${blocked} کلاس در برنامهٔ هفتگی استفاده می‌شود.` };
      }
      await db.delete(classrooms).where(inArray(classrooms.id, deletable));
      revalidatePath('/admin/settings');
      revalidatePath('/admin/weekly-board');
      const note = blocked ? ` ${blocked} کلاس به‌دلیل داشتن برنامهٔ هفتگی حذف نشد.` : '';
      return { ok: true, msg: `${deletable.length} کلاس حذف شد.${note}${tail}` };
    }

    return { ok: false, err: 'عملیات گروهی نامعتبر است.' };
  } catch (e) {
    return { ok: false, err: (e as Error)?.message ?? 'خطا در عملیات گروهی.' };
  }
}
