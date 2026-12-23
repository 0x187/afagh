import { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';

import { faNumber } from '@/lib/fa';
import { useSession } from '@/lib/session';
import {
  buildHelpIndex,
  canViewGuide,
  findTopic,
  getRoleGuide,
  isHelpRoleKey,
  topicPrevNext,
  type HelpRoleKey,
} from './content/index';
import { getHelpTab, isTabKey } from './print-content';

// ═══ Deep help routes — port of app/help/[role], [role]/[slug],
//     print/[role] (content copied verbatim from the reference) ═══

const PANEL_HOME: Record<string, { href: string; label: string }> = {
  student: { href: '/student', label: 'کارتابل دانشجو' },
  professor: { href: '/professor', label: 'کارتابل استاد' },
  'group-manager': { href: '/group-manager', label: 'کارتابل مدیر گروه' },
  admin: { href: '/admin', label: 'کارتابل مدیر' },
};

const NOTE_STYLE: Record<string, string> = {
  info: 'border-sky-300 bg-sky-50 text-sky-900',
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  warn: 'border-amber-300 bg-amber-50 text-amber-900',
  danger: 'border-rose-300 bg-rose-50 text-rose-900',
};

function HelpTopBar({ role, title }: { role?: string; title?: string }) {
  const home = role ? PANEL_HOME[role] : undefined;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
      <span className="flex items-center gap-2 text-xs font-black text-slate-700">
        <span aria-hidden="true" className="text-base">📖</span>
        {title ?? 'مرکز راهنما'}
      </span>
      <span className="flex items-center gap-2">
        <Link
          to="/help"
          className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] font-bold text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
        >
          مرکز راهنما
        </Link>
        {home ? (
          <Link
            to={home.href}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-indigo-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-950"
          >
            بازگشت به {home.label}
          </Link>
        ) : null}
      </span>
    </div>
  );
}

