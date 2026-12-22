'use client';

import { useEffect, useState } from 'react';
import Modal from '@/components/ui/Modal';

const SHORTCUTS_DISABLED_KEY = 'afagh:admin-shortcuts-disabled';
const SHORTCUTS_CHANGED_EVENT = 'afagh:admin-shortcuts-changed';

function readShortcutsDisabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SHORTCUTS_DISABLED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeShortcutsDisabled(disabled: boolean) {
  try {
    window.localStorage.setItem(SHORTCUTS_DISABLED_KEY, disabled ? '1' : '0');
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(SHORTCUTS_CHANGED_EVENT));
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  // inside a role that accepts text input
  const role = el.getAttribute?.('role');
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
  return false;
}

function isVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findSearchInput(): HTMLInputElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLInputElement>(
      'input[type="search"], input[type="text"], input:not([type])',
    ),
  ).filter((el) => !el.disabled && !el.readOnly && isVisible(el));

  const scored = candidates.map((el) => {
    const hay = `${el.placeholder || ''} ${el.getAttribute('aria-label') || ''} ${el.name || ''} ${el.id || ''}`.toLowerCase();
    let score = 0;
    if (el.type === 'search') score += 5;
    if (/(جستجو|فیلتر|search|filter)/.test(hay)) score += 4;
    // prefer inputs inside main content
    if (el.closest('main')) score += 2;
    // de-prioritize very short/utility inputs
    if ((el.placeholder || '').length > 0) score += 1;
    return { el, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (best && best.score > 0) return best.el;
  // fallback: first visible text-like input in main
  return candidates.find((el) => el.closest('main')) ?? candidates[0] ?? null;
}

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: '/', desc: 'تمرکز روی اولین فیلد جستجو در صفحه' },
  { keys: '?', desc: 'نمایش این راهنمای میانبرها' },
  { keys: 'Esc', desc: 'بستن این پنجره' },
];

export default function AdminShortcuts() {
  const [open, setOpen] = useState(false);
  const [disabled, setDisabled] = useState(false);

  useEffect(() => {
    setDisabled(readShortcutsDisabled());
    const sync = () => setDisabled(readShortcutsDisabled());
    window.addEventListener(SHORTCUTS_CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(SHORTCUTS_CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (open) setOpen(false);
        return;
      }

      if (disabled) return;
      if (isEditableTarget(e.target)) return;

      if (e.key === '/') {
        const input = findSearchInput();
        if (input) {
          e.preventDefault();
          input.focus();
          input.select?.();
        }
        return;
      }

      if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        setOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, disabled]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="نمایش میانبرهای صفحه‌کلید"
        title="میانبرهای صفحه‌کلید (؟)"
        className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 text-2xs font-bold text-white/90 transition hover:bg-white/20"
      >
        <span aria-hidden="true">⌨</span>
        <span className="hidden sm:inline">میانبرها</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="میانبرهای صفحه‌کلید" size="sm">
        <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            این میانبرها فقط زمانی فعال هستند که فوکوس داخل فیلد نوشتن نباشد.
          </p>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800/60">
            <span className="font-medium text-slate-700 dark:text-slate-200">فعال بودن میانبرهای صفحه‌کلید</span>
            <input
              type="checkbox"
              checked={!disabled}
              onChange={(e) => {
                const nextDisabled = !e.target.checked;
                setDisabled(nextDisabled);
                writeShortcutsDisabled(nextDisabled);
              }}
              className="h-4 w-4 accent-indigo-600"
              aria-label="فعال بودن میانبرهای صفحه‌کلید"
            />
          </label>
          <ul className="space-y-2">
            {SHORTCUTS.map((s) => (
              <li key={s.keys} className="flex items-center justify-between gap-3">
                <span>{s.desc}</span>
                <kbd className="inline-flex min-w-[2rem] items-center justify-center rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
                  {s.keys}
                </kbd>
              </li>
            ))}
          </ul>
          {disabled && (
            <p className="text-2xs text-amber-700 dark:text-amber-300">میانبرها غیرفعال هستند؛ از همین‌جا می‌توانید دوباره فعال کنید.</p>
          )}
        </div>
      </Modal>
    </>
  );
}
