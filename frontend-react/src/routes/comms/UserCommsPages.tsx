// ═══ Wave D user pages: message inbox, polls voting, student welfare,
// announcements banner, notifications + prefs, document-request uploader ═══
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import PanelHero from '@/components/PanelHero';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  getActiveAnnouncements, getMessageInbox, getNotifications, getStudentDocRequests,
  getStudentWelfare, getViewerPolls, markMessageRead, notificationAction, submitWelfare,
  uploadDocRequest, votePoll, type Poll,
} from '@/lib/comms-api';
import { faDigits, faNumber } from '@/lib/fa';
import { WELFARE_KIND_FA, WELFARE_STATUS_FA } from '@/routes/admin/CommsAdminPages';
import { Empty, Field, Msg, PageHead, StatusBadge, faDateTime, selectCls, textareaCls } from './comms-ui';

// ── Announcements banner (student/professor dashboards) ─────────────────────

export function AnnouncementsBanner({ audience }: { audience: 'STUDENT' | 'PROFESSOR' }) {
  const { data } = useQuery({
    queryKey: ['announcements-active', audience],
    queryFn: () => getActiveAnnouncements(audience),
    staleTime: 60_000,
  });
  if (!data?.length) return null;
  return (
    <div className="space-y-2">
      {data.map((a) => (
        <Card key={a.id} className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40">
          <CardContent className="p-4">
            <p className="text-sm font-black">📢 {a.title}</p>
            <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{a.body}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// ── Notifications + exam-events preference (0184) ───────────────────────────

export function NotificationsCard() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: getNotifications, staleTime: 30_000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
  const actMut = useMutation({
    mutationFn: (body: { action: string; id?: number; examEvents?: boolean }) => notificationAction(body),
    onSuccess: refresh,
  });
  if (!data) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-sm">
          <span>🔔 اعلان‌ها{data.unreadCount ? ` (${faNumber(data.unreadCount)} خوانده‌نشده)` : ''}</span>
          {data.unreadCount ? (
            <Button size="sm" variant="outline" onClick={() => actMut.mutate({ action: 'read-all' })}>خواندن همه</Button>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {!data.items.length ? <Empty text="اعلانی ندارید." /> : data.items.slice(0, 10).map((n) => (
          <button key={n.id} type="button"
            className={`block w-full rounded-xl border p-3 text-right text-xs ${n.isRead ? 'border-border' : 'border-indigo-300 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-950/40'}`}
            onClick={() => { if (!n.isRead) actMut.mutate({ action: 'read', id: n.id }); }}>
            <span className="whitespace-pre-wrap">{n.text || n.eventCode}</span>
            <span className="mt-1 block text-[11px] text-muted-foreground">{faDateTime(n.createdAt)}</span>
          </button>
        ))}
        <label className="flex items-center gap-2 pt-1 text-xs">
          <input type="checkbox" checked={data.examEvents}
            onChange={(e) => actMut.mutate({ action: 'pref', examEvents: e.target.checked })} />
          اعلان رویدادهای آزمون (شروع/پایان/نمره) برای من ارسال شود
        </label>
      </CardContent>
    </Card>
  );
}

// ── Message inbox ────────────────────────────────────────────────────────────

export function MessageInboxPage({ title, hideHeader = false }: {
  title: string;
  /** حذف تیتر درونی وقتی صفحهٔ والد سربرگ ویترینی دارد (کارتابل استاد). */
  hideHeader?: boolean;
}) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(0);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['message-inbox', page], queryFn: () => getMessageInbox(page),
  });
  const readMut = useMutation({
    mutationFn: markMessageRead,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['message-inbox'] }),
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <Msg text="دریافت صندوق پیام ناموفق بود." />;
  return (
    <div className="space-y-3">
      {hideHeader ? (
        <p className="text-xs font-bold text-muted-foreground">
          {data.unreadCount ? `خوانده‌نشده: ${faNumber(data.unreadCount)}` : 'پیام خوانده‌نشده‌ای ندارید.'}
        </p>
      ) : (
        <PageHead title={title} hint={data.unreadCount ? `${faNumber(data.unreadCount)} پیام خوانده‌نشده دارید.` : 'پیام خوانده‌نشده‌ای ندارید.'} />
      )}
      <Card>
        <CardContent className="space-y-2 pt-4">
          {!data.items.length ? <Empty text="پیامی در صندوق شما نیست." /> : data.items.map((m) => (
            <div key={m.recipientId}
              className={`rounded-xl border p-3 text-xs ${m.isRead ? 'border-border' : 'border-indigo-300 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-950/40'}`}>
              <button type="button" className="flex w-full flex-wrap items-center gap-2 text-right"
                onClick={() => {
                  setOpenId(openId === m.messageId ? 0 : m.messageId);
                  if (!m.isRead) readMut.mutate(m.messageId);
                }}>
                <b className="text-sm">{m.title}</b>
                {!m.isRead ? <StatusBadge label="جدید" tone="warn" /> : null}
                <span className="text-muted-foreground">{faDateTime(m.createdAt)}</span>
              </button>
              {openId === m.messageId ? <p className="mt-2 whitespace-pre-wrap">{m.body}</p> : null}
            </div>
          ))}
          <div className="flex items-center justify-between pt-1 text-xs">
            <Button size="sm" variant="outline" disabled={!data.hasPrev} onClick={() => setPage(page - 1)}>صفحهٔ قبل</Button>
            <span>صفحهٔ {faDigits(page)} از {faDigits(data.totalPages)}</span>
            <Button size="sm" variant="outline" disabled={!data.hasNext} onClick={() => setPage(page + 1)}>صفحهٔ بعد</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
export const StudentMessagesPage = () => <MessageInboxPage title="✉️ پیام‌های من" />;
export const ProfessorMessagesPage = () => (
  <div className="space-y-4">
    <PanelHero
      tone="indigo"
      icon="✉️"
      eyebrow="کارتابل استاد"
      title="صندوق پیام‌ها"
      subtitle="خواندن و پاسخ به پیام‌های دریافتی از دانشجویان، همکاران و مدیریت"
    />
    <MessageInboxPage title="✉️ صندوق پیام‌ها" hideHeader />
  </div>
);

// ── Polls voting ─────────────────────────────────────────────────────────────

const PHASE_FA: Record<string, string> = {
  DRAFT: 'پیش‌نویس', SCHEDULED: 'هنوز شروع نشده', OPEN: 'در حال رأی‌گیری',
  ENDED: 'مهلت رأی‌گیری پایان یافته', CLOSED: 'بسته شده',
};

function PollCard({ poll }: { poll: Poll }) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const voteMut = useMutation({
    mutationFn: () => votePoll(poll.id, selected),
    onSuccess: () => { setMsg('رأی شما ثبت شد.'); void qc.invalidateQueries({ queryKey: ['viewer-polls'] }); },
    onError: (e: Error) => setMsg(e.message),
  });
  const toggle = (id: number) => {
    if (poll.maxChoices <= 1) { setSelected([id]); return; }
    setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  const voted = poll.myVoteOptionIds.length > 0;
  return (
    <Card>
      <CardContent className="space-y-2 pt-4 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <b className="text-sm">{poll.title}</b>
          <StatusBadge label={poll.kind === 'ELECTION' ? 'انتخابات' : 'نظرسنجی'} />
          <StatusBadge label={PHASE_FA[poll.phase] ?? poll.phase} tone={poll.phase === 'OPEN' ? 'ok' : 'muted'} />
          {voted ? <StatusBadge label="رأی داده‌اید" tone="ok" /> : null}
        </div>
        {poll.description ? <p className="text-muted-foreground">{poll.description}</p> : null}
        <p className="text-muted-foreground">
          {faDateTime(poll.startsAt)} تا {faDateTime(poll.endsAt)}
          {poll.maxChoices > 1 ? ` — حداکثر ${faDigits(poll.maxChoices)} انتخاب` : ''}
          {poll.resultsVisible ? ` — مجموع آرا: ${faNumber(poll.totalVotes)}` : ''}
        </p>
        <div className="space-y-1">
          {poll.options.map((o) => {
            const mine = poll.myVoteOptionIds.includes(o.id);
            return (
              <label key={o.id}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 ${mine ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40' : 'border-border'}`}>
                <span className="flex items-center gap-2">
                  {poll.canVote ? (
                    <input type={poll.maxChoices > 1 ? 'checkbox' : 'radio'} name={`poll-${poll.id}`}
                      checked={selected.includes(o.id)} onChange={() => toggle(o.id)} />
                  ) : null}
                  {o.title}{mine ? ' ✓' : ''}
                </span>
                {poll.resultsVisible ? <span>{faNumber(o.votes)} رأی ({faDigits(o.percent)}٪)</span> : null}
              </label>
            );
          })}
        </div>
        <Msg text={msg} />
        {poll.canVote ? (
          <Button size="sm" disabled={voteMut.isPending || !selected.length} onClick={() => voteMut.mutate()}>ثبت رأی</Button>
        ) : poll.voteDenial && !voted ? (
          <p className="text-muted-foreground">{poll.voteDenial}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function PollsVotePage({ hideHeader = false }: {
  /** حذف تیتر درونی وقتی صفحهٔ والد سربرگ ویترینی دارد (کارتابل استاد). */
  hideHeader?: boolean;
} = {}) {
  const { data, isLoading, isError } = useQuery({ queryKey: ['viewer-polls'], queryFn: getViewerPolls });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) return <Msg text="دریافت نظرسنجی‌ها ناموفق بود." />;
  return (
    <div className="space-y-3">
      {hideHeader ? null : (
        <PageHead title="🗳️ نظرسنجی و انتخابات" hint="رأی شما ناشناس ثبت می‌شود و فقط شمارش تجمیعی نمایش داده می‌شود." />
      )}
      {!data?.length ? (
        <Card><CardContent><Empty text="در حال حاضر نظرسنجی یا انتخاباتی برای شما منتشر نشده است." /></CardContent></Card>
      ) : data.map((p) => <PollCard key={p.id} poll={p} />)}
    </div>
  );
}

export const ProfessorPollsPage = () => (
  <div className="space-y-4">
    <PanelHero
      tone="indigo"
      icon="🗳️"
      eyebrow="کارتابل استاد"
      title="نظرسنجی‌ها و انتخابات"
      subtitle="در رأی‌گیری‌های باز شرکت کنید. رأی شما یک‌باره و ناشناس است و نتایج به‌صورت تجمیعی نمایش داده می‌شود."
    />
    <PollsVotePage hideHeader />
  </div>
);

// ── Student welfare ──────────────────────────────────────────────────────────

export function StudentWelfarePage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ kind: 'LOAN', title: '', details: '' });
  const { data, isLoading, isError } = useQuery({ queryKey: ['student-welfare'], queryFn: getStudentWelfare });
  const submitMut = useMutation({
    mutationFn: () => submitWelfare(form),
    onSuccess: () => {
      setMsg('درخواست رفاهی شما ثبت شد.');
      setForm({ kind: 'LOAN', title: '', details: '' });
      void qc.invalidateQueries({ queryKey: ['student-welfare'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) return <Msg text="دریافت درخواست‌های رفاهی ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="🤝 درخواست رفاهی" hint="وام، کمک‌هزینه، خوابگاه، سبد غذا و سایر درخواست‌های رفاهی." />
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">درخواست جدید</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          <Field label="نوع درخواست">
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={selectCls}>
              {Object.entries(WELFARE_KIND_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="عنوان"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <div className="sm:col-span-2">
            <Field label="جزئیات"><textarea value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} className={textareaCls} rows={3} /></Field>
          </div>
          <Button size="sm" disabled={submitMut.isPending} onClick={() => submitMut.mutate()}>ثبت درخواست</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">درخواست‌های من</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data?.length ? <Empty text="هنوز درخواست رفاهی ثبت نکرده‌اید." /> : data.map((r) => (
            <div key={r.id} className="rounded-xl border border-border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-sm">{r.title}</b>
                <StatusBadge label={WELFARE_KIND_FA[r.kind] ?? r.kind} />
                <StatusBadge label={WELFARE_STATUS_FA[r.status] ?? r.status}
                  tone={r.status === 'ACCEPTED' || r.status === 'DONE' ? 'ok' : r.status === 'REJECTED' ? 'bad' : 'warn'} />
                <span className="text-muted-foreground">{faDateTime(r.createdAt)}</span>
              </div>
              {r.details ? <p className="mt-1">{r.details}</p> : null}
              {r.decisionComment ? <p className="mt-1 text-muted-foreground">توضیح تصمیم: {r.decisionComment}</p> : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Student document requests (mounted in student documents page) ───────────

const DOC_REQ_FA: Record<string, string> = {
  PENDING: 'در انتظار بارگذاری', UPLOADED: 'بارگذاری‌شده، در انتظار بررسی',
  APPROVED: 'تأییدشده', REJECTED: 'ردشده — دوباره بارگذاری کنید', CANCELLED: 'لغوشده',
};

/** Client-side image quality metrics (canvas), as in Next DocumentRequestUploader. */
async function measureQuality(file: File) {
  if (!file.type.startsWith('image/')) return undefined;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(bmp, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const gray = new Float64Array(w * h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) {
      gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      sum += gray[i];
    }
    const mean = sum / (w * h);
    let varSum = 0; let lapSum = 0; let lapCount = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = gray[y * w + x];
        varSum += (v - mean) * (v - mean);
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
          const lap = 4 * v - gray[y * w + x - 1] - gray[y * w + x + 1] - gray[(y - 1) * w + x] - gray[(y + 1) * w + x];
          lapSum += lap * lap; lapCount++;
        }
      }
    }
    return {
      width: bmp.width, height: bmp.height,
      sharpness: lapCount ? lapSum / lapCount : 0,
      brightness: mean, contrast: Math.sqrt(varSum / (w * h)),
    };
  } catch {
    return undefined;
  }
}

export function StudentDocRequestsSection() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const fileRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const { data, isLoading } = useQuery({ queryKey: ['student-doc-requests'], queryFn: getStudentDocRequests });
  const uploadMut = useMutation({
    mutationFn: async (requestId: number) => {
      const file = fileRefs.current[requestId]?.files?.[0];
      if (!file) throw new Error('فایل انتخاب نشده است.');
      const quality = await measureQuality(file);
      return uploadDocRequest(requestId, file, quality);
    },
    onSuccess: (r) => {
      setMsg(`مدرک بارگذاری شد. کیفیت: ${r.quality.status} (امتیاز ${faDigits(r.quality.score)})`);
      void qc.invalidateQueries({ queryKey: ['student-doc-requests'] });
    },
    onError: (e: Error) => setMsg(e.message),
  });
  if (isLoading || !data?.length) return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">📄 مدارک درخواستی آموزش</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        <Msg text={msg} />
        {data.map((r) => (
          <div key={r.id} className="rounded-xl border border-border p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-sm">{r.title}</b>
              <StatusBadge label={DOC_REQ_FA[r.status] ?? r.status}
                tone={r.status === 'APPROVED' ? 'ok' : r.status === 'REJECTED' ? 'bad' : 'warn'} />
              {r.dueDate ? <span className="text-muted-foreground">مهلت: {faDateTime(r.dueDate)}</span> : null}
            </div>
            {r.note ? <p className="mt-1 text-muted-foreground">{r.note}</p> : null}
            {r.expertNote ? <p className="mt-1">نظر کارشناس: {r.expertNote}</p> : null}
            {r.qualityNotes ? <p className="mt-1 text-muted-foreground">کیفیت: {r.qualityNotes}</p> : null}
            {r.status === 'PENDING' || r.status === 'REJECTED' ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input type="file" accept="image/*,.pdf"
                  ref={(el) => { fileRefs.current[r.id] = el; }} className="text-xs" />
                <Button size="sm" disabled={uploadMut.isPending} onClick={() => uploadMut.mutate(r.id)}>بارگذاری مدرک</Button>
                <span className="text-[11px] text-muted-foreground">حداکثر ۱۰ مگابایت؛ تصویر واضح و خوانا باشد.</span>
              </div>
            ) : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
