'use client';

import { type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

export default function ApplicantSubmitButton({
  children,
  pendingLabel = 'در حال ذخیره...',
  className = 'w-full min-h-[44px] rounded-xl bg-indigo-900 py-2.5 text-xs font-black text-white transition hover:bg-indigo-950 disabled:opacity-60 lg:min-h-0',
}: {
  children: ReactNode;
  pendingLabel?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={className}>
      {pending ? pendingLabel : children}
    </button>
  );
}
