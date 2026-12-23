'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { votePollAction } from '@/app/student/polls/actions';
import { formatJalaliDateTime } from '@/lib/calendar';
import { POLL_AUDIENCES, POLL_RESULTS_VISIBILITIES } from '@/lib/polls-core';
import { askConfirm } from '@/lib/ui-feedback';
import type { PollDto } from '@/lib/polls';

/**
 * نمایِ رأی‌گیری برای کاربرِ عادی (دانشجو/استاد) — مشترک بین پورتال‌ها.
 *
 * قرارداد نمایش:
 *  • نتایج فقط وقتی `resultsVisible` باشد با درصد نمایش داده می‌شود؛
 *  • رأیِ خودِ کاربر با برچسب «رأی شما» مشخص می‌شود (دادهٔ خودش است)؛
 *  • دلیلِ عدمِ امکانِ رأی (`voteDenial`) به‌صورت فارسی نمایش داده می‌شود؛
 *  • هیچ متنِ خامِ انگلیسی (کد وضعیت/کد خطا) به کاربر نمی‌آید.
 */

const PHASE_BADGE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-600 border-slate-300',
  SCHEDULED: 'bg-amber-50 text-amber-800 border-amber-200',
  OPEN: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  ENDED: 'bg-slate-100 text-slate-600 border-slate-300',
  CLOSED: 'bg-sky-50 text-sky-800 border-sky-300',
};

const PHASE_LABEL: Record<string, string> = {
  DRAFT: 'پیش‌نویس',
  SCHEDULED: 'به‌زودی',
  OPEN: 'در جریان',
  ENDED: 'پایان‌یافته',
  CLOSED: 'بسته',
};

const AUDIENCE_LABEL = (a: string) => POLL_AUDIENCES.find(x => x.value === a)?.label ?? '—';

