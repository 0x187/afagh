export type WelfareKind = 'LOAN' | 'GRANT' | 'DORMITORY' | 'FOOD_BASKET' | 'OTHER';
export type WelfareStatus = 'SUBMITTED' | 'UNDER_REVIEW' | 'ACCEPTED' | 'REJECTED' | 'DONE';

export const WELFARE_KINDS: WelfareKind[] = ['LOAN', 'GRANT', 'DORMITORY', 'FOOD_BASKET', 'OTHER'];
export const WELFARE_STATUSES: WelfareStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED', 'DONE'];

export const WELFARE_KIND_LABELS: Record<WelfareKind, string> = {
  LOAN: 'وام',
  GRANT: 'کمک‌هزینه',
  DORMITORY: 'خوابگاه',
  FOOD_BASKET: 'سبد غذا',
  OTHER: 'سایر',
};

export const WELFARE_STATUS_LABELS: Record<WelfareStatus, string> = {
  SUBMITTED: 'ثبت شده',
  UNDER_REVIEW: 'در حال بررسی',
  ACCEPTED: 'پذیرفته شده',
  REJECTED: 'رد شده',
  DONE: 'بسته شده',
};

export const WELFARE_STATUS_BADGE: Record<WelfareStatus, string> = {
  SUBMITTED: 'bg-sky-50 text-sky-800 border-sky-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  ACCEPTED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-800 border-rose-200',
  DONE: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const WELFARE_TITLE_MAX = 200;
export const WELFARE_DETAILS_MAX = 2000;
export const WELFARE_COMMENT_MAX = 1000;

export function isWelfareKind(v: unknown): v is WelfareKind {
  return typeof v === 'string' && (WELFARE_KINDS as string[]).includes(v);
}

export function isWelfareStatus(v: unknown): v is WelfareStatus {
  return typeof v === 'string' && (WELFARE_STATUSES as string[]).includes(v);
}

export function normalizeText(v: unknown): string {
  return String(v ?? '').trim().replace(/\s+/g, ' ');
}

export type WelfareInput = {
  kind: unknown;
  title: unknown;
  details?: unknown;
};

export type WelfareValidationOk = {
  ok: true;
  value: { kind: WelfareKind; title: string; details: string | null };
};
export type WelfareValidationErr = { ok: false; error: string };
export type WelfareValidationResult = WelfareValidationOk | WelfareValidationErr;

export function validateWelfareInput(input: WelfareInput): WelfareValidationResult {
  if (!isWelfareKind(input.kind)) {
    return { ok: false, error: 'نوع درخواست نامعتبر است.' };
  }
  const title = normalizeText(input.title);
  if (!title) return { ok: false, error: 'عنوان درخواست الزامی است.' };
  if (title.length > WELFARE_TITLE_MAX) {
    return { ok: false, error: `عنوان درخواست نباید بیشتر از ${WELFARE_TITLE_MAX} نویسه باشد.` };
  }

  const rawDetails = String(input.details ?? '').trim();
  const details = rawDetails ? rawDetails.replace(/\s+/g, ' ') : null;
  if (details && details.length > WELFARE_DETAILS_MAX) {
    return { ok: false, error: `توضیحات نباید بیشتر از ${WELFARE_DETAILS_MAX} نویسه باشد.` };
  }

  return { ok: true, value: { kind: input.kind, title, details } };
}

// Allowed transitions: from -> to[]
export const WELFARE_TRANSITIONS: Record<WelfareStatus, WelfareStatus[]> = {
  SUBMITTED: ['UNDER_REVIEW', 'ACCEPTED', 'REJECTED'],
  UNDER_REVIEW: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: ['DONE'],
  REJECTED: ['DONE'],
  DONE: [],
};

export function canTransitionWelfareStatus(from: WelfareStatus, to: WelfareStatus): boolean {
  return WELFARE_TRANSITIONS[from].includes(to);
}

export type WelfareDecisionInput = {
  from: unknown;
  to: unknown;
  decisionComment?: unknown;
};

export type WelfareDecisionOk = {
  ok: true;
  value: { to: WelfareStatus; decisionComment: string | null; closedAt: 'now' | null };
};
export type WelfareDecisionResult = WelfareDecisionOk | WelfareValidationErr;

export function validateWelfareDecision(input: WelfareDecisionInput): WelfareDecisionResult {
  if (!isWelfareStatus(input.from) || !isWelfareStatus(input.to)) {
    return { ok: false, error: 'وضعیت درخواست نامعتبر است.' };
  }
  if (input.from === input.to) {
    return { ok: false, error: 'وضعیت جدید باید با وضعیت فعلی متفاوت باشد.' };
  }
  if (!canTransitionWelfareStatus(input.from, input.to)) {
    return {
      ok: false,
      error: `تغییر وضعیت از «${WELFARE_STATUS_LABELS[input.from]}» به «${WELFARE_STATUS_LABELS[input.to]}» مجاز نیست.`,
    };
  }

  const rawComment = String(input.decisionComment ?? '').trim();
  const comment = rawComment ? rawComment.replace(/\s+/g, ' ') : null;
  if (comment && comment.length > WELFARE_COMMENT_MAX) {
    return { ok: false, error: `توضیح تصمیم نباید بیشتر از ${WELFARE_COMMENT_MAX} نویسه باشد.` };
  }

  // Comment is mandatory for decisions (ACCEPTED/REJECTED)
  if ((input.to === 'ACCEPTED' || input.to === 'REJECTED') && !comment) {
    return { ok: false, error: 'ثبت توضیح برای تصمیم (پذیرش یا رد) الزامی است.' };
  }

  return {
    ok: true,
    value: {
      to: input.to,
      decisionComment: comment,
      closedAt: input.to === 'DONE' ? 'now' : null,
    },
  };
}
