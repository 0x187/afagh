"use client";

import { useState } from "react";

type Props = {
  action: (formData: FormData) => void | Promise<void>;
  fields: Record<string, string | number>;
  label: string;
  confirmLabel?: string;
  cancelLabel?: string;
  message?: string;
  className?: string;
  confirmClassName?: string;
  pending?: boolean;
  ariaLabel?: string;
};

/**
 * Small inline-confirm wrapper for destructive server-action buttons.
 * First click reveals confirmation; second click submits.
 */
export default function ConfirmSubmit({
  action,
  fields,
  label,
  confirmLabel = "تأیید حذف",
  cancelLabel = "انصراف",
  message = "این عملیات قابل بازگشت نیست. مطمئن هستید؟",
  className = "",
  confirmClassName = "",
  ariaLabel,
}: Props) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
        aria-label={ariaLabel ?? label}
      >
        {label}
      </button>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-rose-50 px-2 py-1 text-2xs">
      <span className="text-rose-700">{message}</span>
      <form action={action} className="inline-flex">
        {Object.entries(fields).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={String(v)} />
        ))}
        <button type="submit" className={confirmClassName}>
          {confirmLabel}
        </button>
      </form>
      <button type="button" onClick={() => setOpen(false)} className="btn-ghost !px-2 !py-1 text-2xs min-h-[44px] lg:min-h-0">
        {cancelLabel}
      </button>
    </span>
  );
}
