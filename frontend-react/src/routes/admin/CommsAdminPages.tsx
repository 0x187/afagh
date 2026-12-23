// ═══ Wave D admin pages: announcements, message center, polls, org posts,
// term windows, supervisor reviews, welfare, applicants, document requests,
// request policies — port of FINAL Next admin modules ═══
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  cancelDocRequest, createDocRequest, createOrgAssignment, deactivateOrgAssignment,
  decideWelfare, deleteAnnouncement, deleteOrgPost, deletePoll, getAdminAnnouncements,
  getAdminApplicants, getAdminDocRequests, getAdminMessages, getAdminPolls, getAdminWelfare,
  getOrgPosts, getRequestPolicies, getSupervisorReviews, getTermWindows, reviewApplicant,
  saveAnnouncement, saveOrgPost, savePoll, saveRequestPolicy, saveTermWindow,
  searchOrgUsers, sendAdminMessage, setPollStatus, submitSupervisorReview,
  toggleTermWindow, updateSupervisorReviewStatus, verifyDocRequest,
  type AdminApplicant, type Announcement, type OrgPost, type Poll, type TermWindow,
} from '@/lib/comms-api';
import { faDigits, faNumber } from '@/lib/fa';
import {
  AUDIENCE_FA, Empty, Field, Msg, PageHead, StatusBadge, faDateTime, selectCls,
  textareaCls, toLocalInput,
} from '@/routes/comms/comms-ui';

function useMsg() {
  const [msg, setMsg] = useState<string | null>(null);
  return { msg, setMsg, onError: (e: Error) => setMsg(e.message) };
}

// ── Announcements ────────────────────────────────────────────────────────────

