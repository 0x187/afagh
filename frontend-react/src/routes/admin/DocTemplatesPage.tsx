import { openPrintStudio } from '@/lib/print-settings';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  docTemplateDocxUrl,
  getDocTemplates,
  getStudentDocPrint,
  resetDocTemplate,
  saveDocTemplate,
  studentDocDocxUrl,
  toggleDocTemplate,
  uploadDocxTemplate,
  type DocTemplateView,
  type DocTemplatesData,
} from '@/lib/edu-api';
import { PrintIssuerFooter } from '@/routes/admin/RemainingAdminPages';

// ═══ Document templates (0151) — port of admin/documents/templates +
// admin/documents/print/[kind]. Placeholder library / sample vars /
// renderer mirror lib/doc-template.ts so preview == print output. ═══

type QrSource = 'AUTO' | 'CUSTOM' | 'NONE';

const DOC_KIND_META: Record<string, { title: string; defaultQrTemplate: string }> = {
  ENROLLMENT_CERT: { title: 'گواهی اشتغال به تحصیل', defaultQrTemplate: '/verify-certificate/{{certificateNumber}}' },
  GRAD_TEMP: { title: 'گواهینامهٔ موقت پایان تحصیلات', defaultQrTemplate: '/verify-degree/{{verifyCode}}' },
  GRAD_DIPLOMA: { title: 'دانشنامهٔ رسمی', defaultQrTemplate: '/verify-degree/{{verifyCode}}' },
  GRAD_TRANSCRIPT: { title: 'ریزنمرات رسمی', defaultQrTemplate: '/verify-degree/{{verifyCode}}' },
};

const PLACEHOLDER_GROUPS = [
  'عمومی و سربرگ', 'هویت و ارتباط', 'اطلاعات تحصیلی', 'شماره و استعلام', 'QR و نشانی', 'تاریخ و امضا',
] as const;

type Placeholder = { key: string; label: string; note?: string; only?: 'STUDENT' | 'DEGREE'; group: string };

const PLACEHOLDERS: Placeholder[] = [
  { key: 'universityName', label: 'نام دانشگاه', group: 'عمومی و سربرگ' },
  { key: 'universityLogo', label: 'نشانی آرم دانشگاه', note: 'در src تصویر', group: 'عمومی و سربرگ' },
  { key: 'docTitle', label: 'عنوان سند', group: 'عمومی و سربرگ' },
  { key: 'fullName', label: 'نام و نام خانوادگی', group: 'هویت و ارتباط' },
  { key: 'nationalCodeMasked', label: 'کد ملی (ماسک‌شده)', group: 'هویت و ارتباط' },
  { key: 'studentCode', label: 'شمارهٔ دانشجویی', group: 'هویت و ارتباط' },
  { key: 'major', label: 'رشته', group: 'اطلاعات تحصیلی' },
  { key: 'degree', label: 'مقطع', group: 'اطلاعات تحصیلی' },
  { key: 'entryYear', label: 'سال ورود', group: 'اطلاعات تحصیلی' },
  { key: 'gpa', label: 'معدل', group: 'اطلاعات تحصیلی' },
  { key: 'passedUnits', label: 'واحد گذرانده', group: 'اطلاعات تحصیلی' },
  { key: 'termTitle', label: 'نیمسال جاری', only: 'STUDENT', group: 'اطلاعات تحصیلی' },
  { key: 'statusTitle', label: 'وضعیت تحصیلی', only: 'STUDENT', group: 'اطلاعات تحصیلی' },
  { key: 'certificateNumber', label: 'شمارهٔ گواهی', only: 'STUDENT', group: 'شماره و استعلام' },
  { key: 'serialNo', label: 'شمارهٔ سریال', only: 'DEGREE', group: 'شماره و استعلام' },
  { key: 'verifyCode', label: 'کد استعلام', only: 'DEGREE', group: 'شماره و استعلام' },
  { key: 'ministryCode', label: 'کد صحت وزارت علوم', only: 'DEGREE', group: 'شماره و استعلام' },
  { key: 'qr', label: 'تصویر QR', note: 'HTML: {{qr}} · Word: {{%qr}} — هرجا بگذارید همان‌جا چاپ می‌شود', group: 'QR و نشانی' },
  { key: 'qrUrl', label: 'نشانی داخل QR', group: 'QR و نشانی' },
  { key: 'verifyUrl', label: 'نشانی استعلام (متنی)', group: 'QR و نشانی' },
  { key: 'issuedAtJalali', label: 'تاریخ صدور (شمسی)', group: 'تاریخ و امضا' },
  { key: 'todayJalali', label: 'تاریخ امروز (شمسی)', group: 'تاریخ و امضا' },
  { key: 'signer1', label: 'امضاکنندهٔ ۱', group: 'تاریخ و امضا' },
  { key: 'signer2', label: 'امضاکنندهٔ ۲', group: 'تاریخ و امضا' },
  { key: 'signer3', label: 'امضاکنندهٔ ۳', group: 'تاریخ و امضا' },
];

