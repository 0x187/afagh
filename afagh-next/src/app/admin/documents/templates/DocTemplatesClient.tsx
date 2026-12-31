'use client';

import React, { useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import SubHeader from '@/components/SubHeader';
import {
  DOC_KIND_BY_CODE, DOC_PLACEHOLDER_GROUPS, groupedPlaceholders,
  placeholderToken, renderDocTemplate, sampleDocVars,
  type DocKindCode, type DocPlaceholder, type DocPlaceholderGroup,
  type DocTemplateView, type QrSource,
} from '@/lib/doc-template';
import { resetDocTemplateAction, saveDocTemplateAction, toggleDocTemplateAction } from './actions';

type Msg = { kind: 'ok' | 'err'; text: string } | null;

const QR_HINT: Record<QrSource, string> = {
  AUTO: 'نشانی پیش‌فرض همین نوع سند (مثلاً استعلام دانشنامه با کد استعلام).',
  CUSTOM: 'نشانی دلخواه از ترکیب placeholder ها ساخته می‌شود.',
  NONE: 'هیچ QR چاپ نمی‌شود (جای {{qr}} خالی می‌ماند).',
};

export default function DocTemplatesClient({
  initial,
  universityId,
  universityName,
}: {
  initial: DocTemplateView[];
  universityId: number | null;
  universityName: string;
}) {
  const [views, setViews] = useState<DocTemplateView[]>(initial);
  const [active, setActive] = useState<DocKindCode>(initial[0]?.kind ?? 'GRAD_DIPLOMA');
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();

  const current = views.find((v) => v.kind === active) ?? views[0];
  const meta = DOC_KIND_BY_CODE[active];

  const [title, setTitle] = useState(current?.def?.title ?? current?.label ?? '');
  const [template, setTemplate] = useState(current?.effectiveTemplate ?? '');
  const [kind, setKind] = useState<'HTML' | 'DOCX'>(current?.effectiveKind ?? 'HTML');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(current?.effectiveOrientation ?? 'portrait');
  const [ministry, setMinistry] = useState(current?.requiresMinistryCode ?? false);
  const [isActive, setIsActive] = useState(current?.def?.isActive ?? true);
  const [qrSource, setQrSource] = useState<QrSource>(current?.qrSource ?? 'AUTO');
  const [qrUrlTemplate, setQrUrlTemplate] = useState(current?.qrUrlTemplate ?? '');
  const [showPreview, setShowPreview] = useState(true);
  const [docStyleDraft, setDocStyleDraft] = useState<Partial<{ font: string; size: number; lh: number }>>({});
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [directEdit, setDirectEdit] = useState(false);
  const [fieldGroup, setFieldGroup] = useState<DocPlaceholderGroup | 'ALL'>('ALL');
  const [fieldQuery, setFieldQuery] = useState('');
  const [docxInfo, setDocxInfo] = useState<{ name: string | null; size: number | null }>({
    name: current?.def?.docxFileName ?? null,
    size: current?.def?.docxSize ?? null,
  });
  const [uploading, setUploading] = useState(false);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const select = (k: DocKindCode) => {
    const v = views.find((x) => x.kind === k);
    if (!v) return;
    setActive(k);
    setTitle(v.def?.title ?? v.label);
    setTemplate(v.effectiveTemplate);
    setKind(v.effectiveKind);
    setOrientation(v.effectiveOrientation);
    setMinistry(v.requiresMinistryCode);
    setIsActive(v.def?.isActive ?? true);
    setQrSource(v.qrSource);
    setQrUrlTemplate(v.qrUrlTemplate);
    setDocxInfo({ name: v.def?.docxFileName ?? null, size: v.def?.docxSize ?? null });
    setMsg(null);
  };

  const grouped = useMemo(() => groupedPlaceholders(meta?.dataSource ?? 'DEGREE'), [meta]);

  const visibleGroups = useMemo(() => {
    const q = fieldQuery.trim().toLowerCase();
    return grouped
      .map((g) => ({
        ...g,
        items: g.items.filter((p) =>
          !q ||
          p.label.toLowerCase().includes(q) ||
          p.key.toLowerCase().includes(q) ||
          (p.note ?? '').toLowerCase().includes(q),
        ),
      }))
      .filter((g) => (fieldGroup === 'ALL' || g.group === fieldGroup) && g.items.length > 0);
  }, [grouped, fieldGroup, fieldQuery]);

  const insertField = async (p: DocPlaceholder) => {
    const token = placeholderToken(p.key, kind);

    // در قالب ورد متن سند در مرورگر نیست؛ فیلد را کپی میکنیم تا در Word همانجا Paste شود.
    if (kind === 'DOCX') {
      try {
        if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
          throw new Error('clipboard unavailable');
        }
        await navigator.clipboard.writeText(token);
        setMsg({ kind: 'ok', text: `فیلد «${p.label}» کپی شد. در Word محل دلخواه را انتخاب و Paste کنید: ${token}` });
      } catch {
        setMsg({ kind: 'err', text: `کپی خودکار ممکن نیست؛ ${token} را دستی در Word بگذارید.` });
      }
      return;
    }

    const ta = taRef.current;
    if (!ta) { setTemplate((t) => t + token); return; }
    const s = ta.selectionStart ?? template.length;
    const e = ta.selectionEnd ?? template.length;
    setTemplate(template.slice(0, s) + token + template.slice(e));
    requestAnimationFrame(() => { ta.focus(); ta.selectionStart = ta.selectionEnd = s + token.length; });
  };

  const qrExample = useMemo(() => {
    if (qrSource === 'NONE') return '—';
    const tpl = qrSource === 'AUTO' ? (meta?.defaultQrTemplate ?? '') : qrUrlTemplate;
    if (!tpl) return '—';
    return renderDocTemplate(tpl, sampleDocVars(active));
  }, [qrSource, qrUrlTemplate, active, meta]);

  // ── فونت/اندازهٔ قالب: بلوک <style data-doc-style> داخل خود قالب ذخیره می‌شود ──
  // و چون رندر نهایی داخل .transcript-print-area است، همان بلوک در چاپ هم اعمال می‌شود.
  const parsedDocStyle = useMemo(() => {
    const css = new RegExp('data-doc-style>\\s*\\.doc-style\\s*\\{([^}]*)\\}').exec(template)?.[1] ?? '';
    const font = new RegExp('font-family:\\s*([^;]+);?').exec(css)?.[1]?.trim() ?? 'Vazirmatn, Tahoma, sans-serif';
    const size = Number(new RegExp('font-size:\\s*([\\d.]+)pt').exec(css)?.[1] ?? '12');
    const lh = Number(new RegExp('line-height:\\s*([\\d.]+)').exec(css)?.[1] ?? '1.9');
    return {
      font,
      size: Number.isFinite(size) && size > 4 ? size : 12,
      lh: Number.isFinite(lh) && lh >= 1 ? lh : 1.9,
    };
  }, [template]);

  const docStyle = useMemo(() => ({ ...parsedDocStyle, ...docStyleDraft }), [parsedDocStyle, docStyleDraft]);

  const applyDocStyle = (tpl: string, st: { font: string; size: number; lh: number }): string => {
    const stripped = tpl.replace(new RegExp('<style data-doc-style>[\\s\\S]*?</style>\\s*', 'g'), '');
    const block = '<style data-doc-style>\n.transcript-print-area, .doc-style-root { font-family: ' + st.font + '; font-size: ' + st.size + 'pt; line-height: ' + st.lh + '; }\n</style>\n';
    return block + stripped;
  };

  const setDocStyleInTemplate = (st: { font: string; size: number; lh: number }) => setTemplate(applyDocStyle(template, st));

  /** نگاشت معکوسِ دادهٔ نمونه → تگ‌ها؛ برای «ویرایش مستقیم پیش‌نمایش» */
  const reverseMap = useMemo(() => {
    const vars = sampleDocVars(active);
    return Object.entries(vars)
      .filter(([, v]) => typeof v === 'string' && v.length > 0 && !String(v).includes('<'))
      .map(([k, v]) => [String(v), '{{' + k + '}}'] as [string, string])
      .sort((a, b) => b[0].length - a[0].length);
  }, [active]);

  const applyDirectEdit = () => {
    const body = iframeRef.current?.contentDocument?.querySelector('.sheet');
    if (!body) { setMsg({ kind: 'err', text: 'پیش‌نمایش برای ویرایش در دسترس نیست.' }); return; }
    let html = body.innerHTML;
    for (const [sample, token] of reverseMap) html = html.split(sample).join(token);
    setTemplate(html);
    setMsg({ kind: 'ok', text: 'ویرایش پیش‌نمایش به قالب منتقل شد؛ فیلدهای {{…}} را بازبینی کنید.' });
  };


  const previewHtml = useMemo(() => {
    const vars = sampleDocVars(active);
    vars.universityName = universityName || vars.universityName;
    vars.docTitle = title || vars.docTitle;
    vars.qrUrl = qrExample.startsWith('http') ? qrExample : `https://example.ac.ir${qrExample.startsWith('/') ? '' : '/'}${qrExample}`;
    vars.verifyUrl = vars.qrUrl;
    const body = renderDocTemplate(template, vars);
    return `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8" />
      ${applyDocStyle('', docStyle).replace(/^\n/, '')}<style>html,body{margin:0;padding:0;background:#e5e7eb}
        .sheet{background:#fff;width:190mm;min-height:277mm;margin:8px auto;padding:6mm;box-sizing:border-box;box-shadow:0 1px 8px rgba(0,0,0,.25)}
        @media (max-width:520px){ .sheet{width:100%;min-height:auto} }</style></head>
      <body><div class="sheet">${body}</div></body></html>`;
  }, [template, title, universityName, active, qrExample, docStyle]);

  const save = () => {
    setMsg(null);
    start(async () => {
      const r = await saveDocTemplateAction({
        kind: active, title, templateHtml: template, templateKind: kind,
        qrSource, qrUrlTemplate, orientation, requiresMinistryCode: ministry, isActive,
      });
      if (r.ok) { setViews(r.views); setMsg({ kind: 'ok', text: 'قالب سند ذخیره شد.' }); }
      else setMsg({ kind: 'err', text: r.error });
    });
  };

  const reset = () => {
    setMsg(null);
    start(async () => {
      const r = await resetDocTemplateAction(active);
      if (r.ok) {
        setViews(r.views);
        const v = r.views.find((x) => x.kind === active);
        if (v) {
          setTitle(v.def?.title ?? v.label); setTemplate(v.effectiveTemplate); setKind(v.effectiveKind);
          setOrientation(v.effectiveOrientation); setMinistry(v.requiresMinistryCode); setIsActive(true);
          setQrSource(v.qrSource); setQrUrlTemplate(v.qrUrlTemplate);
          setDocxInfo({ name: v.def?.docxFileName ?? null, size: v.def?.docxSize ?? null });
        }
        setMsg({ kind: 'ok', text: 'قالب به پیش‌فرض سیستم بازگردانده شد.' });
      } else setMsg({ kind: 'err', text: r.error });
    });
  };

  const toggle = () => {
    setMsg(null);
    start(async () => {
      const r = await toggleDocTemplateAction(active, !isActive);
      if (r.ok) { setViews(r.views); setIsActive(!isActive); setMsg({ kind: 'ok', text: !isActive ? 'قالب فعال شد.' : 'قالب غیرفعال شد؛ چاپ به پیش‌فرض برمی‌گردد.' }); }
      else setMsg({ kind: 'err', text: r.error });
    });
  };

  const uploadDocx = async (file: File) => {
    setMsg(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('kind', active);
      fd.append('file', file);
      const res = await fetch('/api/admin/doc-template', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({ ok: false, error: 'پاسخ سرور قابل خواندن نبود.' }));
      if (!res.ok || !data.ok) { setMsg({ kind: 'err', text: data.error || 'بارگذاری فایل ورد ناموفق بود.' }); return; }
      setKind('DOCX');
      setDocxInfo({ name: data.fileName ?? file.name, size: data.size ?? file.size });
      setMsg({ kind: 'ok', text: `فایل ورد ذخیره شد. فیلدها: ${(data.placeholders ?? []).join('، ') || '—'}` });
      const refreshed = await saveDocTemplateAction({
        kind: active, title, templateHtml: template, templateKind: 'DOCX',
        qrSource, qrUrlTemplate, orientation, requiresMinistryCode: ministry, isActive: true,
      });
      if (refreshed.ok) setViews(refreshed.views);
    } catch {
      setMsg({ kind: 'err', text: 'ارتباط با سرور برقرار نشد.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4" dir="rtl">
      <SubHeader
        eyebrow="کارتابل مدیریت"
        titleLevel={1}
        title="قالب اسناد — تعریف سراسری"
        subtitle={<>برای هر نوع سند (گواهی اشتغال به تحصیل، گواهی موقت، دانشنامه، ریزنمرات) قالب مستقل تعریف کنید: متن و چیدمان در HTML یا فایل ورد (mail merge). محل QR را با {'{{qr}}'} (HTML) یا {'{{%qr}}'} (Word) هرجا بگذارید، منبع نشانی QR هم از همین‌جا انتخاب می‌شود.{universityId ? ` تعریف فعلی مخصوص «${universityName}» است.` : ' در حالت سراسری، تعریف برای همهٔ دانشگاه‌ها اعمال می‌شود.'}</>}
        controls={(
          <div className="flex flex-wrap gap-2">
            <Link prefetch={false} href="/admin/documents/print/ENROLLMENT_CERT" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">
              <span aria-hidden="true">🖨️</span> چاپ گواهی اشتغال به تحصیل
            </Link>
            <Link prefetch={false} href="/admin/graduation" className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">
              ← میز فارغ‌التحصیلی
            </Link>
          </div>
        )}
      />

      {msg && (
        <div className={`card p-3 text-xs font-bold ${msg.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {msg.text}
          <button className="float-left text-slate-400" onClick={() => setMsg(null)}>✕</button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
        {views.map((v) => (
          <button key={v.kind} onClick={() => select(v.kind)}
            className={`card p-3 text-right border-2 transition ${active === v.kind ? 'border-indigo-600' : 'border-transparent'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-800">{v.label}</span>
              <span className={`px-1.5 py-0.5 rounded text-3xs font-black ${v.isDefault ? 'bg-slate-100 text-slate-600' : v.def?.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                {v.isDefault ? 'پیش‌فرض' : v.def?.isActive ? 'سفارشی' : 'غیرفعال'}
              </span>
            </div>
            <p className="text-3xs text-slate-500 mt-1 leading-5">{v.hint}</p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <div className="card p-3 sm:p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-2xs font-bold text-slate-600">
              عنوان سند
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150}
                className="mt-1 w-full border border-slate-200 rounded-lg min-h-[36px] px-3 py-1.5 text-xs" />
            </label>
            <label className="text-2xs font-bold text-slate-600">
              جهت کاغذ
              <select value={orientation} onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
                className="mt-1 w-full border border-slate-200 rounded-lg min-h-[36px] px-2 py-1.5 text-xs font-bold">
                <option value="portrait">A4 عمودی</option>
                <option value="landscape">A4 افقی</option>
              </select>
            </label>
          </div>

          <div className="border border-slate-200 rounded-lg p-2 space-y-2">
            <div className="text-2xs font-black text-slate-700">منبع QR</div>
            <div className="flex flex-wrap gap-2">
              {(['AUTO', 'CUSTOM', 'NONE'] as const).map((s) => (
                <button key={s} onClick={() => setQrSource(s)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-3xs font-black border ${qrSource === s ? 'bg-indigo-800 text-white border-indigo-900' : 'bg-white text-slate-600 border-slate-200'}`}>
                  {s === 'AUTO' ? 'پیش‌فرض سند' : s === 'CUSTOM' ? 'نشانی سفارشی' : 'بدون QR'}
                </button>
              ))}
            </div>
            <p className="text-3xs text-slate-500 leading-5">{QR_HINT[qrSource]}</p>
            {qrSource === 'CUSTOM' && (
              <label className="block text-2xs font-bold text-slate-600">
                الگوی نشانی QR
                <input value={qrUrlTemplate} onChange={(e) => setQrUrlTemplate(e.target.value)} dir="ltr"
                  placeholder="/verify-degree/{{verifyCode}}"
                  className="mt-1 w-full border border-slate-200 rounded-lg min-h-[36px] px-3 py-1.5 text-xs font-mono" />
              </label>
            )}
            <p className="text-3xs text-slate-600">
              نمونهٔ نشانی: <span dir="ltr" className="font-mono break-all">{qrExample}</span>
            </p>
            <p className="text-3xs text-slate-500 leading-5">
              محل چاپ QR را خودتان تعیین می‌کنید: در HTML تگ {'{{qr}}'} و در Word تگ {'{{%qr}}'} را هرجا بگذارید همان‌جا چاپ می‌شود.
            </p>
          </div>

          <div className="flex flex-wrap gap-3 text-2xs font-bold text-slate-700">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={ministry} onChange={(e) => setMinistry(e.target.checked)} />
              الزام کد صحت وزارت علوم برای صدور
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              قالب فعال است
            </label>
          </div>

          <div className="border border-slate-200 rounded-lg p-2 space-y-2">
            <div className="text-2xs font-black text-slate-700">نوع قالب</div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setKind('HTML')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-2xs font-black border ${kind === 'HTML' ? 'bg-indigo-800 text-white border-indigo-900' : 'bg-white text-slate-600 border-slate-200'}`}>
                HTML داخلی
              </button>
              <button onClick={() => setKind('DOCX')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-2xs font-black border ${kind === 'DOCX' ? 'bg-indigo-800 text-white border-indigo-900' : 'bg-white text-slate-600 border-slate-200'}`}>
                فایل ورد — mail merge
              </button>
            </div>
            {kind === 'DOCX' && (
              <div className="space-y-2 text-2xs">
                <p className="text-slate-600 leading-6">
                  فایل .docx را در Word بسازید و فیلدها را {'{{fullName}}'} بنویسید یا از Insert → Field → MergeField استفاده کنید.
                  برای QR تگ {'{{%qr}}'} را هرجا لازم دارید بگذارید. سامانه همین فایل را با دادهٔ واقعی پر می‌کند.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input ref={fileRef} type="file" accept=".docx" disabled={uploading}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadDocx(f); }}
                    className="text-2xs" />
                  <a href={`/api/admin/doc-template?kind=${active}&mode=sample`}
                    className="min-h-[36px] px-2 py-1 rounded bg-slate-100 font-black text-slate-700"><span aria-hidden="true">⬇️</span> قالب نمونه Word</a>
                  {docxInfo.name && (
                    <a href={`/api/admin/doc-template?kind=${active}&mode=current`}
                      className="min-h-[36px] px-2 py-1 rounded bg-slate-100 font-black text-slate-700">دانلود قالب فعلی</a>
                  )}
                  {uploading && <span className="text-indigo-700 font-bold">در حال بارگذاری…</span>}
                </div>
                {docxInfo.name ? (
                  <p className="text-emerald-700 font-bold">فایل فعلی: {docxInfo.name} ({Math.round((docxInfo.size ?? 0) / 1024)} KB)</p>
                ) : (
                  <p className="text-amber-700 font-bold">هنوز فایل وردی آپلود نشده؛ تا آپلود، چاپ از قالب HTML انجام می‌شود.</p>
                )}
              </div>
            )}
          </div>

          {kind === 'HTML' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-2xs font-black text-slate-700">بدنهٔ قالب (HTML با placeholder)</span>
                <button onClick={() => setShowPreview((s) => !s)} className="text-2xs font-bold text-indigo-700 underline">
                  {showPreview ? 'بستن پیش‌نمایش' : 'نمایش پیش‌نمایش'}
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2 mb-2 print:hidden">
                <label className="flex flex-col gap-0.5 text-2xs font-bold text-slate-700">فونت سند
                  <select value={docStyle.font} onChange={e => setDocStyleInTemplate({ ...docStyle, font: e.target.value })} className="border border-slate-300 rounded min-h-[36px] px-2 py-1 text-2xs" dir="ltr">
                    <option value="Vazirmatn, Tahoma, sans-serif">Vazirmatn / Tahoma</option>
                    <option value="IRANSans, Tahoma, sans-serif">IRANSans</option>
                    <option value="Nazanin, Tahoma, sans-serif">Nazanin</option>
                    <option value="Tahoma, sans-serif">Tahoma</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-2xs font-bold text-slate-700">اندازهٔ پایه (pt)
                  <input type="number" min={6} max={24} step={0.5} value={docStyle.size} onChange={e => setDocStyleInTemplate({ ...docStyle, size: Number(e.target.value) })} className="w-20 border border-slate-300 rounded min-h-[36px] px-2 py-1 text-2xs" dir="ltr" />
                </label>
                <label className="flex flex-col gap-0.5 text-2xs font-bold text-slate-700">ارتفاع خط
                  <input type="number" min={1} max={3} step={0.1} value={docStyle.lh} onChange={e => setDocStyleInTemplate({ ...docStyle, lh: Number(e.target.value) })} className="w-20 border border-slate-300 rounded min-h-[36px] px-2 py-1 text-2xs" dir="ltr" />
                </label>
                <span className="text-3xs text-slate-500 pb-1.5">بلوک فونت خودکار در قالب ذخیره و در چاپ اعمال می‌شود</span>
              </div>
              <textarea ref={taRef} value={template} onChange={(e) => setTemplate(e.target.value)} spellCheck={false} dir="ltr"
                className="w-full h-72 border border-slate-200 rounded-lg p-2 font-mono text-2xs leading-5" />
            </div>
          )}

          <div className="border border-slate-200 rounded-lg p-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-2xs font-black text-slate-700">کتابخانهٔ فیلدها — دسته به دسته</div>
              <div className="text-3xs text-slate-500 font-bold">
                {kind === 'HTML' ? 'کلیک = درج در محل نشانگر' : 'کلیک = کپی برای Paste در Word'}
              </div>
            </div>

            <div className="flex flex-wrap gap-1">
              <button onClick={() => setFieldGroup('ALL')}
                className={`min-h-[36px] px-2 py-1 rounded-lg text-3xs font-black border ${fieldGroup === 'ALL' ? 'bg-indigo-800 text-white border-indigo-900' : 'bg-white text-slate-600 border-slate-200'}`}>
                همه
              </button>
              {DOC_PLACEHOLDER_GROUPS.map((g) => (
                <button key={g} onClick={() => setFieldGroup(g)}
                  className={`min-h-[36px] px-2 py-1 rounded-lg text-3xs font-black border ${fieldGroup === g ? 'bg-indigo-800 text-white border-indigo-900' : 'bg-white text-slate-600 border-slate-200'}`}>
                  {g}
                </button>
              ))}
            </div>

            <input value={fieldQuery} onChange={(e) => setFieldQuery(e.target.value)}
              placeholder="جستجوی فیلد (نام فارسی یا کلید…)"
              className="w-full border border-slate-200 rounded-lg min-h-[36px] px-3 py-1.5 text-2xs" />

            <div className="max-h-56 overflow-y-auto space-y-2 pl-1">
              {visibleGroups.map((g) => (
                <div key={g.group}>
                  <div className="text-3xs font-black text-indigo-800 mb-1">{g.group}</div>
                  <div className="flex flex-wrap gap-1">
                    {g.items.map((p) => (
                      <button key={p.key} onClick={() => void insertField(p)} title={p.note ?? p.label}
                        className="min-h-[36px] px-2 py-1 rounded border border-slate-200 bg-slate-50 text-3xs font-bold text-slate-700 hover:bg-indigo-50 hover:border-indigo-300">
                        <span>{p.label}</span>
                        <span dir="ltr" className="mr-1 font-mono text-slate-400">{placeholderToken(p.key, kind)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {!visibleGroups.length && (
                <p className="text-3xs text-slate-400 font-bold">هیچ فیلدی با این دسته/جستجو مطابقت ندارد.</p>
              )}
            </div>

            <p className="text-3xs text-slate-500 leading-5">
              {kind === 'HTML'
                ? 'فیلد در محل نشانگر متن درج میشود؛ نشانگر را اول داخل بدنهٔ قالب بگذارید.'
                : 'در قالب ورد فیلد کپی میشود؛ در Word محل دلخواه را انتخاب و Paste کنید. QR را با {{%qr}} هرجا بگذارید همانجا چاپ میشود.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button disabled={pending} onClick={save}
              className="min-h-[36px] px-4 py-1.5 rounded-lg bg-indigo-800 text-white text-xs font-black disabled:opacity-50">ذخیرهٔ قالب</button>
            <button disabled={pending} onClick={reset}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-200 text-xs font-black disabled:opacity-50">بازگردانی پیش‌فرض</button>
            <button disabled={pending || current?.isDefault} onClick={toggle}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-100 text-amber-900 text-xs font-black disabled:opacity-50">
              {isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'}
            </button>
          </div>
        </div>

        <div className="card p-3 sm:p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-2xs font-black text-slate-700">پیش‌نمایش با دادهٔ نمونه</span>
            <span className="text-3xs text-slate-500 font-bold">همان رندررِ چاپ</span>
          </div>
          {kind === 'DOCX' ? (
            <div className="text-2xs text-slate-600 leading-6 border border-dashed border-slate-300 rounded-lg p-3">
              در حالت ورد، پیش‌نمایش HTML معنا ندارد. «قالب نمونه Word» را دانلود، در Word ویرایش و آپلود کنید؛
              سپس از صفحهٔ چاپ سند، «خروجی آزمایشی» را ببینید.
            </div>
          ) : showPreview ? (
            <>
            <div className="flex flex-wrap gap-2 mb-2 print:hidden">
              <button type="button" onClick={() => { const doc = iframeRef.current?.contentDocument; if (doc?.body) { doc.body.contentEditable = directEdit ? 'false' : 'true'; setDirectEdit(!directEdit); } }} className={`min-h-[36px] px-2.5 py-1 rounded-lg text-2xs font-black border ${directEdit ? 'bg-amber-600 text-white border-amber-700' : 'bg-white text-indigo-700 border-indigo-300 hover:bg-indigo-50'}`}>
                {directEdit ? <><span aria-hidden="true">{"✏️"}</span>{" حالت ویرایش فعال — متن را در پیش‌نمایش تغییر دهید"}</> : <><span aria-hidden="true">{"✏️"}</span>{" ویرایش مستقیم پیش‌نمایش"}</>}
              </button>
              {directEdit && (
                <button type="button" onClick={applyDirectEdit} className="min-h-[36px] px-2.5 py-1 rounded-lg text-2xs font-black bg-emerald-700 text-white hover:bg-emerald-800"><span aria-hidden="true">✅</span> انتقال ویرایش به قالب</button>
              )}
            </div>
            <iframe ref={iframeRef} title="پیش‌نمایش سند" srcDoc={previewHtml} className="w-full h-[520px] rounded-lg border border-slate-200 bg-slate-100" />
            </>
          ) : (
            <p className="text-2xs text-slate-400 font-bold">پیش‌نمایش بسته است.</p>
          )}
        </div>
      </div>
    </div>
  );
}
