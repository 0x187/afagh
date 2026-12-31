import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Link2, Printer, QrCode, ReceiptText, Trash2, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { StudentRequestRow } from '@/lib/student-api';
import {
  cancelStudentRequest,
  isCancelableStatus,
  issueApprovedTranscriptToken,
  issueEnrollmentCertificateQr,
  renderApprovedCertificateDoc,
  type ApprovedTranscriptToken,
  type EnrollmentCertificateQr,
} from '@/lib/student-requests-api';

// ═══ اقدامات پروندهٔ درخواست دانشجو (خوشهٔ ۵) ═══
// لغو فقط برای پروندهٔ در جریان؛ سند/QR فقط پس از تأیید نهایی همان نوع
// درخواست؛ کارنامهٔ مالی تأییدشده مستقیم به صفحهٔ مالی می‌رود. گارد نهایی
// همیشه سمت سرور است (مالکیت + وضعیت + نوع فرآیند).

function QrBlock({ qr, url, caption }: { qr: string; url: string; caption: string }) {
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      {/* SVG از سرور خودمان می‌آید (qr.SVG) */}
      <span className="inline-block size-40 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="text-[11px] font-bold text-muted-foreground">{caption}</p>
      <a href={url} target="_blank" rel="noreferrer" dir="ltr" className="max-w-full break-all text-[10px] text-primary hover:underline">
        {url}
      </a>
    </div>
  );
}

export function StudentRequestActions({
  req,
  studentName,
  studentCode,
  universityTitle,
  onChanged,
}: {
  req: StudentRequestRow;
  studentName: string;
  studentCode: string;
  universityTitle: string;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [transcriptQr, setTranscriptQr] = useState<ApprovedTranscriptToken | null>(null);
  const [certOpen, setCertOpen] = useState(false);
  const [certQr, setCertQr] = useState<EnrollmentCertificateQr | null>(null);
  const [docHtml, setDocHtml] = useState<string | null>(null);

  const approved = req.status === 'APPROVED';

  useEffect(() => {
    if (!certOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const [qrRes, docRes] = await Promise.all([
          issueEnrollmentCertificateQr(req.id),
          renderApprovedCertificateDoc(req.id),
        ]);
        if (cancelled) return;
        setCertQr(qrRes);
        setDocHtml(docRes.kind === 'HTML' && docRes.html ? docRes.html : null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'دریافت سند انجام نشد.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [certOpen, req.id]);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setBusy(null);
    }
  };

  const printCertificate = () => {
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return;
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const body = docHtml
      ?? `<div style="font-family:Tahoma,sans-serif;direction:rtl;text-align:center;padding:32px">
            <h2>${esc(universityTitle)}</h2><h3>گواهی اشتغال به تحصیل</h3>
            <p>بدین‌وسیله گواهی می‌شود آقای/خانم <b>${esc(studentName)}</b> به شمارهٔ دانشجویی <b>${esc(studentCode)}</b> در این دانشگاه مشغول به تحصیل است.</p>
            <p>شمارهٔ گواهی: <b dir="ltr">${esc(certQr?.code ?? req.certificateNumber ?? req.trackingCode)}</b></p>
          </div>`;
    w.document.write(
      `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8"><title>گواهی اشتغال به تحصیل</title></head>` +
        `<body>${body}${certQr ? `<div style="text-align:center">${certQr.qr}<p dir="ltr" style="font-size:11px">${esc(certQr.url)}</p></div>` : ''}</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {isCancelableStatus(req.status) ? (
          <Button
            size="sm"
            variant="outline"
            className="border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:hover:bg-rose-950"
            disabled={busy !== null}
            onClick={() => {
              if (!window.confirm('پس از لغو، پرونده دیگر در گردش بررسی نخواهد بود. درخواست لغو شود؟')) return;
              void run('cancel', async () => {
                await cancelStudentRequest(req.id);
                onChanged();
              });
            }}
          >
            <Trash2 className="size-4" aria-hidden />
            {busy === 'cancel' ? 'در حال لغو…' : 'لغو درخواست'}
          </Button>
        ) : null}

        {approved && req.processCode === 'ENROLLMENT_CERT' ? (
          <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setCertOpen(true)}>
            <FileText className="size-4" aria-hidden /> مشاهده و چاپ سند
          </Button>
        ) : null}

        {approved && req.processCode === 'FINANCE_STATEMENT' ? (
          <Button size="sm" asChild className="bg-emerald-600 hover:bg-emerald-700">
            <Link to="/student/finance">
              <ReceiptText className="size-4" aria-hidden /> مشاهدهٔ کارنامهٔ مالی تأییدشده
            </Link>
          </Button>
        ) : null}

        {approved && req.processCode === 'VALID_TRANSCRIPT' ? (
          <Button
            size="sm"
            className="bg-indigo-600 hover:bg-indigo-700"
            disabled={busy !== null}
            onClick={() =>
              void run('transcript', async () => {
                setTranscriptQr(await issueApprovedTranscriptToken(req.id));
              })
            }
          >
            <QrCode className="size-4" aria-hidden />
            {busy === 'transcript' ? 'در حال صدور…' : 'دریافت کارنامهٔ معتبر (QR)'}
          </Button>
        ) : null}
      </div>

      {error ? <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{error}</p> : null}

      {transcriptQr ? (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/40">
          <QrBlock qr={transcriptQr.qr} url={transcriptQr.url} caption="رمز تأیید کارنامهٔ معتبر — برای استعلام اسکن کنید" />
          <p className="mt-1 text-center text-[10px] text-muted-foreground">
            اعتبار تا: {new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(transcriptQr.expiresAt))}
          </p>
        </div>
      ) : null}

      {certOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl bg-background p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-black">گواهی اشتغال به تحصیل</h3>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={printCertificate}>
                  <Printer className="size-4" aria-hidden /> چاپ
                </Button>
                <Button size="sm" variant="ghost" aria-label="بستن" onClick={() => setCertOpen(false)}>
                  <X className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
            {docHtml ? (
              // قالب تعریف‌شدهٔ «تعاریف اسناد» از سرور رندر شده است.
              <div className="rounded-xl border border-border bg-white p-4 text-slate-900" dangerouslySetInnerHTML={{ __html: docHtml }} />
            ) : (
              <div className="rounded-xl border border-border bg-white p-6 text-center text-slate-900">
                <p className="text-sm font-black">{universityTitle}</p>
                <p className="mt-2 font-black">گواهی اشتغال به تحصیل</p>
                <p className="mt-3 text-sm leading-7">
                  بدین‌وسیله گواهی می‌شود آقای/خانم <b>{studentName}</b> به شمارهٔ دانشجویی{' '}
                  <b dir="ltr">{studentCode}</b> در این دانشگاه مشغول به تحصیل است.
                </p>
                <p className="mt-2 text-xs">
                  شمارهٔ گواهی: <b dir="ltr">{certQr?.code ?? req.certificateNumber ?? req.trackingCode}</b>
                </p>
              </div>
            )}
            {certQr ? (
              <div className="mt-3">
                <QrBlock qr={certQr.qr} url={certQr.url} caption="استعلام اصالت گواهی" />
              </div>
            ) : (
              <p className="mt-3 flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
                <Link2 className="size-3.5" aria-hidden /> در حال صدور QR استعلام…
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