function sampleDocVars(kind: string): Record<string, string> {
  return {
    universityName: 'دانشگاه آفاق', universityLogo: '',
    docTitle: DOC_KIND_META[kind]?.title ?? 'سند رسمی',
    fullName: 'نام و نام خانوادگی نمونه', nationalCodeMasked: '۰۰۱****۱۲۳',
    studentCode: '۴۰۱۲۳۴۵۶', major: 'مهندسی کامپیوتر', degree: 'کارشناسی پیوسته',
    entryYear: '۱۴۰۰', gpa: '۱۷٫۲۵', passedUnits: '۱۴۰',
    termTitle: 'نیمسال دوم ۱۴۰۵-۱۴۰۴', statusTitle: 'مشغول به تحصیل',
    certificateNumber: 'CERT-1405-0001', serialNo: 'AF-P2026-0001',
    verifyCode: 'A1B2C3D4E5F60718293A4B5C6D7E8F90', ministryCode: '۱۲۳۴۵۶۷۸۹',
    qrUrl: 'https://example.ac.ir/verify/0000', verifyUrl: 'https://example.ac.ir/verify/0000',
    issuedAtJalali: '۱۴۰۵/۰۹/۱۰', todayJalali: '۱۴۰۵/۰۹/۱۰',
    qr: '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:8px;color:#555;border:1px dashed #999">QR</div>',
    signer1: 'مدیر آموزش', signer2: 'معاون آموزشی', signer3: 'رئیس دانشگاه',
  };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function renderDocTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (whole, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return whole;
    return key === 'qr' ? vars[key] : escapeHtml(vars[key] ?? '');
  });
}

const placeholderToken = (key: string, kind: 'HTML' | 'DOCX') =>
  key === 'qr' && kind === 'DOCX' ? '{{%qr}}' : `{{${key}}}`;

const QR_HINT: Record<QrSource, string> = {
  AUTO: 'نشانی پیش‌فرض همین نوع سند (مثلاً استعلام دانشنامه با کد استعلام).',
  CUSTOM: 'نشانی دلخواه از ترکیب placeholder ها ساخته می‌شود.',
  NONE: 'هیچ QR چاپ نمی‌شود (جای {{qr}} خالی می‌ماند).',
};

type Msg = { kind: 'ok' | 'err'; text: string } | null;

