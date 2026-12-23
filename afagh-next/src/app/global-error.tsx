'use client';

import { useEffect } from 'react';

/**
 * خطای سراسری (زمانی که layout هم دچار خطا شود).
 * این صفحه باید خودکفا باشد و HTML/body مستقل داشته باشد.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[global error]', error);
    void fetch('/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        where: 'global-error.tsx',
        url: typeof window !== 'undefined' ? window.location.href : '',
        message: error?.message,
        stack: error?.stack,
      }),
    }).catch(() => {});
  }, [error]);

  return (
    <html lang="fa" dir="rtl">
      <body style={{ margin: 0, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0a101c', fontFamily: 'system-ui, Tahoma, sans-serif', padding: 16 }}>
        <div style={{ background: '#1e293b', borderRadius: 24, padding: 32, maxWidth: 460, width: '100%', textAlign: 'center', border: '1px solid #253248', boxShadow: '0 10px 30px rgba(0,0,0,.4)' }}>
          <div style={{ fontSize: 44 }} aria-hidden="true">!</div>
          <h1 style={{ fontSize: 22, fontWeight: 900, color: '#eef2f9', margin: '12px 0 8px' }}>مشکلی در بارگذاری سامانه پیش آمد</h1>
          <p style={{ fontSize: 13, color: '#cbd5e1', fontWeight: 700, lineHeight: 1.9, margin: 0 }}>
            این مشکل ممکن است موقتی باشد. لطفاً یک بار دیگر تلاش کنید.
          </p>
          <p style={{ fontSize: 12, color: '#93a1b5', fontWeight: 700, lineHeight: 1.9, marginTop: 12 }}>
            اگر مشکل ادامه داشت، صفحه را ببندید و دوباره وارد شوید. در تماس با پشتیبانی، کد پیگیری را اعلام کنید.
          </p>
          {error.digest && (
            <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 12, fontFamily: 'monospace' }} dir="ltr">
              کد پیگیری: {error.digest}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginTop: 18 }}>
            <button
              onClick={reset}
              style={{ padding: '10px 20px', borderRadius: 16, border: 0, background: '#4f46e5', color: '#fff', fontWeight: 900, fontSize: 12, cursor: 'pointer' }}
            >
              تلاش دوباره
            </button>
            <a href="/" style={{ padding: '10px 20px', borderRadius: 16, border: '1px solid #475569', background: 'transparent', color: '#e2e8f0', fontWeight: 900, fontSize: 12, textDecoration: 'none' }}>
              صفحه اصلی
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
