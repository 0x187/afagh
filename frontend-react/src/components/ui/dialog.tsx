import * as React from 'react';

// ═══ Shared modal wrapper (dialog a11y) ═══
//
// One accessible overlay for every `fixed inset-0` modal in the app:
// role="dialog" + aria-modal + aria-label, Escape to close (topmost only
// when dialogs nest), Tab focus trap, initial focus into the dialog, focus
// restore to the opener on unmount, backdrop click to close, and body
// scroll lock while any dialog is open. Omit onClose for non-dismissable
// overlays (e.g. the session lock): Escape/backdrop then do nothing, but
// the focus trap still applies.
//
// Usage: the wrapper replaces the overlay <div>; the existing panel stays
// as its child unchanged (its stopPropagation is harmless — backdrop close
// only fires when the click target is the overlay itself).

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Stack of open dialog ids so Escape/Tab only affect the topmost dialog.
const dialogStack: symbol[] = [];
let scrollLocks = 0;
let prevOverflow = '';

function lockScroll() {
  if (scrollLocks === 0) {
    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks++;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = prevOverflow;
}

/**
 * Dialog behavior for an existing overlay element (e.g. a drawer that is a
 * permanent sidebar on desktop and only modal when open on mobile).
 */
export function useDialogA11y(
  ref: React.RefObject<HTMLElement | null>,
  open: boolean,
  onClose?: () => void,
) {
  const closeRef = React.useRef(onClose);
  React.useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    const id = Symbol('dialog');
    dialogStack.push(id);
    lockScroll();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Initial focus: respect an autoFocus inside, else first focusable,
    // else the dialog container itself.
    if (!el.contains(document.activeElement)) {
      const first = el.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? el).focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        if (closeRef.current) {
          e.preventDefault();
          e.stopPropagation();
          closeRef.current();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const i = dialogStack.indexOf(id);
      if (i >= 0) dialogStack.splice(i, 1);
      unlockScroll();
      // Restore focus to the opener when it is still in the document.
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [ref, open]);
}

export type ModalProps = {
  /** Accessible name of the dialog (Persian, matches the visible title). */
  label: string;
  /** Close handler for Escape/backdrop; omit for non-dismissable overlays. */
  onClose?: () => void;
  /** Overlay classes; defaults to the common centered dim backdrop. */
  className?: string;
  dir?: 'rtl' | 'ltr';
  children: React.ReactNode;
};

const DEFAULT_OVERLAY =
  'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4';

export function Modal({ label, onClose, className, dir, children }: ModalProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  useDialogA11y(ref, true, onClose);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      dir={dir}
      tabIndex={-1}
      className={className ?? DEFAULT_OVERLAY}
      onClick={(e) => {
        if (onClose && e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}
