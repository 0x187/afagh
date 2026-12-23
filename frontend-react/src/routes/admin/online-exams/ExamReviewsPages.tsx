import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  QUESTION_TYPE_FA, answerObjection, assignReview, councilDecision, faDateTime,
  openWindowGrant, regradeReview, rejectReview, reviewCase, reviewProfessors,
  reviewQueue, revokeWindowGrant, windowGrants,
} from '@/lib/online-exam-api';

// ═══ اعتراض و بازبینی برگه — port of admin/exam-reviews (+ [id]) ═══

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

export function ExamReviewsPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [grantCode, setGrantCode] = useState('');
  const [grantDays, setGrantDays] = useState('30');
  const [grantNote, setGrantNote] = useState('');

  const q = useQuery({ queryKey: ['exam-reviews'], queryFn: reviewQueue });
  const grantsQ = useQuery({
    queryKey: ['exam-review-grants'],
    queryFn: windowGrants,
    enabled: q.data?.privileged === true,
  });
  const rows = q.data?.rows ?? [];

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg(okMsg);
      void qc.invalidateQueries({ queryKey: ['exam-review-grants'] });
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-amber-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">📨 اعتراض و بازبینی برگهٔ امتحان</h1>
          <p className="mt-1 text-xs opacity-80">
            اعتراض پیش از نهایی‌شدن نمرات نزد استاد؛ بازبینی رسمی پس از آن نزد مدیر گروه و مصحح دوم
          </p>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : rows.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">درخواستی ثبت نشده است.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id}>
              <CardContent className="space-y-1 p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Link className="font-black hover:underline" to={`/admin/exam-reviews/${r.id}`}>
                    {r.studentName}
                  </Link>
                  <span className="text-xs text-muted-foreground">{faDigits(r.studentCode)} · {r.course}</span>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-900">
                    {r.kind === 'OBJECTION' ? 'اعتراض' : 'بازبینی رسمی'}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-black">{r.statusLabel}</span>
                  <span className="text-xs text-muted-foreground">
                    استاد: {r.professorName || '—'} · {faDateTime(r.createdAt)}
                    {r.attemptId ? ' · آزمون آنلاین' : ' · حضوری'}
                  </span>
                </div>
                <p className="line-clamp-2 text-xs text-muted-foreground">{r.reason}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {q.data?.privileged && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <h2 className="text-sm font-black">پنجرهٔ بازبینی برگه (مجوز ویژهٔ آموزش)</h2>
            <p className="text-xs text-muted-foreground">
              برای دانشجویی که مهلت نگهداری برگه‌اش گذشته، می‌توانید پنجرهٔ بازبینی باز کنید.
            </p>
            <div className="grid gap-2 md:grid-cols-4">
              <Input placeholder="شمارهٔ دانشجویی" value={grantCode} onChange={(e) => setGrantCode(e.target.value)} />
              <Input placeholder="مدت (روز)" inputMode="numeric" value={grantDays} onChange={(e) => setGrantDays(e.target.value)} />
              <Input placeholder="توضیح" value={grantNote} onChange={(e) => setGrantNote(e.target.value)} />
              <Button disabled={busy} onClick={() => void run(
                () => openWindowGrant(grantCode, Number(grantDays), grantNote), 'پنجرهٔ بازبینی باز شد ✅')}>
                بازکردن پنجره
              </Button>
            </div>
            {(grantsQ.data?.grants ?? []).map((g) => (
              <div key={g.id} className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                <span className="font-bold">{g.studentName}</span>
                <span className="text-xs text-muted-foreground">
                  {faDigits(g.studentCode)} · تا {faDateTime(g.validUntil)}{g.note ? ` · ${g.note}` : ''}
                </span>
                <Button variant="outline" size="sm" className="mr-auto" disabled={busy}
                  onClick={() => void run(() => revokeWindowGrant(g.id), 'مجوز لغو شد.')}>
                  لغو
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function ExamReviewDetailPage() {
  const { id } = useParams();
  const reviewId = Number(id);
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [staffId, setStaffId] = useState('');
  const [note, setNote] = useState('');
  const [proposed, setProposed] = useState('');

  const q = useQuery({ queryKey: ['exam-review', reviewId], queryFn: () => reviewCase(reviewId) });
  const profsQ = useQuery({ queryKey: ['exam-review-professors'], queryFn: reviewProfessors });
  const c = q.data;

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg(okMsg);
      void qc.invalidateQueries({ queryKey: ['exam-review', reviewId] });
      void qc.invalidateQueries({ queryKey: ['exam-reviews'] });
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!c) {
    return <p className="rounded-md bg-rose-50 p-4 text-sm font-bold text-rose-800">{(q.error as Error)?.message ?? 'درخواست پیدا نشد.'}</p>;
  }

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-amber-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">
            {c.row.kind === 'OBJECTION' ? '📨 اعتراض به نمره' : '🔍 بازبینی رسمی برگه'} — {c.row.studentName}
          </h1>
          <p className="mt-1 text-xs opacity-80">
            {faDigits(c.row.studentCode)} · {c.row.course} · استاد: {c.row.professorName || '—'}
            {c.headName ? ` · مدیر گروه: ${c.headName}` : ''}
            {c.assignedName ? ` · مصحح دوم: ${c.assignedName}` : ''}
          </p>
          <span className="mt-2 inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-black">
            {c.row.statusLabel}
          </span>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}

      <Card>
        <CardContent className="space-y-2 p-4 text-sm">
          <p><span className="font-black">دلیل دانشجو:</span> {c.row.reason}</p>
          <p className="text-xs text-muted-foreground">
            نمرهٔ اولیه: {c.originalScore != null ? faDigits(c.originalScore) : '—'}
            {c.proposedScore != null && <> · پیشنهادی مصحح دوم: {faDigits(c.proposedScore)}</>}
            {c.finalScore != null && <> · نمرهٔ نهایی: {faDigits(c.finalScore)}</>}
          </p>
          {c.professorReply && (
            <p className="rounded-md bg-muted p-2 text-xs">
              <span className="font-black">پاسخ استاد:</span> {c.professorReply}
              {c.professorReplyAt && <span className="text-muted-foreground"> ({faDateTime(c.professorReplyAt)})</span>}
            </p>
          )}
          {c.regradeNote && <p className="text-xs"><span className="font-black">یادداشت بازتصحیح:</span> {c.regradeNote}</p>}
          {c.councilNote && (
            <p className="text-xs">
              <span className="font-black">تصمیم شورا:</span>{' '}
              {c.councilDecision === 'APPLY_CHANGE' ? 'اعمال تغییر نمره' : 'حفظ نمرهٔ اولیه'} — {c.councilNote}
            </p>
          )}
          {c.rejectNote && <p className="text-xs"><span className="font-black">دلیل رد:</span> {c.rejectNote}</p>}
        </CardContent>
      </Card>

      {c.canAnswer && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">پاسخ استاد به اعتراض</h2>
            <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 text-sm"
              placeholder="پاسخ شما به دانشجو" value={reply} onChange={(e) => setReply(e.target.value)} />
            <Button disabled={busy} onClick={() => void run(() => answerObjection(reviewId, reply), 'پاسخ ثبت شد ✅')}>
              ثبت پاسخ
            </Button>
          </CardContent>
        </Card>
      )}

      {c.canAssign && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">تعیین مصحح دوم</h2>
            <select className={selectCls} value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">انتخاب استاد…</option>
              {(profsQ.data?.professors ?? []).map((p) => (
                <option key={p.staffId} value={p.staffId}>{p.name}</option>
              ))}
            </select>
            <Button disabled={busy || !staffId}
              onClick={() => void run(() => assignReview(reviewId, Number(staffId)), 'مصحح دوم تعیین شد ✅')}>
              ارجاع به مصحح دوم
            </Button>
          </CardContent>
        </Card>
      )}

      {c.canRegrade && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">بازتصحیح برگه</h2>
            <div className="grid gap-2 md:grid-cols-2">
              <Input placeholder="نمرهٔ پیشنهادی" inputMode="decimal" value={proposed}
                onChange={(e) => setProposed(e.target.value)} />
              <Input placeholder="یادداشت بازتصحیح" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <Button disabled={busy}
              onClick={() => void run(() => regradeReview(reviewId, Number(proposed), note), 'بازتصحیح ثبت شد ✅')}>
              ثبت بازتصحیح
            </Button>
          </CardContent>
        </Card>
      )}

      {c.canCouncil && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">تصمیم شورا</h2>
            <Input placeholder="یادداشت شورا" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex gap-2">
              <Button disabled={busy}
                onClick={() => void run(() => councilDecision(reviewId, 'APPLY_CHANGE', note), 'تغییر نمره اعمال شد ✅')}>
                اعمال نمرهٔ پیشنهادی
              </Button>
              <Button variant="outline" disabled={busy}
                onClick={() => void run(() => councilDecision(reviewId, 'KEEP_ORIGINAL', note), 'نمرهٔ اولیه حفظ شد.')}>
                حفظ نمرهٔ اولیه
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {c.canReject && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">رد درخواست</h2>
            <Input placeholder="دلیل رد" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button variant="outline" disabled={busy}
              onClick={() => void run(() => rejectReview(reviewId, note), 'درخواست رد شد.')}>
              رد درخواست
            </Button>
          </CardContent>
        </Card>
      )}

      {c.questions.length > 0 && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">برگهٔ آزمون آنلاین</h2>
            {c.questions.map((qq) => (
              <div key={qq.id} className="rounded-md border p-3 text-sm">
                <p className="font-bold">
                  {faDigits(qq.order + 1)}. [{QUESTION_TYPE_FA[qq.type] ?? qq.type}] {qq.stem}
                  <span className="mr-2 text-xs text-muted-foreground">
                    بارم {faDigits(qq.score)} · نمره {qq.finalScore != null ? faDigits(qq.finalScore) : '—'}
                  </span>
                </p>
                <p className="mt-1 whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">
                  {qq.studentText || '— بدون پاسخ —'}
                </p>
                {qq.files.map((f) => (
                  <p key={f.id} className="mt-1 text-xs">
                    📎 {f.url
                      ? <a className="font-bold text-indigo-700 hover:underline" href={f.url} target="_blank" rel="noreferrer">{f.name || 'فایل پاسخ'}</a>
                      : (f.name || f.id)}
                  </p>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Link className="text-sm font-bold text-indigo-700 hover:underline" to="/admin/exam-reviews">
        ← همهٔ درخواست‌ها
      </Link>
    </div>
  );
}
