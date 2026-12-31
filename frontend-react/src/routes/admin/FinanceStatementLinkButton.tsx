import { useState } from 'react';
import { ExternalLink, Link2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { issueFinanceStatementToken } from '@/lib/student-requests-api';

// ═══ صدور لینک استعلام رسمی کارنامهٔ مالی توسط کارشناس مالی ═══
// توکن امضاشده با انقضا (FINANCE_STMT_TTL_MINUTES، سقف یک سال)؛ برگهٔ رسمی
// همان صفحهٔ عمومی verify-finance است و با QR چاپ می‌شود.

export function FinanceStatementLinkButton({ studentId }: { studentId: number }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const issue = async () => {
    setBusy(true);
    setError(null);
    setUrl(null);
    try {
      const issued = await issueFinanceStatementToken(studentId);
      setUrl(issued.verifyUrl);
      setExpiresAt(issued.expiresAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'صدور لینک استعلام انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size="sm" className="bg-emerald-700 hover:bg-emerald-600" disabled={busy} onClick={() => void issue()}>
        <Link2 className="size-4" aria-hidden />
        {busy ? 'در حال صدور…' : 'لینک استعلام رسمی'}
      </Button>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
        >
          باز کردن برگهٔ رسمی (چاپ با QR) <ExternalLink className="size-3.5" aria-hidden />
        </a>
      ) : null}
      {url && expiresAt ? (
        <span className="text-[10px] text-muted-foreground">
          اعتبار تا {new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(expiresAt))}
        </span>
      ) : null}
      {error ? <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{error}</span> : null}
    </span>
  );
}