export function AdminAnnouncementsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [form, setForm] = useState({ id: 0, title: '', body: '', audience: 'ALL', startsAt: '', endsAt: '', isActive: true });
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-announcements'], queryFn: getAdminAnnouncements });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-announcements'] });
  const saveMut = useMutation({
    mutationFn: () => saveAnnouncement({
      id: form.id || undefined, title: form.title, body: form.body, audience: form.audience,
      startsAt: form.startsAt, endsAt: form.endsAt, isActive: form.isActive,
    }),
    onSuccess: () => { setMsg('اعلان ذخیره شد.'); setForm({ id: 0, title: '', body: '', audience: 'ALL', startsAt: '', endsAt: '', isActive: true }); refresh(); },
    onError,
  });
  const delMut = useMutation({ mutationFn: deleteAnnouncement, onSuccess: () => { setMsg('اعلان حذف شد.'); refresh(); }, onError });
  const edit = (a: Announcement) => setForm({
    id: a.id, title: a.title, body: a.body, audience: a.audience,
    startsAt: toLocalInput(a.startsAt), endsAt: toLocalInput(a.endsAt), isActive: a.isActive,
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) return <Msg text="دریافت اعلان‌ها ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="📢 اعلان‌های زمان‌بندی‌شده" hint="اعلان فعال در بازهٔ نمایش، روی داشبورد دانشجو/استاد دیده می‌شود." />
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{form.id ? 'ویرایش اعلان' : 'اعلان جدید'}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="عنوان"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <Field label="مخاطب">
            <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className={selectCls}>
              <option value="ALL">همه</option><option value="STUDENT">دانشجویان</option><option value="PROFESSOR">اساتید</option>
            </select>
          </Field>
          <Field label="زمان شروع نمایش"><Input type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <Field label="زمان پایان نمایش"><Input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <div className="sm:col-span-2 lg:col-span-4">
            <Field label="متن اعلان"><textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className={textareaCls} rows={3} /></Field>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعال باشد
          </label>
          <div className="flex gap-2">
            <Button size="sm" disabled={saveMut.isPending} onClick={() => saveMut.mutate()}>ذخیره</Button>
            {form.id ? <Button size="sm" variant="outline" onClick={() => setForm({ id: 0, title: '', body: '', audience: 'ALL', startsAt: '', endsAt: '', isActive: true })}>انصراف</Button> : null}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">اعلان‌های دانشگاه</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data?.length ? <Empty text="هنوز اعلانی ثبت نشده است." /> : data.map((a) => (
            <div key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border p-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-bold">{a.title}
                  <StatusBadge label={AUDIENCE_FA[a.audience] ?? a.audience} />
                  <StatusBadge label={a.isActive ? 'فعال' : 'غیرفعال'} tone={a.isActive ? 'ok' : 'muted'} />
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{a.body}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{faDateTime(a.startsAt)} تا {faDateTime(a.endsAt)}</p>
              </div>
              <div className="flex gap-1">
                <Button size="sm" variant="outline" onClick={() => edit(a)}>ویرایش</Button>
                <Button size="sm" variant="outline" onClick={() => { if (window.confirm('اعلان حذف شود؟')) delMut.mutate(a.id); }}>حذف</Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Message center ───────────────────────────────────────────────────────────

export function AdminMessagesPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({ title: '', body: '', audience: 'ALL', targetUserId: '' });
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-messages', page], queryFn: () => getAdminMessages(page) });
  const sendMut = useMutation({
    mutationFn: () => sendAdminMessage({
      title: form.title, body: form.body, audience: form.audience,
      targetUserId: form.audience === 'USER' ? Number(form.targetUserId) : undefined,
    }),
    onSuccess: (r) => {
      setMsg(`پیام برای ${faNumber(r.recipientCount)} مخاطب ارسال شد.`);
      setForm({ title: '', body: '', audience: 'ALL', targetUserId: '' });
      void qc.invalidateQueries({ queryKey: ['admin-messages'] });
    },
    onError,
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <Msg text="دریافت پیام‌ها ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="✉️ مرکز پیام یکپارچه" hint="پیام در صندوق پیام دانشجو/استاد و اعلان‌های درون‌برنامه‌ای می‌نشیند." />
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">ارسال پیام / اطلاعیه</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="عنوان"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <Field label="مخاطب">
            <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className={selectCls}>
              <option value="ALL">همه</option><option value="STUDENT">دانشجویان</option>
              <option value="PROFESSOR">اساتید</option><option value="USER">کاربر مشخص</option>
            </select>
          </Field>
          {form.audience === 'USER' ? (
            <Field label="شناسهٔ کاربر"><Input value={form.targetUserId} onChange={(e) => setForm({ ...form, targetUserId: e.target.value })} className="mt-1 h-8 font-mono" dir="ltr" placeholder="userId" /></Field>
          ) : null}
          <div className="sm:col-span-2 lg:col-span-4">
            <Field label="متن پیام"><textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className={textareaCls} rows={3} /></Field>
          </div>
          <Button size="sm" disabled={sendMut.isPending} onClick={() => sendMut.mutate()}>ارسال</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">پیام‌های ارسال‌شده</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data.items.length ? <Empty text="هنوز پیامی ارسال نشده است." /> : data.items.map((m) => (
            <div key={m.id} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold">{m.title}
                <StatusBadge label={AUDIENCE_FA[m.audience] ?? m.audience} />
                <StatusBadge label={m.delivery.label} tone={m.delivery.status === 'ALL_READ' ? 'ok' : 'warn'} />
                <span className="text-[11px] font-normal text-muted-foreground">
                  خوانده‌شده {faNumber(m.delivery.read)} از {faNumber(m.delivery.total)} — {faDateTime(m.createdAt)}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{m.body}</p>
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

// ── Polls ────────────────────────────────────────────────────────────────────

const POLL_STATUS_FA: Record<string, string> = { DRAFT: 'پیش‌نویس', OPEN: 'باز', CLOSED: 'بسته' };
const POLL_PHASE_FA: Record<string, string> = {
  DRAFT: 'پیش‌نویس', SCHEDULED: 'زمان‌بندی‌شده', OPEN: 'در حال رأی‌گیری', ENDED: 'مهلت پایان‌یافته', CLOSED: 'بسته',
};

export function AdminPollsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const empty = {
    id: 0, kind: 'POLL', title: '', description: '', audience: 'STUDENT', status: 'DRAFT',
    maxChoices: '1', showResults: 'AFTER_CLOSE', startsAt: '', endsAt: '', options: ['', ''],
  };
  const [form, setForm] = useState(empty);
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-polls'], queryFn: getAdminPolls });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-polls'] });
  const saveMut = useMutation({
    mutationFn: () => savePoll({
      id: form.id || undefined, kind: form.kind, title: form.title, description: form.description,
      audience: form.audience, status: form.status, maxChoices: Number(form.maxChoices) || 1,
      showResults: form.showResults, startsAt: form.startsAt, endsAt: form.endsAt,
      options: form.options.map((o) => o.trim()).filter(Boolean),
    }),
    onSuccess: () => { setMsg('رأی‌گیری ذخیره شد.'); setForm(empty); refresh(); },
    onError,
  });
  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: number; status: 'OPEN' | 'CLOSED' }) => setPollStatus(id, status),
    onSuccess: () => { setMsg('وضعیت رأی‌گیری به‌روزرسانی شد.'); refresh(); }, onError,
  });
  const delMut = useMutation({ mutationFn: deletePoll, onSuccess: () => { setMsg('رأی‌گیری حذف شد.'); refresh(); }, onError });
  const edit = (p: Poll) => setForm({
    id: p.id, kind: p.kind, title: p.title, description: p.description, audience: p.audience,
    status: p.status, maxChoices: String(p.maxChoices), showResults: p.showResults,
    startsAt: toLocalInput(p.startsAt), endsAt: toLocalInput(p.endsAt),
    options: p.options.map((o) => o.title),
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) return <Msg text="دریافت رأی‌گیری‌ها ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="🗳️ نظرسنجی و انتخابات" hint="رأی‌ها ناشناس‌اند؛ فقط شمارش تجمیعی گزینه‌ها نمایش داده می‌شود." />
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{form.id ? 'ویرایش رأی‌گیری' : 'رأی‌گیری جدید'}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="عنوان"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <Field label="نوع">
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={selectCls}>
              <option value="POLL">نظرسنجی</option><option value="ELECTION">انتخابات</option>
            </select>
          </Field>
          <Field label="مخاطب">
            <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className={selectCls}>
              <option value="STUDENT">دانشجویان</option><option value="PROFESSOR">اساتید</option><option value="ALL">همه</option>
            </select>
          </Field>
          <Field label="نحوهٔ نمایش نتایج">
            <select value={form.showResults} onChange={(e) => setForm({ ...form, showResults: e.target.value })} className={selectCls}>
              <option value="LIVE">زنده</option><option value="AFTER_CLOSE">پس از بستن</option><option value="NEVER">هرگز</option>
            </select>
          </Field>
          <Field label="حداکثر انتخاب"><Input type="number" min={1} max={10} value={form.maxChoices} onChange={(e) => setForm({ ...form, maxChoices: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <Field label="زمان شروع"><Input type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <Field label="زمان پایان"><Input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          {!form.id ? (
            <Field label="وضعیت اولیه">
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={selectCls}>
                <option value="DRAFT">پیش‌نویس</option><option value="OPEN">منتشرشده (باز)</option>
              </select>
            </Field>
          ) : null}
          <div className="sm:col-span-2 lg:col-span-4">
            <Field label="توضیح (اختیاری)"><textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={textareaCls} rows={2} /></Field>
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <Field label="گزینه‌ها (دست‌کم ۲ مورد)">
              <div className="mt-1 space-y-1">
                {form.options.map((o, i) => (
                  <div key={i} className="flex gap-1">
                    <Input value={o} onChange={(e) => {
                      const options = [...form.options]; options[i] = e.target.value; setForm({ ...form, options });
                    }} className="h-8" placeholder={`گزینهٔ ${faDigits(i + 1)}`} />
                    {form.options.length > 2 ? (
                      <Button size="sm" variant="outline" onClick={() => setForm({ ...form, options: form.options.filter((_, j) => j !== i) })}>حذف</Button>
                    ) : null}
                  </div>
                ))}
                {form.options.length < 20 ? (
                  <Button size="sm" variant="outline" onClick={() => setForm({ ...form, options: [...form.options, ''] })}>افزودن گزینه</Button>
                ) : null}
              </div>
            </Field>
          </div>
          <div className="flex gap-2">
            <Button size="sm" disabled={saveMut.isPending} onClick={() => saveMut.mutate()}>ذخیره</Button>
            {form.id ? <Button size="sm" variant="outline" onClick={() => setForm(empty)}>انصراف</Button> : null}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">رأی‌گیری‌های دانشگاه</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data?.length ? <Empty text="هنوز رأی‌گیری‌ای ثبت نشده است." /> : data.map((p) => (
            <div key={p.id} className="rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold">{p.title}
                <StatusBadge label={p.kind === 'ELECTION' ? 'انتخابات' : 'نظرسنجی'} />
                <StatusBadge label={POLL_STATUS_FA[p.status] ?? p.status} tone={p.status === 'OPEN' ? 'ok' : 'muted'} />
                <StatusBadge label={POLL_PHASE_FA[p.phase] ?? p.phase} tone="warn" />
                <span className="text-[11px] font-normal text-muted-foreground">
                  {AUDIENCE_FA[p.audience]} — {faDateTime(p.startsAt)} تا {faDateTime(p.endsAt)} — مجموع آرا: {faNumber(p.totalVotes)}
                </span>
              </div>
              {p.description ? <p className="mt-1 text-xs text-muted-foreground">{p.description}</p> : null}
              <ul className="mt-2 space-y-1 text-xs">
                {p.options.map((o) => (
                  <li key={o.id} className="flex justify-between rounded-lg bg-slate-50 px-2 py-1 dark:bg-slate-800/60">
                    <span>{o.title}</span><span>{faNumber(o.votes)} رأی ({faDigits(o.percent)}٪)</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap gap-1">
                <Button size="sm" variant="outline" onClick={() => edit(p)}>ویرایش</Button>
                {p.status !== 'OPEN' ? <Button size="sm" variant="outline" onClick={() => statusMut.mutate({ id: p.id, status: 'OPEN' })}>انتشار / بازگشایی</Button> : null}
                {p.status === 'OPEN' ? <Button size="sm" variant="outline" onClick={() => statusMut.mutate({ id: p.id, status: 'CLOSED' })}>بستن</Button> : null}
                {p.deletable ? <Button size="sm" variant="outline" onClick={() => { if (window.confirm('رأی‌گیری حذف شود؟')) delMut.mutate(p.id); }}>حذف</Button> : null}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Org posts ────────────────────────────────────────────────────────────────

export function AdminOrgPostsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [form, setForm] = useState({ id: 0, code: '', title: '', description: '', isActive: true });
  const [assign, setAssign] = useState({ postId: '', userId: 0, userName: '', startsAt: '', endsAt: '', isActive: true });
  const [userQuery, setUserQuery] = useState('');
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-org-posts'], queryFn: getOrgPosts });
  const { data: users } = useQuery({
    queryKey: ['org-users', userQuery], queryFn: () => searchOrgUsers(userQuery),
    enabled: userQuery.trim().length >= 2,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-org-posts'] });
  const saveMut = useMutation({
    mutationFn: () => saveOrgPost({ id: form.id || undefined, code: form.code, title: form.title, description: form.description, isActive: form.isActive }),
    onSuccess: () => { setMsg('پست ذخیره شد.'); setForm({ id: 0, code: '', title: '', description: '', isActive: true }); refresh(); }, onError,
  });
  const delMut = useMutation({ mutationFn: deleteOrgPost, onSuccess: () => { setMsg('پست حذف شد.'); refresh(); }, onError });
  const assignMut = useMutation({
    mutationFn: () => createOrgAssignment({
      userId: assign.userId, postId: Number(assign.postId), startsAt: assign.startsAt,
      endsAt: assign.endsAt || undefined, isActive: assign.isActive,
    }),
    onSuccess: (r) => { setMsg(r.message); refresh(); }, onError,
  });
  const deactMut = useMutation({
    mutationFn: deactivateOrgAssignment,
    onSuccess: (r) => { setMsg(r.message); refresh(); }, onError,
  });
  const edit = (p: OrgPost) => setForm({ id: p.id, code: p.code, title: p.title, description: p.description, isActive: p.isActive });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <Msg text="دریافت پست‌های سازمانی ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="🏛️ پست‌های سازمانی" hint="مرحلهٔ گردش‌کار می‌تواند پست خاصی بخواهد؛ فقط دارندهٔ فعال پست می‌تواند آن مرحله را پیش ببرد." />
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{form.id ? 'ویرایش پست' : 'پست جدید'}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="کد پست"><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="mt-1 h-8 font-mono" dir="ltr" placeholder="EDU_HEAD" /></Field>
          <Field label="عنوان پست"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <div className="sm:col-span-2">
            <Field label="توضیح (اختیاری)"><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 h-8" /></Field>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعال باشد
          </label>
          <div className="flex gap-2">
            <Button size="sm" disabled={saveMut.isPending} onClick={() => saveMut.mutate()}>ذخیره</Button>
            {form.id ? <Button size="sm" variant="outline" onClick={() => setForm({ id: 0, code: '', title: '', description: '', isActive: true })}>انصراف</Button> : null}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">فهرست پست‌ها</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data.posts.length ? <Empty text="هنوز پستی ثبت نشده است." /> : data.posts.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
              <span className="font-bold">{p.title} <span className="font-mono text-[11px] text-muted-foreground" dir="ltr">{p.code}</span>
                {' '}<StatusBadge label={p.isActive ? 'فعال' : 'غیرفعال'} tone={p.isActive ? 'ok' : 'muted'} />
                {p.description ? <span className="block text-xs font-normal text-muted-foreground">{p.description}</span> : null}
              </span>
              <span className="flex gap-1">
                <Button size="sm" variant="outline" onClick={() => edit(p)}>ویرایش</Button>
                <Button size="sm" variant="outline" onClick={() => { if (window.confirm('پست حذف شود؟')) delMut.mutate(p.id); }}>حذف</Button>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">تخصیص پست به کاربر</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="پست">
            <select value={assign.postId} onChange={(e) => setAssign({ ...assign, postId: e.target.value })} className={selectCls}>
              <option value="">انتخاب کنید...</option>
              {data.posts.map((p) => <option key={p.id} value={p.id}>{p.title} ({p.code})</option>)}
            </select>
          </Field>
          <Field label="کاربر">
            <Input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} className="mt-1 h-8" placeholder="جست‌وجوی نام کاربر…" />
            {users?.length ? (
              <div className="mt-1 space-y-1">
                {users.map((u) => (
                  <button key={u.id} type="button"
                    className={`block w-full rounded-lg border px-2 py-1 text-right text-xs ${assign.userId === u.id ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950' : 'border-border'}`}
                    onClick={() => { setAssign({ ...assign, userId: u.id, userName: u.name }); }}>
                    {u.name} <span className="text-muted-foreground">#{faDigits(u.id)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {assign.userId ? <p className="mt-1 text-[11px] text-muted-foreground">انتخاب‌شده: {assign.userName}</p> : null}
          </Field>
          <Field label="زمان شروع"><Input type="datetime-local" value={assign.startsAt} onChange={(e) => setAssign({ ...assign, startsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <Field label="زمان پایان (اختیاری)"><Input type="datetime-local" value={assign.endsAt} onChange={(e) => setAssign({ ...assign, endsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={assign.isActive} onChange={(e) => setAssign({ ...assign, isActive: e.target.checked })} /> تخصیص فعال باشد
          </label>
          <Button size="sm" disabled={assignMut.isPending || !assign.userId || !assign.postId} onClick={() => assignMut.mutate()}>ثبت تخصیص</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">تخصیص‌های اخیر</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data.assignments.length ? <Empty text="هنوز تخصیصی ثبت نشده است." /> : data.assignments.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-xs">
              <span><b>{a.userName}</b> — {a.postTitle} ({a.postCode}) — از {faDateTime(a.startsAt)}{a.endsAt ? ` تا ${faDateTime(a.endsAt)}` : ' (باز)'}
                {' '}<StatusBadge label={a.isActive ? 'فعال' : 'غیرفعال'} tone={a.isActive ? 'ok' : 'muted'} /></span>
              {a.isActive ? <Button size="sm" variant="outline" onClick={() => deactMut.mutate(a.id)}>غیرفعال کردن</Button> : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Term windows ─────────────────────────────────────────────────────────────

const TERM_KIND_FA: Record<string, string> = {
  ENROLL: 'انتخاب واحد', LATE_ENROLL: 'انتخاب واحد با تأخیر', DROP_ADD: 'حذف و اضافه',
  EMERGENCY_DROP: 'حذف اضطراری', EXAMS: 'امتحانات', THESIS_REVIEW: 'بازبینی پایان‌نامه',
};
const TERM_AUDIENCE_FA: Record<string, string> = { STUDENT: 'دانشجویان', STAFF: 'کارکنان/اساتید', ALL: 'همه' };

export function AdminTermWindowsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [termId, setTermId] = useState(0);
  const [kindFilter, setKindFilter] = useState('ALL');
  const empty = { id: 0, kind: 'ENROLL', title: '', audience: 'STUDENT', startsAt: '', endsAt: '', allowAdminOverride: true, isActive: true };
  const [form, setForm] = useState(empty);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-term-windows', termId, kindFilter],
    queryFn: () => getTermWindows(termId || undefined, kindFilter),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-term-windows'] });
  const selectedTerm = termId || data?.selectedTermId || 0;
  const saveMut = useMutation({
    mutationFn: () => saveTermWindow({ ...form, id: form.id || undefined, termId: selectedTerm }),
    onSuccess: () => { setMsg('پنجره ذخیره شد.'); setForm(empty); refresh(); }, onError,
  });
  const toggleMut = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) => toggleTermWindow(id, isActive),
    onSuccess: () => { setMsg('وضعیت پنجره به‌روزرسانی شد.'); refresh(); }, onError,
  });
  const edit = (w: TermWindow) => setForm({
    id: w.id, kind: w.kind, title: w.title, audience: w.audience,
    startsAt: toLocalInput(w.startsAt), endsAt: toLocalInput(w.endsAt),
    allowAdminOverride: w.allowAdminOverride, isActive: w.isActive,
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <Msg text="دریافت پنجره‌های تقویم آموزشی ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="🕗 پنجره‌های تقویم آموزشی" hint="خارج از پنجرهٔ فعال انتخاب واحد، افزودن درس به سبد برای دانشجو بسته است (با امکان عبور ادمین)." />
      <Msg text={msg} />
      <Card>
        <CardContent className="grid gap-2 pt-4 sm:grid-cols-2">
          <Field label="ترم">
            <select value={selectedTerm} onChange={(e) => setTermId(Number(e.target.value))} className={selectCls}>
              <option value={0}>انتخاب ترم…</option>
              {data.terms.map((t) => <option key={t.id} value={t.id}>{t.title} ({faDigits(t.termCode)}){t.isCurrent ? ' — جاری' : ''}</option>)}
            </select>
          </Field>
          <Field label="نوع پنجره">
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} className={selectCls}>
              <option value="ALL">همه انواع</option>
              {Object.entries(TERM_KIND_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{form.id ? 'ویرایش پنجره' : 'پنجرهٔ جدید'}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="نوع پنجره">
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={selectCls}>
              {Object.entries(TERM_KIND_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="مخاطب">
            <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className={selectCls}>
              {Object.entries(TERM_AUDIENCE_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="عنوان"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <Field label="شروع"><Input type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <Field label="پایان"><Input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={form.allowAdminOverride} onChange={(e) => setForm({ ...form, allowAdminOverride: e.target.checked })} /> اجازهٔ عبور ادمین (override)
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعال
          </label>
          <div className="flex gap-2">
            <Button size="sm" disabled={saveMut.isPending || !selectedTerm} onClick={() => saveMut.mutate()}>ذخیره</Button>
            {form.id ? <Button size="sm" variant="outline" onClick={() => setForm(empty)}>انصراف</Button> : null}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">پنجره‌های زمانی ترم</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data.windows.length ? <Empty text="برای این ترم پنجره‌ای ثبت نشده است." /> : data.windows.map((w) => (
            <div key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-xs">
              <span><b>{w.title}</b> — {TERM_KIND_FA[w.kind] ?? w.kind} — {TERM_AUDIENCE_FA[w.audience] ?? w.audience}
                <span className="block text-muted-foreground">{faDateTime(w.startsAt)} تا {faDateTime(w.endsAt)} — Override ادمین: {w.allowAdminOverride ? 'بله' : 'خیر'}</span></span>
              <span className="flex items-center gap-1">
                <StatusBadge label={w.isActive ? 'فعال' : 'غیرفعال'} tone={w.isActive ? 'ok' : 'muted'} />
                <Button size="sm" variant="outline" onClick={() => edit(w)}>ویرایش</Button>
                <Button size="sm" variant="outline" onClick={() => toggleMut.mutate({ id: w.id, isActive: !w.isActive })}>
                  {w.isActive ? 'غیرفعال کردن' : 'فعال کردن'}
                </Button>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Supervisor reviews ───────────────────────────────────────────────────────

const SUPERVISOR_FA: Record<string, string> = {
  SUBMITTED: 'ثبت‌شده', IN_REVIEW: 'در حال بازبینی', APPROVED: 'تأییدشده', CHANGED: 'تغییرکرده', REJECTED: 'ردشده',
};

export function AdminSupervisorReviewsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [filters, setFilters] = useState({ status: '', professor: '', student: '' });
  const [applied, setApplied] = useState(filters);
  const [form, setForm] = useState({ enrollmentId: '', status: 'SUBMITTED', comment: '' });
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-supervisor-reviews', applied],
    queryFn: () => getSupervisorReviews(applied),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-supervisor-reviews'] });
  const submitMut = useMutation({
    mutationFn: () => submitSupervisorReview({ enrollmentId: Number(form.enrollmentId), status: form.status, comment: form.comment }),
    onSuccess: (r) => { setMsg(r.message); refresh(); }, onError,
  });
  const statusMut = useMutation({
    mutationFn: (v: { enrollmentId: number; status: string; comment: string }) => updateSupervisorReviewStatus(v),
    onSuccess: (r) => { setMsg(r.message); refresh(); }, onError,
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) return <Msg text="دریافت بازبینی‌ها ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="🧾 بازبینی انتخاب واحد" hint="بازبینی ناظر بر ثبت‌نام‌های درسی؛ برای رد/تغییر، توضیح الزامی است." />
      <Msg text={msg} />
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">فیلترها</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="وضعیت">
            <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={selectCls}>
              <option value="">همه</option>
              {Object.entries(SUPERVISOR_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="استاد"><Input value={filters.professor} onChange={(e) => setFilters({ ...filters, professor: e.target.value })} className="mt-1 h-8" /></Field>
          <Field label="دانشجو (نام/کد)"><Input value={filters.student} onChange={(e) => setFilters({ ...filters, student: e.target.value })} className="mt-1 h-8" /></Field>
          <div className="flex items-end gap-1">
            <Button size="sm" onClick={() => setApplied(filters)}>اعمال فیلتر</Button>
            <Button size="sm" variant="outline" onClick={() => { const f = { status: '', professor: '', student: '' }; setFilters(f); setApplied(f); }}>پاک کردن</Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">ثبت بازبینی</CardTitle></CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="شناسهٔ ثبت‌نام"><Input value={form.enrollmentId} onChange={(e) => setForm({ ...form, enrollmentId: e.target.value })} className="mt-1 h-8 font-mono" dir="ltr" placeholder="enrollmentId" /></Field>
          <Field label="وضعیت">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={selectCls}>
              {Object.entries(SUPERVISOR_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="توضیح"><Input value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} className="mt-1 h-8" /></Field>
          </div>
          <Button size="sm" disabled={submitMut.isPending} onClick={() => submitMut.mutate()}>ثبت بازبینی</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">فهرست بازبینی‌ها</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!data?.length ? <Empty text="بازبینی‌ای یافت نشد." /> : data.map((r) => (
            <div key={r.id} className="rounded-xl border border-border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-sm">{r.studentName}</b>
                <span className="text-muted-foreground">{faDigits(r.studentCode)}</span>
                <StatusBadge label={SUPERVISOR_FA[r.status] ?? r.status}
                  tone={r.status === 'APPROVED' ? 'ok' : r.status === 'REJECTED' ? 'bad' : 'warn'} />
              </div>
              <p className="mt-1 text-muted-foreground">
                درس / گروه: {r.courseTitle} ({faDigits(r.courseCode)}){r.groupNumber ? ` — گروه ${faDigits(r.groupNumber)}` : ''}
                {' '}— استاد ارائه‌دهنده: {r.professorName || '—'} — بازبین: {r.reviewerName || '—'} — {faDateTime(r.updatedAt)}
              </p>
              {r.comment ? <p className="mt-1">توضیح: {r.comment}</p> : null}
              <div className="mt-2 flex flex-wrap items-center gap-1">
                <span className="text-muted-foreground">تغییر وضعیت:</span>
                {Object.entries(SUPERVISOR_FA).filter(([k]) => k !== r.status).map(([k, v]) => (
                  <Button key={k} size="sm" variant="outline" onClick={() => {
                    const comment = (k === 'REJECTED' || k === 'CHANGED')
                      ? window.prompt('توضیح (الزامی):') ?? '' : r.comment ?? '';
                    statusMut.mutate({ enrollmentId: r.enrollmentId, status: k, comment });
                  }}>{v}</Button>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Welfare ──────────────────────────────────────────────────────────────────

export const WELFARE_KIND_FA: Record<string, string> = {
  LOAN: 'وام', GRANT: 'کمک‌هزینه', DORMITORY: 'خوابگاه', FOOD_BASKET: 'سبد غذا', OTHER: 'سایر',
};
export const WELFARE_STATUS_FA: Record<string, string> = {
  SUBMITTED: 'ثبت شده', UNDER_REVIEW: 'در حال بررسی', ACCEPTED: 'پذیرفته شده', REJECTED: 'رد شده', DONE: 'بسته شده',
};
const WELFARE_NEXT: Record<string, string[]> = {
  SUBMITTED: ['UNDER_REVIEW', 'ACCEPTED', 'REJECTED'],
  UNDER_REVIEW: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: ['DONE'], REJECTED: ['DONE'], DONE: [],
};

export function AdminWelfareRequestsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [filters, setFilters] = useState({ status: '', kind: '' });
  const [applied, setApplied] = useState(filters);
  const [comments, setComments] = useState<Record<number, string>>({});
  const [nextStatus, setNextStatus] = useState<Record<number, string>>({});
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-welfare', applied],
    queryFn: () => getAdminWelfare(applied.status, applied.kind),
  });
  const decideMut = useMutation({
    mutationFn: ({ id }: { id: number }) => decideWelfare(id, nextStatus[id] ?? '', comments[id] ?? ''),
    onSuccess: () => { setMsg('تصمیم ثبت شد.'); void qc.invalidateQueries({ queryKey: ['admin-welfare'] }); }, onError,
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError) return <Msg text="دریافت درخواست‌های رفاهی ناموفق بود." />;
  return (
    <div className="space-y-3">
      <PageHead title="🤝 درخواست‌های رفاهی دانشجویان" />
      <Msg text={msg} />
      <Card>
        <CardContent className="grid gap-2 pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="وضعیت">
            <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={selectCls}>
              <option value="">همه وضعیت‌ها</option>
              {Object.entries(WELFARE_STATUS_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="نوع">
            <select value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value })} className={selectCls}>
              <option value="">همه نوع‌ها</option>
              {Object.entries(WELFARE_KIND_FA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <div className="flex items-end gap-1">
            <Button size="sm" onClick={() => setApplied(filters)}>اعمال فیلتر</Button>
            <Button size="sm" variant="outline" onClick={() => { const f = { status: '', kind: '' }; setFilters(f); setApplied(f); }}>حذف فیلتر</Button>
          </div>
        </CardContent>
      </Card>
      <div className="space-y-2">
        {!data?.length ? <Card><CardContent><Empty text="درخواستی یافت نشد." /></CardContent></Card> : data.map((r) => (
          <Card key={r.id}>
            <CardContent className="space-y-2 pt-4 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-sm">{r.title}</b>
                <StatusBadge label={WELFARE_KIND_FA[r.kind] ?? r.kind} />
                <StatusBadge label={WELFARE_STATUS_FA[r.status] ?? r.status}
                  tone={r.status === 'ACCEPTED' || r.status === 'DONE' ? 'ok' : r.status === 'REJECTED' ? 'bad' : 'warn'} />
              </div>
              <p className="text-muted-foreground">
                دانشجو: {r.studentName} ({faDigits(r.studentCode)}) — نوع: {WELFARE_KIND_FA[r.kind] ?? r.kind} — ثبت: {faDateTime(r.createdAt)}
              </p>
              {r.details ? <p>جزئیات درخواست: {r.details}</p> : null}
              {r.decisionComment ? <p>توضیح تصمیم: {r.decisionComment}</p> : null}
              {WELFARE_NEXT[r.status]?.length ? (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Field label="تغییر وضعیت">
                    <select value={nextStatus[r.id] ?? ''} onChange={(e) => setNextStatus({ ...nextStatus, [r.id]: e.target.value })} className={selectCls}>
                      <option value="">انتخاب کنید…</option>
                      {WELFARE_NEXT[r.status].map((s) => <option key={s} value={s}>{WELFARE_STATUS_FA[s]}</option>)}
                    </select>
                  </Field>
                  <Field label="توضیح تصمیم (برای پذیرش/رد الزامی)">
                    <Input value={comments[r.id] ?? ''} onChange={(e) => setComments({ ...comments, [r.id]: e.target.value })} className="mt-1 h-8" />
                  </Field>
                  <div className="flex items-end">
                    <Button size="sm" disabled={decideMut.isPending || !nextStatus[r.id]} onClick={() => decideMut.mutate({ id: r.id })}>ثبت تصمیم</Button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ── Applicants admin ─────────────────────────────────────────────────────────

export function AdminApplicantsPage() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [openId, setOpenId] = useState(0);
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-applicants'], queryFn: getAdminApplicants });
  const reviewMut = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: 'APPROVED' | 'REJECTED' }) =>
      reviewApplicant(id, decision, notes[id] ?? ''),
    onSuccess: (r) => { setMsg(r.message); void qc.invalidateQueries({ queryKey: ['admin-applicants'] }); }, onError,
  });
  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !data) return <Msg text="دریافت پرونده‌های داوطلبان ناموفق بود." />;
  const row = (a: AdminApplicant) => (
    <div key={a.id} className="rounded-xl border border-border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm">{a.maskedName}</b>
        <span className="text-muted-foreground">کد ملی: {faDigits(a.maskedNationalCode)} — موبایل: {faDigits(a.maskedMobile)}</span>
        <StatusBadge label={a.stage.label} tone={a.status === 'SUBMITTED' ? 'ok' : 'muted'} />
        <StatusBadge label={a.reviewStage.label}
          tone={a.reviewStatus === 'APPROVED' ? 'ok' : a.reviewStatus === 'REJECTED' ? 'bad' : 'warn'} />
        {a.trackingCode ? <span className="font-mono text-[11px]" dir="ltr">{a.trackingCode}</span> : null}
      </div>
      <p className="mt-1 text-muted-foreground">
        {a.submittedAt ? `ثبت نهایی: ${faDateTime(a.submittedAt)}` : 'هنوز ثبت نهایی نشده'}
        {a.reviewedAt ? ` — بازبینی: ${faDateTime(a.reviewedAt)}` : ''}
        {a.reviewNote ? ` — یادداشت: ${a.reviewNote}` : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-1">
        <Button size="sm" variant="outline" onClick={() => setOpenId(openId === a.id ? 0 : a.id)}>
          {openId === a.id ? 'بستن جزئیات' : 'جزئیات (ماسک‌شده)'}
        </Button>
      </div>
      {openId === a.id ? (
        <dl className="mt-2 grid gap-1 sm:grid-cols-2">
          {a.fields.map((f) => (
            <div key={f.key} className="flex justify-between rounded-lg bg-slate-50 px-2 py-1 dark:bg-slate-800/60">
              <dt className="text-muted-foreground">{f.label}</dt><dd className="font-bold">{faDigits(f.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {a.status === 'SUBMITTED' && a.reviewStatus === 'PENDING_REVIEW' ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="یادداشت بازبینی (اختیاری)">
              <Input value={notes[a.id] ?? ''} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} className="mt-1 h-8" />
            </Field>
          </div>
          <div className="flex items-end gap-1">
            <Button size="sm" disabled={reviewMut.isPending} onClick={() => reviewMut.mutate({ id: a.id, decision: 'APPROVED' })}>تأیید پرونده</Button>
            <Button size="sm" variant="outline" disabled={reviewMut.isPending} onClick={() => reviewMut.mutate({ id: a.id, decision: 'REJECTED' })}>رد پرونده</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
  return (
    <div className="space-y-3">
      <PageHead title="🎓 پرونده‌های داوطلبان پذیرش"
        hint={`در انتظار بازبینی: ${faNumber(data.pendingCount)} — اطلاعات هویتی به‌صورت ماسک‌شده نمایش داده می‌شود.`} />
      <Msg text={msg} />
      <Card>
        <CardContent className="space-y-2 pt-4">
          {!data.items.length ? <Empty text="پروندهٔ داوطلبی ثبت نشده است." /> : data.items.map(row)}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Document requests section (mounted in admin archive page) ───────────────

const DOC_REQ_FA: Record<string, string> = {
  PENDING: 'در انتظار بارگذاری', UPLOADED: 'بارگذاری‌شده، در انتظار بررسی',
  APPROVED: 'تأییدشده', REJECTED: 'ردشده', CANCELLED: 'لغوشده',
};

export function DocRequestsAdminSection() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [form, setForm] = useState({ studentCode: '', title: '', note: '', categoryId: '', typeId: '', dueDate: '' });
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-doc-requests'], queryFn: getAdminDocRequests });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-doc-requests'] });
    void qc.invalidateQueries({ queryKey: ['admin-archive'] });
  };
  const createMut = useMutation({
    mutationFn: () => createDocRequest({
      studentCode: form.studentCode, title: form.title, note: form.note,
      categoryId: form.categoryId ? Number(form.categoryId) : undefined,
      typeId: form.typeId ? Number(form.typeId) : undefined,
      dueDate: form.dueDate || undefined,
    }),
    onSuccess: () => { setMsg('درخواست مدرک ثبت و به دانشجو اطلاع داده شد.'); setForm({ studentCode: '', title: '', note: '', categoryId: '', typeId: '', dueDate: '' }); refresh(); },
    onError,
  });
  const cancelMut = useMutation({ mutationFn: cancelDocRequest, onSuccess: () => { setMsg('درخواست لغو شد.'); refresh(); }, onError });
  const verifyMut = useMutation({
    mutationFn: ({ documentId, decision }: { documentId: number; decision: 'APPROVED' | 'REJECTED' }) => {
      const reason = decision === 'REJECTED' ? window.prompt('دلیل رد مدرک:') ?? '' : '';
      return verifyDocRequest(documentId, decision, reason);
    },
    onSuccess: () => { setMsg('نتیجهٔ بررسی ثبت شد.'); refresh(); }, onError,
  });
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">📄 درخواست مدرک از دانشجو</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <Msg text={msg} />
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="کد دانشجویی"><Input value={form.studentCode} onChange={(e) => setForm({ ...form, studentCode: e.target.value })} className="mt-1 h-8 font-mono" dir="ltr" /></Field>
          <Field label="عنوان مدرک"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" /></Field>
          <Field label="دسته (اختیاری)">
            <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className={selectCls}>
              <option value="">—</option>
              {data.categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.title}</option>)}
            </select>
          </Field>
          <Field label="نوع مدرک (اختیاری)">
            <select value={form.typeId} onChange={(e) => setForm({ ...form, typeId: e.target.value })} className={selectCls}>
              <option value="">—</option>
              {data.types.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </Field>
          <Field label="مهلت (اختیاری)"><Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
          <div className="sm:col-span-2">
            <Field label="توضیح (اختیاری)"><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className="mt-1 h-8" /></Field>
          </div>
          <div className="flex items-end">
            <Button size="sm" disabled={createMut.isPending} onClick={() => createMut.mutate()}>ثبت درخواست</Button>
          </div>
        </div>
        <div className="space-y-2">
          {!data.items.length ? <Empty text="درخواست مدرکی ثبت نشده است." /> : data.items.map((r) => (
            <div key={r.id} className="rounded-xl border border-border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-sm">{r.title}</b>
                <span className="text-muted-foreground">{r.studentName}{r.studentCode ? ` (${faDigits(r.studentCode)})` : ''}</span>
                <StatusBadge label={DOC_REQ_FA[r.status] ?? r.status}
                  tone={r.status === 'APPROVED' ? 'ok' : r.status === 'REJECTED' || r.status === 'CANCELLED' ? 'bad' : 'warn'} />
                {r.qualityStatus ? <StatusBadge label={`کیفیت: ${r.qualityStatus}${r.qualityScore != null ? ` (${faDigits(r.qualityScore)})` : ''}`} /> : null}
              </div>
              <p className="mt-1 text-muted-foreground">
                ثبت: {faDateTime(r.createdAt)}{r.dueDate ? ` — مهلت: ${faDateTime(r.dueDate)}` : ''}
                {r.fileName ? ` — فایل: ${r.fileName}` : ''}
                {r.note ? ` — توضیح: ${r.note}` : ''}
                {r.expertNote ? ` — نظر کارشناس: ${r.expertNote}` : ''}
              </p>
              <div className="mt-2 flex gap-1">
                {r.status === 'PENDING' ? (
                  <Button size="sm" variant="outline" onClick={() => cancelMut.mutate(r.id)}>لغو درخواست</Button>
                ) : null}
                {r.status === 'UPLOADED' && r.documentId ? (
                  <>
                    <Button size="sm" variant="outline" onClick={() => verifyMut.mutate({ documentId: r.documentId as number, decision: 'APPROVED' })}>تأیید مدرک</Button>
                    <Button size="sm" variant="outline" onClick={() => verifyMut.mutate({ documentId: r.documentId as number, decision: 'REJECTED' })}>رد مدرک</Button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

// ── Request policies section (mounted in admin workflows page) ──────────────

export function RequestPoliciesSection() {
  const qc = useQueryClient();
  const { msg, setMsg, onError } = useMsg();
  const [processId, setProcessId] = useState(0);
  const { data, isLoading, isError } = useQuery({ queryKey: ['admin-request-policies'], queryFn: getRequestPolicies });
  const policy = data?.policies.find((p) => p.processId === processId);
  const [form, setForm] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState({ preventDuplicateOpen: false, isActive: true });
  const selectProcess = (id: number) => {
    setProcessId(id);
    const p = data?.policies.find((x) => x.processId === id);
    setForm({
      windowStartAt: toLocalInput(p?.windowStartAt), windowEndAt: toLocalInput(p?.windowEndAt),
      maxCountPerTerm: p?.maxCountPerTerm?.toString() ?? '', maxUnits: p?.maxUnits?.toString() ?? '',
      firstTermFee: p?.firstTermFee?.toString() ?? '', maxSemesters: p?.maxSemesters?.toString() ?? '',
      smsMaxLength: p?.smsMaxLength?.toString() ?? '', prereqProcessCode: p?.prereqProcessCode ?? '',
    });
    setFlags({ preventDuplicateOpen: p?.preventDuplicateOpen ?? false, isActive: p?.isActive ?? true });
  };
  const saveMut = useMutation({
    mutationFn: () => {
      const num = (k: string) => (form[k]?.trim() ? Number(form[k]) : null);
      return saveRequestPolicy({
        processId,
        windowStartAt: form.windowStartAt || null, windowEndAt: form.windowEndAt || null,
        maxCountPerTerm: num('maxCountPerTerm'), maxUnits: num('maxUnits'),
        firstTermFee: num('firstTermFee'), maxSemesters: num('maxSemesters'),
        smsMaxLength: num('smsMaxLength'),
        prereqProcessCode: form.prereqProcessCode?.trim() || null,
        preventDuplicateOpen: flags.preventDuplicateOpen, isActive: flags.isActive,
      });
    },
    onSuccess: () => { setMsg('سیاست درخواست ذخیره شد.'); void qc.invalidateQueries({ queryKey: ['admin-request-policies'] }); },
    onError,
  });
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) return null;
  const numField = (label: string, key: string, placeholder?: string) => (
    <Field label={label}>
      <Input type="number" value={form[key] ?? ''} placeholder={placeholder}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} className="mt-1 h-8" dir="ltr" />
    </Field>
  );
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">⚖️ سیاست‌های ثبت درخواست</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <Msg text={msg} />
        <Field label="فرآیند">
          <select value={processId} onChange={(e) => selectProcess(Number(e.target.value))} className={selectCls}>
            <option value={0}>انتخاب فرآیند…</option>
            {data.processes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.code}){data.policies.some((x) => x.processId === p.id) ? ' — دارای سیاست' : ''}
              </option>
            ))}
          </select>
        </Field>
        {processId ? (
          <>
            {policy ? <p className="text-[11px] text-muted-foreground">سیاست موجود برای این فرآیند ویرایش می‌شود.</p> : null}
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="شروع بازهٔ ثبت"><Input type="datetime-local" value={form.windowStartAt ?? ''} onChange={(e) => setForm({ ...form, windowStartAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
              <Field label="پایان بازهٔ ثبت"><Input type="datetime-local" value={form.windowEndAt ?? ''} onChange={(e) => setForm({ ...form, windowEndAt: e.target.value })} className="mt-1 h-8" dir="ltr" /></Field>
              {numField('حداکثر درخواست در ترم', 'maxCountPerTerm')}
              {numField('حداکثر واحد درخواستی', 'maxUnits')}
              {numField('هزینهٔ ثبت در ترم اول (ریال)', 'firstTermFee', 'پیش‌فرض فرآیند')}
              {numField('حداکثر نیمسال مجاز', 'maxSemesters')}
              {numField('حداکثر طول پیام (کاراکتر)', 'smsMaxLength')}
              <Field label="کد فرآیند پیش‌نیاز">
                <Input value={form.prereqProcessCode ?? ''} onChange={(e) => setForm({ ...form, prereqProcessCode: e.target.value })} className="mt-1 h-8 font-mono" dir="ltr" placeholder="PROCESS_CODE" />
              </Field>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={flags.preventDuplicateOpen} onChange={(e) => setFlags({ ...flags, preventDuplicateOpen: e.target.checked })} />
                جلوگیری از درخواست باز تکراری
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={flags.isActive} onChange={(e) => setFlags({ ...flags, isActive: e.target.checked })} />
                سیاست فعال باشد
              </label>
            </div>
            <Button size="sm" disabled={saveMut.isPending} onClick={() => saveMut.mutate()}>ذخیرهٔ سیاست</Button>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
