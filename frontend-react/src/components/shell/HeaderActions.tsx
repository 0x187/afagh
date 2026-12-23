import { ThemeToggle } from '@/components/shell/ThemeToggle';
import { logout } from '@/lib/auth-api';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useState } from 'react';

/**
 * Header tool cluster — theme / logout (the guide/PDF menu was removed
 * upstream), port of components/HeaderActions.tsx.
 */
export function HeaderActions() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  async function doLogout() {
    setBusy(true);
    try {
      await logout();
    } catch {
      /* the client-side session is cleared regardless */
    }
    await queryClient.invalidateQueries({ queryKey: ['session'] });
    setBusy(false);
    navigate('/login', { replace: true });
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <ThemeToggle />
      <button
        type="button"
        onClick={doLogout}
        disabled={busy}
        className="inline-flex h-8 items-center rounded-lg bg-rose-600 px-3 text-xs font-bold text-white transition-colors hover:bg-rose-500 disabled:opacity-50"
      >
        <span className="sm:hidden">خروج</span>
        <span className="hidden sm:inline">خروج از سامانه</span>
      </button>
    </div>
  );
}
