import type { RequestPolicy } from '@/lib/request-policy-core';

/** وضعیت هر قاعده در صفحهٔ «سطح دسترسی/قواعد فعال دانشجو» (P0-03) */
export type AccessRuleStatus = 'ok' | 'blocked' | 'info';

export type AccessRule = {
  key: string;
  label: string;
  status: AccessRuleStatus;
  reason: string;
};

export type RequestAccessInput = {
  policy: RequestPolicy | null;
  currentTermNo: number | null;
  /** تعداد درخواست‌های غیرلغوشدهٔ همین فرآیند در ترم جاری */
  currentTermCount: number;
  /** آیا درخواست باز (در جریان) برای همین فرآیند وجود دارد */
  hasOpenRequest: boolean;
  /** عنوان فرآیند پیش‌نیاز (در صورت تنظیم بودن prereqProcessCode) */
  prereqTitle?: string | null;
  /** null = پیش‌نیازی تنظیم نشده */
  prereqApproved?: boolean | null;
  now?: Date;
};

export type RequestAccessEvaluation = {
  allowed: boolean;
  summary: string;
  rules: AccessRule[];
};

function formatFaDateTime(d: Date): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Tehran',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function formatFaNumber(n: number): string {
  try {
    return n.toLocaleString('fa-IR');
  } catch {
    return String(n);
  }
}

/**
 * ارزیابی قواعد فعال یک فرآیند برای دانشجو — منطق خالص و قابل تست.
 * پیش‌فرض سامانه در نبود policy فعال: مجاز.
 */
