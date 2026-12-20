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
  if (!iso) return 'â€”';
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
    if (!a.isActive) return { label: 'ØºÛŒØ±ÙØ¹Ø§Ù„', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    const start = a.startsAt ? new Date(a.startsAt).getTime() : NaN;
    const end = a.endsAt ? new Date(a.endsAt).getTime() : null;
    if (Number.isFinite(start) && now < start) return { label: 'Ø²Ù…Ø§Ù†â€ŒØ¨Ù†Ø¯ÛŒâ€ŒØ´Ø¯Ù‡', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    if (end !== null && Number.isFinite(end) && now >= end) return { label: 'Ù…Ù†Ù‚Ø¶ÛŒ', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    return { label: 'ÙØ¹Ø§Ù„', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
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
      setMessage(res.message ?? 'Ø°Ø®ÛŒØ±Ù‡ Ø´Ø¯.');
      setPostForm(EMPTY_POST);
      router.refresh();
    });
  };

  const editPost = (p: OrgPostRow) => {
    setError(null);
    setMessage(null);
    setPostForm({ id: p.id, code: p.code, title: p.title, description: p.description, isActive: p.isActive });
  };

  const removePost = (id: number) => {
    if (!window.confirm('Ø§ÛŒÙ† Ù¾Ø³Øª Ø­Ø°Ù Ø´ÙˆØ¯ØŸ ØªØ®ØµÛŒØµâ€ŒÙ‡Ø§ÛŒ Ø¢Ù† Ù†ÛŒØ² Ø­Ø°Ù Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯.')) return;
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await deleteOrgPostAction(id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(res.message ?? 'Ø­Ø°Ù Ø´Ø¯.');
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
      setError('Ù¾Ø³Øª Ø±Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯.');
      return;
    }
    if (!assignForm.userId) {
      setError('Ú©Ø§Ø±Ø¨Ø± Ø±Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯.');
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
      setMessage(res.message ?? 'ØªØ®ØµÛŒØµ Ø«Ø¨Øª Ø´Ø¯.');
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
      setMessage(res.message ?? 'ØªØ®ØµÛŒØµ ØºÛŒØ±ÙØ¹Ø§Ù„ Ø´Ø¯.');
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <h1 className="text-lg font-extrabold text-slate-900">Ù¾Ø³Øªâ€ŒÙ‡Ø§ÛŒ Ø³Ø§Ø²Ù…Ø§Ù†ÛŒ</h1>
        <p className="mt-1 text-sm text-slate-600">
          ØªØ¹Ø±ÛŒÙ Ù¾Ø³Øªâ€ŒÙ‡Ø§ÛŒ Ø³Ø§Ø²Ù…Ø§Ù†ÛŒ Ùˆ ØªØ®ØµÛŒØµ Ø¢Ù†â€ŒÙ‡Ø§ Ø¨Ù‡ Ú©Ø§Ø±Ø¨Ø±Ø§Ù†. Ø¨Ø§ Ø«Ø¨Øª ØªØ®ØµÛŒØµ Ø¬Ø¯ÛŒØ¯ Ø¨Ø±Ø§ÛŒ ÛŒÚ© Ú©Ø§Ø±Ø¨Ø±ØŒ ØªØ®ØµÛŒØµ ÙØ¹Ø§Ù„ Ù‚Ø¨Ù„ÛŒ Ù‡Ù…Ø§Ù† Ú©Ø§Ø±Ø¨Ø± ØºÛŒØ±ÙØ¹Ø§Ù„ Ù…ÛŒâ€ŒØ´ÙˆØ¯.
        </p>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</div>
      ) : null}
      {message ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      ) : null}

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="font-extrabold text-slate-900">{postForm.id ? 'ÙˆÛŒØ±Ø§ÛŒØ´ Ù¾Ø³Øª' : 'Ù¾Ø³Øª Ø¬Ø¯ÛŒØ¯'}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ú©Ø¯ Ù¾Ø³Øª</span>
            <input
              value={postForm.code}
              onChange={(e) => setPostForm((f) => ({ ...f, code: e.target.value }))}
              className={inputCls}
              placeholder="Ù†Ù…ÙˆÙ†Ù‡: EDU_HEAD"
              dir="ltr"
              maxLength={30}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ø¹Ù†ÙˆØ§Ù† Ù¾Ø³Øª</span>
            <input
              value={postForm.title}
              onChange={(e) => setPostForm((f) => ({ ...f, title: e.target.value }))}
              className={inputCls}
              placeholder="Ù†Ù…ÙˆÙ†Ù‡: Ù…Ø³Ø¦ÙˆÙ„ Ø¢Ù…ÙˆØ²Ø´"
              maxLength={150}
            />
          </label>
          <label className="block md:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-600">ØªÙˆØ¶ÛŒØ­ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)</span>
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
            <span className="text-sm font-bold text-slate-700">ÙØ¹Ø§Ù„ Ø¨Ø§Ø´Ø¯</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={submitPost}
            className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50"
          >
            {pending ? 'Ø¯Ø± Ø­Ø§Ù„ Ø°Ø®ÛŒØ±Ù‡...' : postForm.id ? 'Ø°Ø®ÛŒØ±Ù‡Ù” ØªØºÛŒÛŒØ±Ø§Øª' : 'Ø«Ø¨Øª Ù¾Ø³Øª'}
          </button>
          {postForm.id ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => setPostForm(EMPTY_POST)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              Ø§Ù†ØµØ±Ø§Ù Ø§Ø² ÙˆÛŒØ±Ø§ÛŒØ´
            </button>
          ) : null}
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="mb-3 font-extrabold text-slate-900">ÙÙ‡Ø±Ø³Øª Ù¾Ø³Øªâ€ŒÙ‡Ø§</h2>
        {posts.length === 0 ? (
          <p className="text-sm text-slate-500">Ù‡Ù†ÙˆØ² Ù¾Ø³ØªÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.</p>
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
                      {p.isActive ? 'ÙØ¹Ø§Ù„' : 'ØºÛŒØ±ÙØ¹Ø§Ù„'}
                    </span>
                    <button type="button" disabled={pending} onClick={() => editPost(p)} className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100">
                      ÙˆÛŒØ±Ø§ÛŒØ´
                    </button>
                    <button type="button" disabled={pending} onClick={() => removePost(p.id)} className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100">
                      Ø­Ø°Ù
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card p-4 sm:p-5 space-y-3">
        <h2 className="font-extrabold text-slate-900">ØªØ®ØµÛŒØµ Ù¾Ø³Øª Ø¨Ù‡ Ú©Ø§Ø±Ø¨Ø±</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ù¾Ø³Øª</span>
            <select
              value={assignForm.postId}
              onChange={(e) => setAssignForm((f) => ({ ...f, postId: e.target.value }))}
              className={inputCls}
            >
              <option value="">Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯...</option>
              {posts.filter((p) => p.isActive).map((p) => (
                <option key={p.id} value={String(p.id)}>{p.title} ({p.code})</option>
              ))}
            </select>
          </label>

          <div className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ú©Ø§Ø±Ø¨Ø±</span>
            <div className="flex gap-2">
              <input
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                className={inputCls}
                placeholder="Ù†Ø§Ù… Ú©Ø§Ø±Ø¨Ø± Ø±Ø§ Ø¬Ø³ØªØ¬Ùˆ Ú©Ù†ÛŒØ¯"
              />
              <button type="button" disabled={pending} onClick={runUserSearch} className="shrink-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
                Ø¬Ø³ØªØ¬Ùˆ
              </button>
            </div>
            {assignForm.userId ? (
              <p className="mt-1 text-xs font-bold text-emerald-700">Ú©Ø§Ø±Ø¨Ø± Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡: {assignForm.userLabel}</p>
            ) : null}
            {userResults.length > 0 ? (
              <ul className="mt-2 max-h-40 overflow-auto rounded-xl border border-slate-200 bg-white">
                {userResults.map((u) => (
                  <li key={u.id}>
                    <button type="button" onClick={() => pickUser(u)} className="flex w-full items-center justify-between px-3 py-2 text-right text-xs hover:bg-slate-50">
                      <span className="font-bold text-slate-800">{u.name}</span>
                      <span className="text-slate-500">Ø´Ù†Ø§Ø³Ù‡: {u.id}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ø²Ù…Ø§Ù† Ø´Ø±ÙˆØ¹</span>
            <input type="datetime-local" dir="ltr" value={assignForm.startsAt} onChange={(e) => setAssignForm((f) => ({ ...f, startsAt: e.target.value }))} className={inputCls} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-600">Ø²Ù…Ø§Ù† Ù¾Ø§ÛŒØ§Ù† (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)</span>
            <input type="datetime-local" dir="ltr" value={assignForm.endsAt} onChange={(e) => setAssignForm((f) => ({ ...f, endsAt: e.target.value }))} className={inputCls} />
          </label>

          <label className="flex items-center gap-2">
            <input type="checkbox" checked={assignForm.isActive} onChange={(e) => setAssignForm((f) => ({ ...f, isActive: e.target.checked }))} className="h-4 w-4" />
            <span className="text-sm font-bold text-slate-700">ØªØ®ØµÛŒØµ ÙØ¹Ø§Ù„ Ø¨Ø§Ø´Ø¯</span>
          </label>
        </div>
        <div>
          <button type="button" disabled={pending} onClick={submitAssignment} className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50">
            {pending ? 'Ø¯Ø± Ø­Ø§Ù„ Ø«Ø¨Øª...' : 'Ø«Ø¨Øª ØªØ®ØµÛŒØµ'}
          </button>
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="mb-3 font-extrabold text-slate-900">ØªØ®ØµÛŒØµâ€ŒÙ‡Ø§ÛŒ Ø§Ø®ÛŒØ±</h2>
        {assignments.length === 0 ? (
          <p className="text-sm text-slate-500">Ù‡Ù†ÙˆØ² ØªØ®ØµÛŒØµÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.</p>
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
                        Ù¾Ø³Øª: {a.postTitle} <span className="text-slate-400" dir="ltr">({a.postCode})</span>
                      </p>
                      <p className="mt-1 text-xs font-bold text-slate-500">
                        Ø§Ø² {formatFa(a.startsAt)} ØªØ§ {a.endsAt ? formatFa(a.endsAt) : 'Ø¨Ø¯ÙˆÙ† Ù¾Ø§ÛŒØ§Ù†'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-lg border px-2 py-1 text-xs font-extrabold ${st.cls}`}>{st.label}</span>
                      {a.isActive ? (
                        <button type="button" disabled={pending} onClick={() => deactivateAssignment(a.id)} className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-800 hover:bg-rose-100">
                          ØºÛŒØ±ÙØ¹Ø§Ù„â€ŒØ³Ø§Ø²ÛŒ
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