export function AdminDocTemplatesPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['doc-templates'], queryFn: getDocTemplates, staleTime: 30_000,
  });
  const [views, setViews] = useState<DocTemplateView[]>([]);
  const [active, setActive] = useState('ENROLLMENT_CERT');
  const [msg, setMsg] = useState<Msg>(null);
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState('');
  const [kind, setKind] = useState<'HTML' | 'DOCX'>('HTML');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [ministry, setMinistry] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [qrSource, setQrSource] = useState<QrSource>('AUTO');
  const [qrUrlTemplate, setQrUrlTemplate] = useState('');
  const [showPreview, setShowPreview] = useState(true);
  const [docStyleDraft] = useState<Partial<{ font: string; size: number; lh: number }>>({});
  const [directEdit, setDirectEdit] = useState(false);
  const [fieldGroup, setFieldGroup] = useState<string>('ALL');
  const [fieldQuery, setFieldQuery] = useState('');
  const [docxInfo, setDocxInfo] = useState<{ name: string | null; size: number | null }>({ name: null, size: null });
  const [uploading, setUploading] = useState(false);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const seeded = useRef(false);

  const applyView = (v: DocTemplateView) => {
    setActive(v.kind);
    setTitle(v.def?.title ?? v.label);
    setTemplate(v.effectiveTemplate);
    setKind(v.effectiveKind);
    setOrientation(v.effectiveOrientation);
    setMinistry(v.requiresMinistryCode);
    setIsActive(v.def?.isActive ?? true);
    setQrSource(v.qrSource);
    setQrUrlTemplate(v.qrUrlTemplate);
    setDocxInfo({ name: v.def?.docxFileName ?? null, size: v.def?.docxSize ?? null });
  };

  useEffect(() => {
    if (data && !seeded.current) {
      seeded.current = true;
      setViews(data.views);
      if (data.views[0]) applyView(data.views[0]);
    }
  }, [data]);

  const current = views.find((v) => v.kind === active);
  const universityId = data?.universityId ?? null;
  const universityName = data?.universityName ?? '';

  const grouped = useMemo(() => {
    const source = current?.dataSource ?? 'DEGREE';
    const items = PLACEHOLDERS.filter((p) => !p.only || p.only === source);
    return PLACEHOLDER_GROUPS
      .map((group) => ({ group, items: items.filter((p) => p.group === group) }))
      .filter((g) => g.items.length > 0);
  }, [current?.dataSource]);

  const visibleGroups = useMemo(() => {
    const q = fieldQuery.trim().toLowerCase();
    return grouped
      .map((g) => ({
        ...g,
        items: g.items.filter((p) => !q || p.label.toLowerCase().includes(q)
          || p.key.toLowerCase().includes(q) || (p.note ?? '').toLowerCase().includes(q)),
      }))
      .filter((g) => (fieldGroup === 'ALL' || g.group === fieldGroup) && g.items.length > 0);
  }, [grouped, fieldGroup, fieldQuery]);

  const insertField = async (p: Placeholder) => {
    const token = placeholderToken(p.key, kind);
    if (kind === 'DOCX') {
      try {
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
    const tpl = qrSource === 'AUTO' ? (DOC_KIND_META[active]?.defaultQrTemplate ?? '') : qrUrlTemplate;
    if (!tpl) return '—';
    return renderDocTemplate(tpl, sampleDocVars(active));
  }, [qrSource, qrUrlTemplate, active]);

  const parsedDocStyle = useMemo(() => {
    const css = /data-doc-style>\s*\.doc-style\s*\{([^}]*)\}/.exec(template)?.[1] ?? '';
    const font = /font-family:\s*([^;]+);?/.exec(css)?.[1]?.trim() ?? 'Vazirmatn, Tahoma, sans-serif';
    const size = Number(/font-size:\s*([\d.]+)pt/.exec(css)?.[1] ?? '12');
    const lh = Number(/line-height:\s*([\d.]+)/.exec(css)?.[1] ?? '1.9');
    return {
      font,
      size: Number.isFinite(size) && size > 4 ? size : 12,
      lh: Number.isFinite(lh) && lh >= 1 ? lh : 1.9,
    };
  }, [template]);
  const docStyle = useMemo(() => ({ ...parsedDocStyle, ...docStyleDraft }), [parsedDocStyle, docStyleDraft]);

  const applyDocStyle = (tpl: string, st: { font: string; size: number; lh: number }): string => {
    const stripped = tpl.replace(/<style data-doc-style>[\s\S]*?<\/style>\s*/g, '');
    const block = `<style data-doc-style>\n.transcript-print-area, .doc-style-root { font-family: ${st.font}; font-size: ${st.size}pt; line-height: ${st.lh}; }\n</style>\n`;
    return block + stripped;
  };
  const setDocStyleInTemplate = (st: { font: string; size: number; lh: number }) =>
    setTemplate(applyDocStyle(template, st));

  const reverseMap = useMemo(() => {
    const vars = sampleDocVars(active);
    return Object.entries(vars)
      .filter(([, v]) => v.length > 0 && !v.includes('<'))
      .map(([k, v]) => [v, `{{${k}}}`] as [string, string])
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
    vars.qrUrl = qrExample.startsWith('http') ? qrExample
      : `https://example.ac.ir${qrExample.startsWith('/') ? '' : '/'}${qrExample}`;
    vars.verifyUrl = vars.qrUrl;
    const body = renderDocTemplate(template, vars);
    return `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8" />
      ${applyDocStyle('', docStyle)}<style>html,body{margin:0;padding:0;background:#e5e7eb}
        .sheet{background:#fff;width:190mm;min-height:277mm;margin:8px auto;padding:6mm;box-sizing:border-box;box-shadow:0 1px 8px rgba(0,0,0,.25)}
        @media (max-width:520px){ .sheet{width:100%;min-height:auto} }</style></head>
      <body><div class="sheet">${body}</div></body></html>`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template, title, universityName, active, qrExample, docStyle]);

  const onData = (d: DocTemplatesData) => {
    setViews(d.views);
    void qc.invalidateQueries({ queryKey: ['doc-templates'] });
  };
  const saveMut = useMutation({
    mutationFn: () => saveDocTemplate({
      kind: active, title, templateHtml: template, templateKind: kind,
      qrSource, qrUrlTemplate, orientation, requiresMinistryCode: ministry, isActive,
    }),
    onSuccess: (d) => { onData(d); setMsg({ kind: 'ok', text: 'قالب سند ذخیره شد.' }); },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });
  const resetMut = useMutation({
    mutationFn: () => resetDocTemplate(active),
    onSuccess: (d) => {
      onData(d);
      const v = d.views.find((x) => x.kind === active);
      if (v) applyView(v);
      setMsg({ kind: 'ok', text: 'قالب به پیش‌فرض سیستم بازگردانده شد.' });
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });
  const toggleMut = useMutation({
    mutationFn: () => toggleDocTemplate(active, !isActive),
    onSuccess: (d) => {
      onData(d);
      setMsg({ kind: 'ok', text: !isActive ? 'قالب فعال شد.' : 'قالب غیرفعال شد؛ چاپ به پیش‌فرض برمی‌گردد.' });
      setIsActive(!isActive);
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });
  const pending = saveMut.isPending || resetMut.isPending || toggleMut.isPending;

  const uploadDocx = async (file: File) => {
    setMsg(null);
    setUploading(true);
    try {
      const res = await uploadDocxTemplate(active, file);
      setKind('DOCX');
      setDocxInfo({ name: res.fileName ?? file.name, size: res.size ?? file.size });
      setMsg({ kind: 'ok', text: `فایل ورد ذخیره شد. فیلدها: ${(res.placeholders ?? []).join('، ') || '—'}` });
      const refreshed = await saveDocTemplate({
        kind: active, title, templateHtml: template, templateKind: 'DOCX',
        qrSource, qrUrlTemplate, orientation, requiresMinistryCode: ministry, isActive: true,
      });
      onData(refreshed);
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'بارگذاری فایل ورد ناموفق بود.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm font-bold">
        {(error as Error | null)?.message ?? 'خطا در بارگذاری قالب اسناد'}
      </CardContent></Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-900 to-violet-950 text-white">
        <CardContent className="flex flex-wrap items-start justify-between gap-2 p-5">
          <div>
            <h1 className="text-lg font-black">قالب اسناد — تعریف سراسری</h1>
            <p className="mt-1 max-w-3xl text-xs leading-6 text-indigo-100">
              برای هر نوع سند (گواهی اشتغال به تحصیل، گواهی موقت، دانشنامه، ریزنمرات) قالب مستقل تعریف کنید:
              متن و چیدمان در HTML یا فایل ورد (mail merge). محل QR را با {'{{qr}}'} (HTML) یا {'{{%qr}}'} (Word) هرجا بگذارید،
              منبع نشانی QR هم از همین‌جا انتخاب می‌شود.
              {universityId ? ` تعریف فعلی مخصوص «${universityName}» است.` : ' در حالت سراسری، تعریف برای همهٔ دانشگاه‌ها اعمال می‌شود.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/admin/documents/print/ENROLLMENT_CERT"
              className="rounded-lg border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-black hover:bg-white/25">
              🖨️ چاپ گواهی اشتغال به تحصیل
            </Link>
            <Link to="/admin/graduation"
              className="rounded-lg border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-black hover:bg-white/25">
              ← میز فارغ‌التحصیلی
            </Link>
          </div>
        </CardContent>
      </Card>

      {msg ? (
        <div className={`rounded-xl border p-3 text-xs font-bold ${msg.kind === 'ok'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>
          {msg.text}
          <button className="float-left text-slate-400" onClick={() => setMsg(null)}>✕</button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {views.map((v) => (
          <button key={v.kind} onClick={() => { applyView(v); setMsg(null); }}
            className={`rounded-xl border-2 bg-card p-3 text-right transition ${active === v.kind ? 'border-indigo-600' : 'border-transparent'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black">{v.label}</span>
              <Badge variant="secondary" className="text-[9px]">
                {v.isDefault ? 'پیش‌فرض' : v.def?.isActive ? 'سفارشی' : 'غیرفعال'}
              </Badge>
            </div>
            <p className="mt-1 text-[10px] leading-5 text-muted-foreground">{v.hint}</p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card><CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="text-[11px] font-bold text-muted-foreground">
              عنوان سند
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} className="mt-1 h-8 text-xs" />
            </label>
            <label className="text-[11px] font-bold text-muted-foreground">
              جهت کاغذ
              <select value={orientation} onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
                className="mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs font-bold">
                <option value="portrait">A4 عمودی</option>
                <option value="landscape">A4 افقی</option>
              </select>
            </label>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-2">
            <div className="text-[11px] font-black">منبع QR</div>
            <div className="flex flex-wrap gap-2">
              {(['AUTO', 'CUSTOM', 'NONE'] as const).map((s) => (
                <button key={s} onClick={() => setQrSource(s)}
                  className={`rounded-lg border px-3 py-1 text-[10px] font-black ${qrSource === s
                    ? 'border-indigo-900 bg-indigo-800 text-white' : 'border-border bg-card text-muted-foreground'}`}>
                  {s === 'AUTO' ? 'پیش‌فرض سند' : s === 'CUSTOM' ? 'نشانی سفارشی' : 'بدون QR'}
                </button>
              ))}
            </div>
            <p className="text-[10px] leading-5 text-muted-foreground">{QR_HINT[qrSource]}</p>
            {qrSource === 'CUSTOM' ? (
              <label className="block text-[11px] font-bold text-muted-foreground">
                الگوی نشانی QR
                <Input value={qrUrlTemplate} onChange={(e) => setQrUrlTemplate(e.target.value)} dir="ltr"
                  placeholder="/verify-degree/{{verifyCode}}" className="mt-1 h-8 font-mono text-xs" />
              </label>
            ) : null}
            <p className="text-[10px]">
              نمونهٔ نشانی: <span dir="ltr" className="break-all font-mono">{qrExample}</span>
            </p>
            <p className="text-[10px] leading-5 text-muted-foreground">
              محل چاپ QR را خودتان تعیین می‌کنید: در HTML تگ {'{{qr}}'} و در Word تگ {'{{%qr}}'} را هرجا بگذارید همان‌جا چاپ می‌شود.
            </p>
          </div>

          <div className="flex flex-wrap gap-3 text-[11px] font-bold">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={ministry} onChange={(e) => setMinistry(e.target.checked)} />
              الزام کد صحت وزارت علوم برای صدور
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              قالب فعال است
            </label>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-2">
            <div className="text-[11px] font-black">نوع قالب</div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setKind('HTML')}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-black ${kind === 'HTML'
                  ? 'border-indigo-900 bg-indigo-800 text-white' : 'border-border bg-card text-muted-foreground'}`}>
                HTML داخلی
              </button>
              <button onClick={() => setKind('DOCX')}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-black ${kind === 'DOCX'
                  ? 'border-indigo-900 bg-indigo-800 text-white' : 'border-border bg-card text-muted-foreground'}`}>
                فایل ورد — mail merge
              </button>
            </div>
            {kind === 'DOCX' ? (
              <div className="space-y-2 text-[11px]">
                <p className="leading-6 text-muted-foreground">
                  فایل .docx را در Word بسازید و فیلدها را {'{{fullName}}'} بنویسید یا از Insert → Field → MergeField استفاده کنید.
                  برای QR تگ {'{{%qr}}'} را هرجا لازم دارید بگذارید. سامانه همین فایل را با دادهٔ واقعی پر می‌کند.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input ref={fileRef} type="file" accept=".docx" disabled={uploading}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadDocx(f); }}
                    className="text-[11px]" />
                  <a href={docTemplateDocxUrl(active, 'sample')}
                    className="rounded bg-muted px-2 py-1 font-black">⬇️ قالب نمونه Word</a>
                  {docxInfo.name ? (
                    <a href={docTemplateDocxUrl(active, 'current')}
                      className="rounded bg-muted px-2 py-1 font-black">دانلود قالب فعلی</a>
                  ) : null}
                  {uploading ? <span className="font-bold text-indigo-700">در حال بارگذاری…</span> : null}
                </div>
                {docxInfo.name ? (
                  <p className="font-bold text-emerald-700">
                    فایل فعلی: {docxInfo.name} ({Math.round((docxInfo.size ?? 0) / 1024)} KB)
                  </p>
                ) : (
                  <p className="font-bold text-amber-700">هنوز فایل وردی آپلود نشده؛ تا آپلود، چاپ از قالب HTML انجام می‌شود.</p>
                )}
              </div>
            ) : null}
          </div>

          {kind === 'HTML' ? (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-black">بدنهٔ قالب (HTML با placeholder)</span>
                <button onClick={() => setShowPreview((s) => !s)} className="text-[11px] font-bold text-indigo-700 underline">
                  {showPreview ? 'بستن پیش‌نمایش' : 'نمایش پیش‌نمایش'}
                </button>
              </div>
              <div className="mb-2 flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-0.5 text-[11px] font-bold">فونت سند
                  <select value={docStyle.font}
                    onChange={(e) => setDocStyleInTemplate({ ...docStyle, font: e.target.value })}
                    className="rounded border border-input bg-transparent px-2 py-1 text-[11px]" dir="ltr">
                    <option value="Vazirmatn, Tahoma, sans-serif">Vazirmatn / Tahoma</option>
                    <option value="IRANSans, Tahoma, sans-serif">IRANSans</option>
                    <option value="Nazanin, Tahoma, sans-serif">Nazanin</option>
                    <option value="Tahoma, sans-serif">Tahoma</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-bold">اندازهٔ پایه (pt)
                  <input type="number" min={6} max={24} step={0.5} value={docStyle.size}
                    onChange={(e) => setDocStyleInTemplate({ ...docStyle, size: Number(e.target.value) })}
                    className="w-20 rounded border border-input bg-transparent px-2 py-1 text-[11px]" dir="ltr" />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-bold">ارتفاع خط
                  <input type="number" min={1} max={3} step={0.1} value={docStyle.lh}
                    onChange={(e) => setDocStyleInTemplate({ ...docStyle, lh: Number(e.target.value) })}
                    className="w-20 rounded border border-input bg-transparent px-2 py-1 text-[11px]" dir="ltr" />
                </label>
                <span className="pb-1.5 text-[10px] text-muted-foreground">بلوک فونت خودکار در قالب ذخیره و در چاپ اعمال می‌شود</span>
              </div>
              <textarea ref={taRef} value={template} onChange={(e) => setTemplate(e.target.value)}
                spellCheck={false} dir="ltr"
                className="h-72 w-full rounded-lg border border-input bg-transparent p-2 font-mono text-[10px] leading-5" />
            </div>
          ) : null}

          <div className="space-y-2 rounded-lg border border-border p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-black">کتابخانهٔ فیلدها — دسته به دسته</div>
              <div className="text-[10px] font-bold text-muted-foreground">
                {kind === 'HTML' ? 'کلیک = درج در محل نشانگر' : 'کلیک = کپی برای Paste در Word'}
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {['ALL', ...PLACEHOLDER_GROUPS].map((g) => (
                <button key={g} onClick={() => setFieldGroup(g)}
                  className={`rounded-lg border px-2 py-1 text-[10px] font-black ${fieldGroup === g
                    ? 'border-indigo-900 bg-indigo-800 text-white' : 'border-border bg-card text-muted-foreground'}`}>
                  {g === 'ALL' ? 'همه' : g}
                </button>
              ))}
            </div>
            <Input value={fieldQuery} onChange={(e) => setFieldQuery(e.target.value)}
              placeholder="جستجوی فیلد (نام فارسی یا کلید…)" className="h-8 text-[11px]" />
            <div className="max-h-56 space-y-2 overflow-y-auto pl-1">
              {visibleGroups.map((g) => (
                <div key={g.group}>
                  <div className="mb-1 text-[10px] font-black text-indigo-800 dark:text-indigo-300">{g.group}</div>
                  <div className="flex flex-wrap gap-1">
                    {g.items.map((p) => (
                      <button key={p.key} onClick={() => void insertField(p)} title={p.note ?? p.label}
                        className="rounded border border-border bg-muted/50 px-2 py-1 text-[10px] font-bold hover:border-indigo-300 hover:bg-indigo-50">
                        <span>{p.label}</span>
                        <span dir="ltr" className="mr-1 font-mono text-muted-foreground">{placeholderToken(p.key, kind)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {visibleGroups.length === 0 ? (
                <p className="text-[10px] font-bold text-muted-foreground">هیچ فیلدی با این دسته/جستجو مطابقت ندارد.</p>
              ) : null}
            </div>
            <p className="text-[10px] leading-5 text-muted-foreground">
              {kind === 'HTML'
                ? 'فیلد در محل نشانگر متن درج میشود؛ نشانگر را اول داخل بدنهٔ قالب بگذارید.'
                : 'در قالب ورد فیلد کپی میشود؛ در Word محل دلخواه را انتخاب و Paste کنید. QR را با {{%qr}} هرجا بگذارید همانجا چاپ میشود.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" disabled={pending} onClick={() => saveMut.mutate()}>ذخیرهٔ قالب</Button>
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => resetMut.mutate()}>بازگردانی پیش‌فرض</Button>
            <Button size="sm" variant="outline" disabled={pending || current?.isDefault}
              onClick={() => toggleMut.mutate()}>
              {isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'}
            </Button>
          </div>
        </CardContent></Card>

        <Card><CardContent className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-black">پیش‌نمایش با دادهٔ نمونه</span>
            <span className="text-[10px] font-bold text-muted-foreground">همان رندررِ چاپ</span>
          </div>
          {kind === 'DOCX' ? (
            <div className="rounded-lg border border-dashed border-border p-3 text-[11px] leading-6 text-muted-foreground">
              در حالت ورد، پیش‌نمایش HTML معنا ندارد. «قالب نمونه Word» را دانلود، در Word ویرایش و آپلود کنید؛
              سپس از صفحهٔ چاپ سند، «خروجی آزمایشی» را ببینید.
            </div>
          ) : showPreview ? (
            <>
              <div className="mb-2 flex flex-wrap gap-2">
                <button type="button"
                  onClick={() => {
                    const doc = iframeRef.current?.contentDocument;
                    if (doc?.body) {
                      doc.body.contentEditable = directEdit ? 'false' : 'true';
                      setDirectEdit(!directEdit);
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-black ${directEdit
                    ? 'border-amber-700 bg-amber-600 text-white' : 'border-indigo-300 bg-card text-indigo-700'}`}>
                  {directEdit ? '✏️ حالت ویرایش فعال — متن را در پیش‌نمایش تغییر دهید' : '✏️ ویرایش مستقیم پیش‌نمایش'}
                </button>
                {directEdit ? (
                  <button type="button" onClick={applyDirectEdit}
                    className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-black text-white">
                    ✅ انتقال ویرایش به قالب
                  </button>
                ) : null}
              </div>
              <iframe ref={iframeRef} title="پیش‌نمایش سند" srcDoc={previewHtml}
                className="h-[520px] w-full rounded-lg border border-border bg-slate-100" />
            </>
          ) : (
            <p className="text-[11px] font-bold text-muted-foreground">پیش‌نمایش بسته است.</p>
          )}
        </CardContent></Card>
      </div>
    </div>
  );
}

// ── Student document print (admin/documents/print/:kind) ──

export function AdminDocPrintPage() {
  const { kind = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const studentId = searchParams.get('studentId');
  const studentCode = searchParams.get('studentCode');
  const [code, setCode] = useState(studentCode ?? '');
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['doc-print', kind, studentId, studentCode],
    queryFn: () => getStudentDocPrint(kind, studentId, studentCode),
    staleTime: 30_000,
  });

  if (!DOC_KIND_META[kind]) {
    return (
      <Card><CardContent className="py-8 text-center text-sm font-bold">نوع سند نامعتبر است.</CardContent></Card>
    );
  }
  if (data && data.dataSource !== 'STUDENT') {
    return <Navigate to="/admin/graduation" replace />;
  }
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (isError || !data) {
    return (
      <Card><CardContent className="bg-rose-50 py-4 text-xs font-bold text-rose-800">
        {(error as Error | null)?.message ?? 'ساخت سند ناموفق بود.'}
      </CardContent></Card>
    );
  }

  const vars = data.vars ?? {};
  const width = data.orientation === 'landscape' ? '297mm' : '210mm';

  return (
    <div className="space-y-3">
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div>
          <h1 className="text-sm font-black">{data.title}</h1>
          <p className="mt-0.5 text-[11px] font-bold text-muted-foreground">{data.hint}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/documents/templates" className="rounded-lg bg-muted px-3 py-2 text-xs font-black">قالب اسناد</Link>
          <Link to="/admin/graduation" className="rounded-lg bg-muted px-3 py-2 text-xs font-black">← بازگشت</Link>
        </div>
      </CardContent></Card>

      {data.studentId <= 0 ? (
        <Card><CardContent className="space-y-2 p-4">
          <h2 className="text-xs font-black">دانشجو را انتخاب کنید</h2>
          <p className="text-[11px] leading-6 text-muted-foreground">
            با شمارهٔ دانشجویی جست‌وجو کنید؛ سند با دادهٔ همین دانشجو و قالب تعریف‌شده ساخته می‌شود.
            {data.notFound ? ' دانشجویی با این شماره در دانشگاه فعال یافت نشد.' : ''}
          </p>
          <form className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => { e.preventDefault(); setSearchParams({ studentCode: code }); }}>
            <label className="text-[11px] font-bold text-muted-foreground">
              شمارهٔ دانشجویی
              <Input value={code} onChange={(e) => setCode(e.target.value)}
                placeholder="مثلاً ۴۰۱۲۳۴۵۶" className="mt-1 block h-8 w-48 text-xs" />
            </label>
            <Button size="sm" type="submit">جست‌وجو و چاپ</Button>
          </form>
        </CardContent></Card>
      ) : (
        <>
          <Card><CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="text-[11px] font-bold text-muted-foreground">
              {vars.fullName} — {vars.studentCode} · {vars.major} · {vars.termTitle}
              <span className="text-muted-foreground/70">
                {' '}· قالب: {data.isDocx ? 'ورد' : data.source === 'DEFAULT' ? 'پیش‌فرض' : 'تعریف‌شده'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {data.isDocx ? (
                <>
                  <a href={studentDocDocxUrl(kind, data.studentId)}
                    className="rounded-lg bg-indigo-800 px-4 py-2 text-xs font-black text-white">⬇️ دانلود Word</a>
                  <a href={studentDocDocxUrl(kind, data.studentId, true)}
                    className="rounded-lg bg-muted px-3 py-2 text-xs font-black">خروجی آزمایشی</a>
                </>
              ) : (
                <Button size="sm" onClick={() => openPrintStudio()}>🖨️ چاپ سند</Button>
              )}
              {data.qrUrl ? (
                <a href={data.qrUrl} target="_blank" rel="noreferrer"
                  className="rounded-lg bg-muted px-3 py-2 text-xs font-black">استعلام</a>
              ) : null}
            </div>
          </CardContent></Card>

          {data.isDocx ? (
            <Card><CardContent className="p-4 text-[11px] leading-6 text-muted-foreground">
              قالب این سند فایل ورد است؛ با «دانلود Word» فایل پرشده را بگیرید و از Word چاپ/PDF بگیرید.
            </CardContent></Card>
          ) : (
            <div className="transcript-print-area mx-auto bg-white shadow" style={{ width, maxWidth: '100%' }}>
              <div dangerouslySetInnerHTML={{ __html: data.html }} />
              <PrintIssuerFooter issuer={data.issuer} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