export default function PollVoteClient({
  items,
  surface,
  hideHeader = false,
}: {
  items: PollDto[];
  surface: 'student' | 'professor';
  /**
   * حذفِ تیترِ درونی (`h1`) وقتی صفحهٔ والد سربرگِ ویترینی دارد
   * (کارتابل استاد) — پورتال دانشجو بدون این prop دست‌نخورده می‌ماند.
   */
  hideHeader?: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<number, number[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const toggle = (poll: PollDto, optionId: number) => {
    setError(null);
    setMessage(null);
    setSelected(prev => {
      const cur = prev[poll.id] ?? [];
      if (poll.maxChoices <= 1) return { ...prev, [poll.id]: [optionId] };
      if (cur.includes(optionId)) return { ...prev, [poll.id]: cur.filter(x => x !== optionId) };
      if (cur.length >= poll.maxChoices) return prev; // سقفِ انتخاب رعایت می‌شود
      return { ...prev, [poll.id]: [...cur, optionId] };
    });
  };

  const submit = async (poll: PollDto) => {
    const ids = selected[poll.id] ?? [];
    if (ids.length === 0) {
      setError('دست‌کم یک گزینه را انتخاب کنید.');
      return;
    }
    const ok = await askConfirm({
      title: 'تأیید رأی',
      body: 'رأی شما ثبت و قابل تغییر نیست. آیا مطمئن هستید؟',
      confirmText: 'ثبت رأی',
    });
    if (!ok) return;
    setError(null);
    setMessage(null);
    setPendingId(poll.id);
    void (async () => {
      try {
        const res = await votePollAction(poll.id, ids);
        if (!res.ok) setError(res.error || 'ثبت رأی انجام نشد.');
        else setMessage('رأی شما با موفقیت ثبت شد.');
      } catch {
        setError('ثبت رأی انجام نشد؛ لطفاً دوباره تلاش کنید.');
      } finally {
        setPendingId(null);
        router.refresh();
      }
    })();
  };

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        {hideHeader ? null : <h1 className="text-lg font-extrabold text-slate-900">نظرسنجی‌ها و انتخابات</h1>}
        <p className="mt-1 text-sm text-slate-600">
          در رأی‌گیری‌های باز شرکت کنید. رأی شما یک‌باره و ناشناس است و نتایج به‌صورت تجمیعی نمایش داده می‌شود.
        </p>
        {error ? (
          <div className="mt-3 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</div>
        ) : null}
        {message ? (
          <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="card p-8 text-center text-sm text-slate-500">
          در حال حاضر رأی‌گیری فعالی برای شما وجود ندارد.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map(poll => {
            const voted = poll.myVoteOptionIds.length > 0;
            const chosen = selected[poll.id] ?? [];
            const showOptions = poll.canVote || voted;
            return (
              <div key={poll.id} className="card p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-base font-black text-slate-900">
                      <span>{poll.title}</span>
                      <span className={`rounded-lg border px-2 py-0.5 text-2xs font-extrabold ${PHASE_BADGE[poll.phase] ?? PHASE_BADGE.DRAFT}`}>
                        {PHASE_LABEL[poll.phase] ?? '—'}
                      </span>
                      <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-2xs font-bold text-slate-600">
                        {AUDIENCE_LABEL(poll.audience)}
                      </span>
                    </p>
                    {poll.description ? (
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-slate-600">{poll.description}</p>
                    ) : null}
                    <p className="mt-1 text-xs font-bold text-slate-500">
                      از {poll.startsAt ? formatJalaliDateTime(poll.startsAt) : '—'} تا {poll.endsAt ? formatJalaliDateTime(poll.endsAt) : '—'}
                      {poll.maxChoices > 1 ? ` · حداکثر ${poll.maxChoices} انتخاب` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-2xs font-bold text-slate-600">
                    {surface === 'student' ? 'دانشجو' : 'استاد'}
                  </span>
                </div>

                {showOptions ? (
                  <div className="mt-3 space-y-2">
                    {poll.options.map(o => {
                      const isMine = poll.myVoteOptionIds.includes(o.id);
                      const isChecked = voted ? isMine : chosen.includes(o.id);
                      return (
                        <label
                          key={o.id}
                          className={`flex items-center gap-3 rounded-xl border p-3 text-sm ${
                            isChecked ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200 bg-white'
                          } ${poll.canVote ? 'cursor-pointer' : 'cursor-default'}`}
                        >
                          <input
                            type={poll.maxChoices <= 1 ? 'radio' : 'checkbox'}
                            name={`poll-${poll.id}`}
                            checked={isChecked}
                            disabled={!poll.canVote}
                            onChange={() => toggle(poll, o.id)}
                            className="h-4 w-4"
                          />
                          <span className="min-w-0 flex-1 font-bold text-slate-800">{o.title}</span>
                          {isMine ? (
                            <span className="shrink-0 rounded-lg bg-indigo-100 px-2 py-0.5 text-2xs font-extrabold text-indigo-800">
                              رأی شما
                            </span>
                          ) : null}
                          {poll.resultsVisible ? (
                            <span className="shrink-0 font-mono text-xs text-slate-600" dir="ltr">
                              {o.percent}% ({o.votes})
                            </span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {poll.canVote ? (
                    <button
                      type="button"
                      disabled={pendingId !== null || chosen.length === 0}
                      onClick={() => submit(poll)}
                      className="rounded-xl bg-indigo-900 px-4 py-2 text-sm font-black text-white hover:bg-indigo-950 disabled:opacity-50"
                    >
                      {pendingId === poll.id ? 'در حال ثبت...' : 'ثبت رأی'}
                    </button>
                  ) : null}

                  {voted ? (
                    <span className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-800">
                      رأی شما ثبت شده است
                    </span>
                  ) : null}

                  {!poll.canVote && poll.voteDenial ? (
                    <span className="text-xs font-bold text-slate-500">{poll.voteDenial}</span>
                  ) : null}

                  {poll.resultsVisible ? (
                    <span className="text-2xs font-bold text-slate-500">
                      مجموع رأی‌ها: {poll.totalVotes}
                      {' · '}نمایش نتایج: {POLL_RESULTS_VISIBILITIES.find(v => v.value === poll.showResults)?.label ?? '—'}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
