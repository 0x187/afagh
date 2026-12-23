import { useEffect } from 'react';
import { OFFLINE_SNAPSHOT_KEY } from '@/lib/offline-snapshot';
import { PwaOfflineSync } from './PwaOfflineSync';

// ═══ Service Worker registration — port of the Next PwaRegister (cutover) ═══
// Registered under the SPA base (/app/) so it works in strangler mode
// (Next still owns /sw.js at the root) and in Go-only mode alike.
// Only in production; not registered in dev so HMR stays untouched.
// On the login page any previous student's offline snapshot is cleared.
export function PwaRegister() {
  useEffect(() => {
    if (window.location.pathname.endsWith('/login')) {
      try {
        window.localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
      } catch {
        /* storage unavailable */
      }
    }
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      const base = import.meta.env.BASE_URL; // '/app/'
      navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {
        /* Missing SW doesn't break the main experience */
      });
    }
  }, []);
  return <PwaOfflineSync />;
}