export function evaluateRequestAccess(input: RequestAccessInput): RequestAccessEvaluation {
  const now = input.now ?? new Date();
  const policy = input.policy;
  const rules: AccessRule[] = [];

  if (!policy || !policy.isActive) {
    rules.push({
      key: 'default',
      label: 'قاعدهٔ اختصاصی',
      status: 'info',
      reason: 'برای این فرآیند قاعدهٔ محدودکننده‌ای فعال نیست؛ ثبت درخواست با محدودیت‌های پیش‌فرض سامانه آزاد است.',
    });
    return { allowed: true, summary: 'ثبت درخواست مجاز است', rules };
  }

  // بازهٔ زمانی
  if (policy.windowStartAt) {
    const start = new Date(policy.windowStartAt);
    if (!Number.isNaN(start.getTime())) {
      if (now < start) {
        rules.push({
          key: 'window',
          label: 'بازهٔ زمانی ثبت',
          status: 'blocked',
          reason: `بازهٔ ثبت این درخواست از ${formatFaDateTime(start)} آغاز می‌شود.`,
        });
      } else if (policy.windowEndAt) {
        const end = new Date(policy.windowEndAt);
        if (!Number.isNaN(end.getTime())) {
          if (now > end) {
            rules.push({
              key: 'window',
              label: 'بازهٔ زمانی ثبت',
              status: 'blocked',
              reason: `بازهٔ ثبت این درخواست در ${formatFaDateTime(end)} پایان یافته است.`,
            });
          } else {
            rules.push({
              key: 'window',
              label: 'بازهٔ زمانی ثبت',
              status: 'ok',
              reason: `درون بازهٔ مجاز (تا ${formatFaDateTime(end)}) هستید.`,
            });
          }
        }
      } else {
        rules.push({
          key: 'window',
          label: 'بازهٔ زمانی ثبت',
          status: 'ok',
          reason: `بازهٔ ثبت از ${formatFaDateTime(start)} آغاز شده است.`,
        });
      }
    }
  } else if (policy.windowEndAt) {
    const end = new Date(policy.windowEndAt);
    if (!Number.isNaN(end.getTime())) {
      if (now > end) {
        rules.push({
          key: 'window',
          label: 'بازهٔ زمانی ثبت',
          status: 'blocked',
          reason: `بازهٔ ثبت این درخواست در ${formatFaDateTime(end)} پایان یافته است.`,
        });
      } else {
        rules.push({
          key: 'window',
          label: 'بازهٔ زمانی ثبت',
          status: 'ok',
          reason: `درون بازهٔ مجاز (تا ${formatFaDateTime(end)}) هستید.`,
        });
      }
    }
  }

  // سقف نیمسال
  if (policy.maxSemesters != null) {
    const termNo = Number(input.currentTermNo ?? 0);
    if (termNo > 0 && termNo > policy.maxSemesters) {
      rules.push({
        key: 'maxSemesters',
        label: 'سقف نیمسال',
        status: 'blocked',
        reason: `نیمسال فعلی شما (${formatFaNumber(termNo)}) از سقف مجاز (${formatFaNumber(policy.maxSemesters)}) بیشتر است.`,
      });
    } else if (termNo > 0) {
      rules.push({
        key: 'maxSemesters',
        label: 'سقف نیمسال',
        status: 'ok',
        reason: `نیمسال فعلی (${formatFaNumber(termNo)}) در سقف مجاز (${formatFaNumber(policy.maxSemesters)}) است.`,
      });
    } else {
      rules.push({
        key: 'maxSemesters',
        label: 'سقف نیمسال',
        status: 'info',
        reason: `حداکثر نیمسال مجاز: ${formatFaNumber(policy.maxSemesters)}.`,
      });
    }
  }

  // سقف تعداد در ترم
  if (policy.maxCountPerTerm != null) {
    const used = Math.max(0, Number(input.currentTermCount) || 0);
    if (used >= policy.maxCountPerTerm) {
      rules.push({
        key: 'maxCountPerTerm',
        label: 'سقف تعداد در ترم',
        status: 'blocked',
        reason: `سقف تعداد درخواست این فرآیند در ترم جاری (${formatFaNumber(policy.maxCountPerTerm)}) تکمیل شده است.`,
      });
    } else {
      rules.push({
        key: 'maxCountPerTerm',
        label: 'سقف تعداد در ترم',
        status: 'ok',
        reason: `مصرف‌شده در ترم جاری: ${formatFaNumber(used)} از ${formatFaNumber(policy.maxCountPerTerm)}.`,
      });
    }
  }

  // جلوگیری از درخواست باز تکراری
  if (policy.preventDuplicateOpen) {
    if (input.hasOpenRequest) {
      rules.push({
        key: 'duplicateOpen',
        label: 'درخواست باز تکراری',
        status: 'blocked',
        reason: 'شما یک درخواست باز (در جریان) برای این فرآیند دارید؛ پس از تعیین تکلیف آن می‌توانید درخواست جدید ثبت کنید.',
      });
    } else {
      rules.push({
        key: 'duplicateOpen',
        label: 'درخواست باز تکراری',
        status: 'ok',
        reason: 'درخواست باز فعالی برای این فرآیند ندارید.',
      });
    }
  }

  // پیش‌نیاز فرآیند دیگر
  if (policy.prereqProcessCode) {
    const title = input.prereqTitle || policy.prereqProcessCode;
    if (input.prereqApproved === false) {
      rules.push({
        key: 'prereq',
        label: 'پیش‌نیاز',
        status: 'blocked',
        reason: `ابتدا باید فرآیند «${title}» با وضعیت تأیید نهایی داشته باشید.`,
      });
    } else if (input.prereqApproved === true) {
      rules.push({
        key: 'prereq',
        label: 'پیش‌نیاز',
        status: 'ok',
        reason: `فرآیند پیش‌نیاز «${title}» تأیید شده است.`,
      });
    } else {
      rules.push({
        key: 'prereq',
        label: 'پیش‌نیاز',
        status: 'info',
        reason: `این درخواست به تأیید نهایی فرآیند «${title}» نیاز دارد.`,
      });
    }
  }

  // سقف واحد
  if (policy.maxUnits != null) {
    rules.push({
      key: 'maxUnits',
      label: 'سقف واحد',
      status: 'info',
      reason: `حداکثر واحد مجاز برای این درخواست: ${formatFaNumber(policy.maxUnits)} واحد.`,
    });
  }

  // سقف طول پیام
  if (policy.smsMaxLength != null) {
    rules.push({
      key: 'smsMaxLength',
      label: 'حداکثر طول پیام',
      status: 'info',
      reason: `طول متن درخواست نباید از ${formatFaNumber(policy.smsMaxLength)} کاراکتر بیشتر باشد.`,
    });
  }

  // هزینهٔ ترم اول
  if (policy.firstTermFee != null) {
    rules.push({
      key: 'firstTermFee',
      label: 'هزینهٔ ترم اول',
      status: 'info',
      reason: `هزینهٔ ثبت در ترم اول: ${formatFaNumber(policy.firstTermFee)} ریال.`,
    });
  }

  const allowed = !rules.some(r => r.status === 'blocked');
  return {
    allowed,
    summary: allowed ? 'ثبت درخواست مجاز است' : 'ثبت درخواست در حال حاضر مسدود است',
    rules,
  };
}