function Breadcrumbs({ trail }: { trail: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="مسیر راهنما" className="flex flex-wrap items-center gap-1 text-[11px] font-bold text-slate-500">
      {trail.map((c, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 ? <span aria-hidden="true">‹</span> : null}
          {c.href ? (
            <Link to={c.href} className="hover:text-indigo-700 hover:underline">{c.label}</Link>
          ) : (
            <span className="text-slate-800">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function NotFoundBox() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4" dir="rtl">
      <div className="w-full max-w-md space-y-3 rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl">
        <p className="text-lg font-black text-slate-900">این راهنما یافت نشد.</p>
        <Link to="/help" className="block text-xs font-bold text-indigo-700 hover:underline">
          بازگشت به مرکز راهنما
        </Link>
      </div>
    </div>
  );
}

/** Guard shared by role/topic pages; returns roles or a redirect element. */
function useHelpGuard(role: string | undefined) {
  const session = useSession();
  if (!isHelpRoleKey(role)) return { element: <NotFoundBox />, roles: [] as string[] };
  if (session.isLoading) {
    return {
      element: (
        <div className="flex min-h-screen items-center justify-center bg-slate-100 text-xs font-bold text-slate-500" dir="rtl">
          در حال بارگذاری…
        </div>
      ),
      roles: [] as string[],
    };
  }
  const user = session.data?.user ?? null;
  if (!user && role !== 'shared') return { element: <Navigate to="/login" replace />, roles: [] };
  const roles = user?.roles ?? [];
  if (!canViewGuide(roles, role)) return { element: <NotFoundBox />, roles };
  return { element: null, roles };
}

function HelpSearchBox({ role }: { role: HelpRoleKey }) {
  const [q, setQ] = useState('');
  const index = useMemo(() => buildHelpIndex([getRoleGuide(role)]), [role]);
  const results = useMemo(() => {
    const needle = q.trim();
    if (!needle) return [];
    return index
      .filter(
        (e) =>
          e.title.includes(needle) ||
          e.summary.includes(needle) ||
          e.keywords.some((k) => k.includes(needle)),
      )
      .slice(0, 8);
  }, [index, q]);
  const g = getRoleGuide(role);
  return (
    <div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={`جست‌وجو در ${g.title}…`}
        className="w-full rounded-xl border border-white/25 bg-white/10 px-3 py-2.5 text-xs font-bold text-white placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-400"
      />
      {results.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {results.map((r) => (
            <li key={r.slug}>
              <Link
                to={`/help/${r.role}/${r.slug}`}
                className="block rounded-lg bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20"
              >
                {r.title}
                <span className="mt-0.5 block text-[11px] font-normal text-slate-300">{r.summary}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : q.trim() ? (
        <p className="mt-2 text-[11px] text-slate-300">موضوعی با این عبارت یافت نشد.</p>
      ) : null}
    </div>
  );
}

export function HelpRolePage() {
  const { role } = useParams();
  const guard = useHelpGuard(role);
  if (guard.element) return guard.element;
  const g = getRoleGuide(role as HelpRoleKey);
  return (
    <div className="min-h-screen bg-slate-100 p-4 text-slate-900 sm:p-8" dir="rtl">
      <div className="mx-auto max-w-4xl space-y-5">
        <HelpTopBar role={g.role} title={g.title} />
        <Breadcrumbs trail={[{ label: 'مرکز راهنما', href: '/help' }, { label: g.title }]} />
        <div className="rounded-3xl bg-slate-900 p-6 text-white shadow-xl sm:p-8">
          <div className="text-3xl">{g.icon}</div>
          <h1 className="mt-1 text-xl font-black sm:text-2xl">{g.title}</h1>
          <p className="mt-1 text-xs text-slate-300 sm:text-sm">مخاطب: {g.audience}</p>
          {g.landing.map((p, i) => (
            <p key={i} className="mt-3 text-xs leading-7 text-slate-200 sm:text-sm">{p}</p>
          ))}
          <div className="mt-4">
            <HelpSearchBox role={g.role as HelpRoleKey} />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={`/help/pdfs/${g.role}.pdf`}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400"
            >
              <span aria-hidden="true">⬇</span> دانلود راهنمای PDF
            </a>
            <Link
              to={`/help/print/${g.role}`}
              className="rounded-xl bg-white/10 px-4 py-2 text-xs font-black text-white hover:bg-white/20"
            >
              نسخهٔ چاپی
            </Link>
          </div>
        </div>

        <section aria-label="کارهای پرتکرار" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <h2 className="text-base font-black text-slate-900"><span aria-hidden="true">⚡</span> کارهای پرتکرار</h2>
          <p className="mt-1 text-xs leading-6 text-slate-500">شروع سریع از موضوع‌های مهم این نقش.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {g.quickTasks.map((q) => (
              <Link
                key={q.topicSlug ?? q.href}
                to={q.topicSlug ? `/help/${q.role}/${q.topicSlug}` : q.href}
                className="rounded-xl border border-slate-200 px-3 py-3 hover:border-indigo-300 hover:bg-indigo-50/50"
              >
                <span className="block text-[13px] font-bold leading-6 text-slate-800">{q.title}</span>
                <span className="mt-0.5 block text-[11px] leading-5 text-slate-500">{q.hint}</span>
              </Link>
            ))}
          </div>
        </section>

        {g.sections.map((s) => (
          <section key={s.key} aria-label={s.title} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <h2 className="text-base font-black text-slate-900">{s.icon} {s.title}</h2>
            <p className="mt-1 text-xs leading-6 text-slate-500">{s.blurb}</p>
            <ul className="mt-4 space-y-3">
              {s.topics.map((t) => (
                <li key={t.slug}>
                  <Link
                    to={`/help/${g.role}/${t.slug}`}
                    className="block rounded-xl border border-slate-100 p-4 hover:border-indigo-300 hover:bg-indigo-50/40"
                  >
                    <span className="block text-[13px] font-black leading-6 text-indigo-800">{t.title}</span>
                    <span className="mt-1 block text-xs leading-6 text-slate-600">{t.summary}</span>
                    <span className="mt-2 block text-[11px] text-slate-400">
                      {t.path} · {faNumber(t.steps.length)} مرحله
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <Link
          to="/help"
          className="block rounded-2xl border border-slate-200 bg-slate-50 p-3 text-center text-xs font-black text-slate-600 hover:border-slate-400"
        >
          بازگشت به فهرست
        </Link>
      </div>
    </div>
  );
}

function HelpShot({ role, slug, n, caption, alt }: { role: string; slug: string; n: number; caption: string; alt: string }) {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const src = stage === 0 ? `/help/${role}/${slug}-${n}.png` : `/help/${role}/${slug}-${n}.svg`;
  return (
    <figure className="my-4 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
      {stage < 2 ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setStage((s) => (s === 0 ? 1 : 2))}
          className="max-h-96 w-full bg-white object-contain"
        />
      ) : (
        <div
          className="flex min-h-40 flex-col items-center justify-center gap-1 border-b border-dashed border-slate-300 bg-slate-100/70 p-6 text-center"
          role="img"
          aria-label={alt}
        >
          <span className="text-2xl"><span aria-hidden="true">🖼️</span></span>
          <span className="text-xs font-black text-slate-500">تصویر این مرحله</span>
          <span className="max-w-md text-[11px] leading-relaxed text-slate-400">{caption}</span>
        </div>
      )}
      <figcaption className="flex items-start gap-2 px-4 py-2.5 text-[11px] leading-relaxed text-slate-500">
        <span className="mt-0.5 shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-black text-white">
          {faNumber(n)}
        </span>
        <span>{caption}</span>
      </figcaption>
    </figure>
  );
}

export function HelpTopicPage() {
  const { role, slug } = useParams();
  const guard = useHelpGuard(role);
  if (guard.element) return guard.element;
  const found = findTopic(role as HelpRoleKey, slug ?? '');
  if (!found) return <NotFoundBox />;
  const g = getRoleGuide(role as HelpRoleKey);
  const { topic: t, sectionTitle } = found;
  const { prev, next } = topicPrevNext(role as HelpRoleKey, slug ?? '');

  return (
    <div className="min-h-screen bg-slate-100 p-4 text-slate-900 sm:p-8" dir="rtl">
      <article className="mx-auto max-w-3xl space-y-5">
        <HelpTopBar role={g.role} title={t.title} />
        <Breadcrumbs
          trail={[
            { label: 'مرکز راهنما', href: '/help' },
            { label: g.title, href: `/help/${g.role}` },
            { label: t.title },
          ]}
        />

        <header className="rounded-3xl bg-slate-900 p-6 text-white shadow-xl sm:p-8">
          <p className="text-[11px] text-slate-300">{g.icon} {g.title} · {sectionTitle}</p>
          <h1 className="mt-1 text-xl font-black sm:text-2xl">{t.title}</h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-200 sm:text-sm">{t.summary}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link
              to={t.path}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-black text-slate-950 hover:bg-emerald-400"
            >
              ورود به صفحه ←
            </Link>
            <span className="rounded-xl bg-white/10 px-3 py-2 font-mono text-[11px] text-slate-200" dir="ltr">
              {t.path}
            </span>
          </div>
          <p className="mt-3 text-[11px] text-slate-400">آخرین به‌روزرسانی: {t.updated}</p>
        </header>

        <section aria-label="در این صفحه چه می‌بینید" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-sm font-black text-slate-900"><span aria-hidden="true">👁️</span> در این صفحه چه می‌بینید</h2>
          {t.intro.map((p, i) => (
            <p key={i} className="mt-2 text-[13px] leading-loose text-slate-700">{p}</p>
          ))}
        </section>

        <section aria-label="مراحل انجام کار" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <h2 className="text-sm font-black text-slate-900"><span aria-hidden="true">🧭</span> مراحل انجام کار</h2>
          <ol className="mt-3 space-y-4">
            {t.steps.map((s, i) => (
              <li key={i} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                <h3 className="text-[13px] font-black text-indigo-900">
                  <span className="ml-1.5 inline-flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-700 text-[11px] font-black text-white">
                    {faNumber(i + 1)}
                  </span>
                  {s.title}
                </h3>
                <div className="mt-2 space-y-2 pr-8">
                  {s.body.map((b, j) => (
                    <p key={j} className="text-xs leading-7 text-slate-700">{b}</p>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {t.tables?.map((tb, i) => (
          <section key={i} aria-label={tb.caption ?? 'جدول راهنما'} className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            {tb.caption && (
              <h2 className="mb-2 text-sm font-black text-slate-900"><span aria-hidden="true">📊</span> {tb.caption}</h2>
            )}
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">{tb.caption ?? 'جدول راهنما'}</caption>
              <thead>
                <tr className="bg-slate-100">
                  {tb.head.map((h, j) => (
                    <th key={j} scope="col" className="border border-slate-200 px-2 py-1.5 text-right font-black text-slate-700">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((r, j) => (
                  <tr key={j} className="odd:bg-white even:bg-slate-50/60">
                    {r.map((c, k) => (
                      <td key={k} className="border border-slate-200 px-2 py-1.5 leading-relaxed text-slate-700">{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}

        {t.notes?.map((n, i) => (
          <div key={i} className={`rounded-2xl border p-4 text-xs leading-loose shadow-sm ${NOTE_STYLE[n.tone] ?? NOTE_STYLE.info}`}>
            <p className="font-black">{n.title}</p>
            <p className="mt-1">{n.body}</p>
          </div>
        ))}

        {(t.shots ?? []).length > 0 && (
          <section aria-label="تصاویر راهنما" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <h2 className="text-sm font-black text-slate-900"><span aria-hidden="true">🖼️</span> تصاویر راهنما</h2>
            {(t.shots ?? []).map((sh) => (
              <HelpShot key={sh.n} role={g.role} slug={t.slug} n={sh.n} caption={sh.caption} alt={sh.alt} />
            ))}
          </section>
        )}

        <section aria-label="اگر مشکل داشتید" className="rounded-2xl border border-amber-300 bg-amber-50/60 p-4 shadow-sm sm:p-6">
          <h2 className="text-sm font-black text-amber-900"><span aria-hidden="true">🛟</span> اگر مشکل داشتید</h2>
          <ul className="mt-2 space-y-1.5">
            {t.troubleshooting.map((x, i) => (
              <li key={i} className="flex items-start gap-2 text-xs leading-loose text-amber-950">
                <span aria-hidden="true" className="mt-0.5 shrink-0">•</span>
                <span>{x}</span>
              </li>
            ))}
          </ul>
        </section>

        {(t.related ?? []).length > 0 && (
          <section aria-label="پیوند‌های مرتبط" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <h2 className="text-sm font-black text-slate-900"><span aria-hidden="true">🔗</span> صفحات مرتبط</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {(t.related ?? []).map((r) => (
                <Link
                  key={r.href}
                  to={r.href}
                  title={r.note}
                  className="rounded-xl bg-indigo-700 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-600"
                >
                  {r.title} ←
                </Link>
              ))}
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {prev ? (
            <Link to={`/help/${prev.role}/${prev.slug}`} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:border-indigo-300">
              → {prev.title}
            </Link>
          ) : <span />}
          <Link to={`/help/${g.role}`} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-black text-slate-600 hover:border-slate-400">
            بازگشت به فهرست
          </Link>
          {next ? (
            <Link to={`/help/${next.role}/${next.slug}`} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:border-indigo-300">
              {next.title} ←
            </Link>
          ) : <span />}
        </div>
      </article>
    </div>
  );
}

export function HelpPrintPage() {
  const { role } = useParams();
  if (!isTabKey(role)) return <NotFoundBox />;
  const tab = getHelpTab(role);
  let date: string;
  try {
    date = new Intl.DateTimeFormat('fa-IR', { calendar: 'persian', dateStyle: 'long' }).format(new Date());
  } catch {
    date = '';
  }
  return (
    <div dir="rtl" className="print-guide">
      <style>{`
        .print-guide { font-family: 'Vazirmatn', Tahoma, sans-serif; color: #111; background: #fff; max-width: 720px; margin: 0 auto; padding: 24px; }
        .print-guide h1 { font-size: 22px; font-weight: 800; margin: 0 0 4px; }
        .print-guide .meta { font-size: 11px; color: #555; margin-bottom: 16px; border-bottom: 2px solid #111; padding-bottom: 12px; }
        .print-guide section { margin: 0 0 18px; page-break-inside: avoid; }
        .print-guide h2 { font-size: 15px; font-weight: 800; margin: 0 0 6px; background: #f1f5f9; padding: 6px 10px; border-radius: 8px; }
        .print-guide p, .print-guide li { font-size: 12px; line-height: 1.9; }
        .print-guide ol { margin: 6px 0; padding-right: 20px; }
        .print-guide .note { font-size: 11px; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 8px 10px; margin-top: 6px; }
        .print-guide .links { font-size: 11px; color: #333; margin-top: 6px; }
        @media print { .print-guide { max-width: none; padding: 0; } }
      `}</style>
      <h1>{tab.icon} {tab.label} — سامانه دانشگاهی آفاق</h1>
      <div className="meta">{tab.subtitle} · تاریخ صدور: {date}</div>
      {tab.sections.map((s, idx) => (
        <section key={s.id}>
          <h2>{faNumber(idx + 1)}. {s.icon} {s.title}</h2>
          {s.intro && <p>{s.intro}</p>}
          {s.steps && (
            <ol>
              {s.steps.map((st, i) => (
                <li key={i}>{st}</li>
              ))}
            </ol>
          )}
          {s.note && <div className="note"><span aria-hidden="true">💡</span> {s.note}</div>}
          {s.links && (
            <div className="links">
              پیوند‌ها در سامانه: {s.links.map((l) => `${l.label} (${l.href})`).join(' · ')}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
