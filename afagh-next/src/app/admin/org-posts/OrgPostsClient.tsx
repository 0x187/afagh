'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  createOrgPostAssignmentAction,
  deactivateOrgPostAssignmentAction,
  deleteOrgPostAction,
  saveOrgPostAction,
  searchOrgPostUsersAction,
  type UserSearchItem,
} from './actions';
import { askConfirm } from '@/lib/ui-feedback';

export type OrgPostRow = {
  id: number;
  code: string;
  title: string;
  description: string;
  isActive: boolean;
};

export type OrgPostAssignmentRow = {
  id: number;
  userId: number;
  userName: string;
  postId: number;
  postTitle: string;
  postCode: string;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
};

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatFa(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

type PostForm = { id: number | null; code: string; title: string; description: string; isActive: boolean };
const EMPTY_POST: PostForm = { id: null, code: '', title: '', description: '', isActive: true };

type AssignForm = { postId: string; userId: number | null; userLabel: string; startsAt: string; endsAt: string; isActive: boolean };
const EMPTY_ASSIGN: AssignForm = { postId: '', userId: null, userLabel: '', startsAt: '', endsAt: '', isActive: true };

export default function OrgPostsClient({
  posts,
  assignments,
}: {
  posts: OrgPostRow[];
  assignments: OrgPostAssignmentRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [postForm, setPostForm] = useState<PostForm>(EMPTY_POST);
  const [assignForm, setAssignForm] = useState<AssignForm>(EMPTY_ASSIGN);
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState<UserSearchItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const inputCls =
    'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500';

  const now = Date.now();
  const assignmentStatus = (a: OrgPostAssignmentRow) => {
    if (!a.isActive) return { label: 'غیرفعال', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    const start = a.startsAt ? new Date(a.startsAt).getTime() : NaN;
    const end = a.endsAt ? new Date(a.endsAt).getTime() : null;
    if (Number.isFinite(start) && now < start) return { label: 'زمان‌بندی‌شده', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    if (end !== null && Number.isFinite(end) && now >= end) return { label: 'منقضی', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    return { label: 'فعال', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  };

  const submitPost = () => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await saveOrgPostAction({
        id: postForm.id ?? undefined,
        code: postForm.code,
        title: postForm.title,
        description: postForm.description,
        isActive: postForm.isActive,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(res.message ?? 'ذخیره شد.');
      setPostForm(EMPTY_POST);
      router.refresh();
    });
  };

  const editPost = (p: OrgPostRow) => {
    setError(null);
    setMessage(null);
    setPostForm({ id: p.id, code: p.code, title: p.title, description: p.description, isActive: p.isActive });
  };

  const removePost = async (id: number) => {
    const ok = await askConfirm({
      title: 'حذف پستOrganisation',
      body: 'تخصیصهای آن نیز حذف میشوند.',
      confirmText: 'حذف',
      danger: true,
    });
    if (!ok) return;
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await deleteOrgPostAction(id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(res.message ?? 'حذف شد.');
      if (postForm.id === id) setPostForm(EMPTY_POST);
      router.refresh();
    });
  };

  const runUserSearch = () => {
    setError(null);
    startTransition(async () => {
      const res = await searchOrgPostUsersAction(userQuery);
      if (!res.ok) {
        setError(res.error);
        setUserResults([]);
        return;
      }
      setUserResults(res.data ?? []);
    });
  };

  const pickUser = (u: UserSearchItem) => {
    setAssignForm((f) => ({ ...f, userId: u.id, userLabel: u.name }));
    setUserResults([]);
    setUserQuery('');
  };

  const submitAssignment = () => {
    setError(null);
    setMessage(null);
    if (!assignForm.postId) {
      setError('پست را انتخاب کنید.');
      return;
    }
    if (!assignForm.userId) {
      setError('کاربر را انتخاب کنید.');
      return;
    }
    startTransition(async () => {
      const res = await createOrgPostAssignmentAction({
        postId: Number(assignForm.postId),
        userId: assignForm.userId as number,
        startsAt: assignForm.startsAt ? new Date(assignForm.startsAt).toISOString() : '',
        endsAt: assignForm.endsAt ? new Date(assignForm.endsAt).toISOString() : null,
        isActive: assignForm.isActive,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(res.message ?? 'تخصیص ثبت شد.');
      setAssignForm((f) => ({ ...EMPTY_ASSIGN, postId: f.postId }));
      router.refresh();
    });
  };

  const deactivateAssignment = (id: number) => {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await deactivateOrgPostAssignmentAction(id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(res.message ?? 'تخصیص غیرفعال شد.');
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <h1 className="text-lg font-extrabold text-slate-900">پست‌های سازمانی</h1>
        <p className="mt-1 text-sm text-slate-600">
          تعریف پست‌های سازمانی و تخصیص آن‌ها به کاربران. با ثبت تخصیص جدید برای یک کاربر، تخصیص فعال قبلی همان کاربر غیرفعال می‌شود.
        </p>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</div>
      ) : null}
      {message ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      ) : null}

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="font-extrabold text-slate-900">{postForm.id ? 'ویرایش پست' : 'پست جدید'}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">کد پست</span>
            <input
              value={postForm.code}
              onChange={(e) => setPostForm((f) => ({ ...f, code: e.target.value }))}
              className={inputCls}
              placeholder="نمونه: EDU_HEAD"
              dir="ltr"
              maxLength={30}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">عنوان پست</span>
            <input
              value={postForm.title}
              onChange={(e) => setPostForm((f) => ({ ...f, title: e.target.value }))}
              className={inputCls}
              placeholder="نمونه: مسئول آموزش"
              maxLength={150}
            />
          </label>
          <label className="block md:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-600">توضیح (اختیاری)</span>
            <textarea
              value={postForm.description}
              onChange={(e) => setPostForm((f) => ({ ...f, description: e.target.value }))}
              className={inputCls}
              rows={2}
              maxLength={2000}
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={postForm.isActive}
              onChange={(e) => setPostForm((f) => ({ ...f, isActive: e.target.checked }))}
              className="h-4 w-4"
            />
            <span className="text-sm font-bold text-slate-700">فعال باشد</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={submitPost}
            className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50"
          >
            {pending ? 'در حال ذخیره...' : postForm.id ? 'ذخیرهٔ تغییرات' : 'ثبت پست'}
          </button>
          {postForm.id ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => setPostForm(EMPTY_POST)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              انصراف از ویرایش
            </button>
          ) : null}
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="mb-3 font-extrabold text-slate-900">فهرست پست‌ها</h2>
        {posts.length === 0 ? (
          <p className="text-sm text-slate-500">هنوز پستی ثبت نشده است.</p>
        ) : (
          <ul className="space-y-2">
            {posts.map((p) => (
              <li key={p.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold text-slate-900">
                      {p.title}{' '}
                      <span className="text-xs font-bold text-slate-500" dir="ltr">({p.code})</span>
                    </p>
                    {p.description ? <p className="mt-1 text-xs text-slate-600 whitespace-pre-wrap">{p.description}</p> : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`rounded-lg border px-2 py-1 text-xs font-extrabold ${p.isActive ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                      {p.isActive ? 'فعال' : 'غیرفعال'}
                    </span>
                    <button type="button" disabled={pending} onClick={() => editPost(p)} className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100">
                      ویرایش
                    </button>
                    <button type="button" disabled={pending} onClick={() => removePost(p.id)} className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100">
                      حذف
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="font-extrabold text-slate-900">تخصیص پست به کاربر</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">پست</span>
            <select
              value={assignForm.postId}
              onChange={(e) => setAssignForm((f) => ({ ...f, postId: e.target.value }))}
              className={inputCls}
            >
              <option value="">انتخاب کنید...</option>
              {posts.filter((p) => p.isActive).map((p) => (
                <option key={p.id} value={String(p.id)}>{p.title} ({p.code})</option>
              ))}
            </select>
          </label>

          <div className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">کاربر</span>
            <div className="flex gap-2">
              <input
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                className={inputCls}
                placeholder="نام کاربر را جستجو کنید"
              />
              <button type="button" disabled={pending} onClick={runUserSearch} className="shrink-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
                جستجو
              </button>
            </div>
            {assignForm.userId ? (
              <p className="mt-1 text-xs font-bold text-emerald-700">کاربر انتخاب‌شده: {assignForm.userLabel}</p>
            ) : null}
            {userResults.length > 0 ? (
              <ul className="mt-2 max-h-40 overflow-auto rounded-xl border border-slate-200 bg-white">
                {userResults.map((u) => (
                  <li key={u.id}>
                    <button type="button" onClick={() => pickUser(u)} className="flex w-full items-center justify-between px-3 py-2 text-right text-xs hover:bg-slate-50">
                      <span className="font-bold text-slate-800">{u.name}</span>
                      <span className="text-slate-500">شناسه: {u.id}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">زمان شروع</span>
            <input type="datetime-local" dir="ltr" value={assignForm.startsAt} onChange={(e) => setAssignForm((f) => ({ ...f, startsAt: e.target.value }))} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">زمان پایان (اختیاری)</span>
            <input type="datetime-local" dir="ltr" value={assignForm.endsAt} onChange={(e) => setAssignForm((f) => ({ ...f, endsAt: e.target.value }))} className={inputCls} />
          </label>

          <label className="flex items-center gap-2">
            <input type="checkbox" checked={assignForm.isActive} onChange={(e) => setAssignForm((f) => ({ ...f, isActive: e.target.checked }))} className="h-4 w-4" />
            <span className="text-sm font-bold text-slate-700">تخصیص فعال باشد</span>
          </label>
        </div>
        <div>
          <button type="button" disabled={pending} onClick={submitAssignment} className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50">
            {pending ? 'در حال ثبت...' : 'ثبت تخصیص'}
          </button>
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="mb-3 font-extrabold text-slate-900">تخصیص‌های اخیر</h2>
        {assignments.length === 0 ? (
          <p className="text-sm text-slate-500">هنوز تخصیصی ثبت نشده است.</p>
        ) : (
          <ul className="space-y-2">
            {assignments.map((a) => {
              const st = assignmentStatus(a);
              return (
                <li key={a.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-slate-900">{a.userName}</p>
                      <p className="mt-1 text-xs text-slate-600">
                        پست: {a.postTitle} <span className="text-slate-400" dir="ltr">({a.postCode})</span>
                      </p>
                      <p className="mt-1 text-xs font-bold text-slate-500">
                        از {formatFa(a.startsAt)} تا {a.endsAt ? formatFa(a.endsAt) : 'بدون پایان'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-lg border px-2 py-1 text-xs font-extrabold ${st.cls}`}>{st.label}</span>
                      {a.isActive ? (
                        <button type="button" disabled={pending} onClick={() => deactivateAssignment(a.id)} className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100">
                          غیرفعال‌سازی
                        </button>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
