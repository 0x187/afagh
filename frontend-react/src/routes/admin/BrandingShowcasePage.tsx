// ═══ ویترین ورود + برندینگ/لوگو/اتصال ثمین دانشگاه‌ها (خوشه ۷) ═══
// Port of admin/login-showcase/LoginShowcaseClient (3 tabs: notices, slides,
// brands) merged with admin/universities brand editor + logo cell + Samin
// connection form. Replaces the simplified SmallAdminPages showcase section
// once wired (see wiring note); backend scope checks reject out-of-scope
// edits even if a global row is visible here.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  BRAND_FIELDS, UNI_THEMES, deleteUniversityLogo, getShowcaseFull, getUniversityBranding,
  removeShowcaseNotice, removeShowcaseSlide, resetUniversityBrand, saveSaminConnection,
  saveShowcaseNotice, saveShowcaseSlide, saveUniversityBrand, uploadSlideImage,
  uploadUniversityLogo,
  type ShowcaseNotice, type ShowcaseSlide, type ShowcaseUniversity, type UniTheme,
} from '@/lib/branding_showcase-api';

const KINDS: Record<string, string> = {
  info: 'ℹ️ معمولی', warning: '⚠️ هشدار', important: '📢 مهم',
};

type NoticeDraft = Omit<ShowcaseNotice, 'id'> & { id?: number };
type SlideDraft = Omit<ShowcaseSlide, 'id'> & { id?: number };

export function BrandingShowcasePage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'notices' | 'slides' | 'brands'>('notices');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [editN, setEditN] = useState<NoticeDraft | null>(null);
  const [editS, setEditS] = useState<SlideDraft | null>(null);
  const q = useQuery({ queryKey: ['login-showcase-full'], queryFn: getShowcaseFull, staleTime: 15_000 });

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg('');
    try {
      await fn();
      setMsg(`✅ ${ok}`);
      setEditN(null); setEditS(null);
      await qc.invalidateQueries({ queryKey: ['login-showcase-full'] });
      await qc.invalidateQueries({ queryKey: ['login-showcase'] });
    } catch (e) {
      setMsg(`⛔ ${e instanceof Error ? e.message : 'عملیات انجام نشد.'}`);
    } finally { setBusy(false); }
  }

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError || !q.data) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت ویترین ناموفق بود.</CardContent></Card>;
  }
  const { notices, slides, universities } = q.data;
  const uniName = (id: number | null) =>
    id == null ? 'سراسری (همه)' : universities.find((u) => u.id === id)?.title ?? `دانشگاه ${faDigits(id)}`;
  const uniOptions = (
    <>
      <option value="">سراسری (همه دانشگاه‌ها)</option>
      {universities.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
    </>
  );
  const selectCls = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm';

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-black">🖼️ ویترین صفحه ورود و برندینگ دانشگاه‌ها</h1>
      {msg ? <p className="rounded-lg border border-border bg-muted/30 p-2 text-xs font-bold">{msg}</p> : null}
      <div className="flex flex-wrap gap-2">
        {([['notices', '📢 اطلاعیه‌ها'], ['slides', '🖼️ اسلایدها'], ['brands', '🏛️ ارم، برندینگ و اتصال ثمین']] as const).map(([k, label]) => (
          <Button key={k} size="sm" variant={tab === k ? 'default' : 'outline'} onClick={() => setTab(k)}>{label}</Button>
        ))}
      </div>

      {tab === 'notices' && (
        <div className="space-y-3">
          <Button size="sm" disabled={busy} onClick={() => setEditN({ title: '', body: '', kind: 'info', universityId: null, isActive: true, sortOrder: notices.length })}>
            ＋ اطلاعیه جدید
          </Button>
          {editN && (
            <Card><CardContent className="space-y-3 pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold">عنوان
                  <Input value={editN.title} onChange={(e) => setEditN({ ...editN, title: e.target.value })} placeholder="مثلاً: شروع انتخاب واحد ترم بهار" />
                </label>
                <label className="text-xs font-bold">نوع
                  <select className={selectCls} value={editN.kind} onChange={(e) => setEditN({ ...editN, kind: e.target.value })}>
                    <option value="info">ℹ️ معمولی</option>
                    <option value="warning">⚠️ هشدار</option>
                    <option value="important">📢 مهم (بالای فرم ورود)</option>
                  </select>
                </label>
                <label className="text-xs font-bold">دانشگاه
                  <select className={selectCls} value={editN.universityId ?? ''} onChange={(e) => setEditN({ ...editN, universityId: e.target.value ? Number(e.target.value) : null })}>
                    {uniOptions}
                  </select>
                </label>
                <label className="text-xs font-bold">ترتیب نمایش
                  <Input type="number" value={editN.sortOrder} onChange={(e) => setEditN({ ...editN, sortOrder: Number(e.target.value) || 0 })} />
                </label>
              </div>
              <label className="block text-xs font-bold">متن
                <textarea className="min-h-20 w-full rounded-md border border-border bg-background p-2 text-sm" value={editN.body}
                  onChange={(e) => setEditN({ ...editN, body: e.target.value })} placeholder="متن اطلاعیه…" />
              </label>
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={editN.isActive} onChange={(e) => setEditN({ ...editN, isActive: e.target.checked })} />
                فعال و قابل نمایش در صفحه ورود
              </label>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy || !editN.title.trim()} onClick={() => void run(() => saveShowcaseNotice(editN), 'اطلاعیه ذخیره شد.')}>💾 ذخیره</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditN(null)}>انصراف</Button>
              </div>
            </CardContent></Card>
          )}
          {notices.map((n) => (
            <Card key={n.id}><CardContent className="flex flex-wrap items-start justify-between gap-2 pt-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold">
                  {n.title}
                  <Badge variant="secondary">{KINDS[n.kind] ?? n.kind}</Badge>
                  {!n.isActive && <Badge variant="outline">غیرفعال</Badge>}
                </p>
                <p className="mt-1 text-xs leading-6 text-muted-foreground">{n.body || '—'}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">{uniName(n.universityId)} · ترتیب {faDigits(n.sortOrder)}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditN({ ...n })}>ویرایش</Button>
                <Button size="sm" variant="destructive" disabled={busy}
                  onClick={() => { if (window.confirm('این اطلاعیه حذف شود؟')) void run(() => removeShowcaseNotice(n.id), 'حذف شد.'); }}>حذف</Button>
              </div>
            </CardContent></Card>
          ))}
          {!notices.length && <p className="text-xs text-muted-foreground">هنوز اطلاعیه‌ای ثبت نشده است.</p>}
        </div>
      )}

      {tab === 'slides' && (
        <div className="space-y-3">
          <Button size="sm" disabled={busy} onClick={() => setEditS({ title: '', subtitle: '', imageUrl: '', linkUrl: '', universityId: null, isActive: true, sortOrder: slides.length })}>
            ＋ اسلاید جدید
          </Button>
          {editS && (
            <Card><CardContent className="space-y-3 pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold">عنوان
                  <Input value={editS.title} onChange={(e) => setEditS({ ...editS, title: e.target.value })} placeholder="مثلاً: انتخاب واحد ترم بهار" />
                </label>
                <label className="text-xs font-bold">زیرعنوان
                  <Input value={editS.subtitle} onChange={(e) => setEditS({ ...editS, subtitle: e.target.value })} placeholder="توضیح کوتاه…" />
                </label>
                <label className="text-xs font-bold">دانشگاه
                  <select className={selectCls} value={editS.universityId ?? ''} onChange={(e) => setEditS({ ...editS, universityId: e.target.value ? Number(e.target.value) : null })}>
                    {uniOptions}
                  </select>
                </label>
                <label className="text-xs font-bold">ترتیب نمایش
                  <Input type="number" value={editS.sortOrder} onChange={(e) => setEditS({ ...editS, sortOrder: Number(e.target.value) || 0 })} />
                </label>
                <div className="sm:col-span-2">
                  <span className="text-xs font-bold">تصویر (آپلود یا نشانی اینترنتی — خالی = پس‌زمینه گرادیانی)</span>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Input className="min-w-52 flex-1" dir="ltr" value={editS.imageUrl}
                      onChange={(e) => setEditS({ ...editS, imageUrl: e.target.value })} placeholder="https://… یا /uploads/…" />
                    <label className="cursor-pointer rounded-md bg-muted px-3 py-2 text-xs font-bold hover:bg-muted/70">
                      📤 آپلود تصویر
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void run(async () => {
                            const url = await uploadSlideImage(f);
                            setEditS((s) => (s ? { ...s, imageUrl: url } : s));
                          }, 'تصویر بارگذاری شد.');
                        }} />
                    </label>
                  </div>
                  {editS.imageUrl ? <img src={editS.imageUrl} alt="" className="mt-2 h-28 w-full rounded-xl border object-cover" /> : null}
                </div>
                <label className="text-xs font-bold sm:col-span-2">پیوند کلیک (اختیاری — مثلاً /help?tab=student)
                  <Input dir="ltr" value={editS.linkUrl} onChange={(e) => setEditS({ ...editS, linkUrl: e.target.value })} placeholder="/help?tab=student" />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" checked={editS.isActive} onChange={(e) => setEditS({ ...editS, isActive: e.target.checked })} />
                فعال و قابل نمایش در صفحه ورود
              </label>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy || !editS.title.trim()} onClick={() => void run(() => saveShowcaseSlide(editS), 'اسلاید ذخیره شد.')}>💾 ذخیره</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditS(null)}>انصراف</Button>
              </div>
            </CardContent></Card>
          )}
          {slides.map((s) => (
            <Card key={s.id}><CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
              <div className="flex min-w-0 items-center gap-3">
                {s.imageUrl
                  ? <img src={s.imageUrl} alt="" className="h-14 w-24 shrink-0 rounded-lg border object-cover" />
                  : <div className="flex h-14 w-24 shrink-0 items-center justify-center rounded-lg bg-gradient-to-l from-emerald-700 to-teal-900 text-lg text-white">🖼️</div>}
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold">{s.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{s.subtitle || '—'}</p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">{uniName(s.universityId)} · ترتیب {faDigits(s.sortOrder)}{!s.isActive && ' · غیرفعال'}</p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditS({ ...s })}>ویرایش</Button>
                <Button size="sm" variant="destructive" disabled={busy}
                  onClick={() => { if (window.confirm('این اسلاید حذف شود؟')) void run(() => removeShowcaseSlide(s.id), 'حذف شد.'); }}>حذف</Button>
              </div>
            </CardContent></Card>
          ))}
          {!slides.length && <p className="text-xs text-muted-foreground">هنوز اسلایدی ثبت نشده است.</p>}
        </div>
      )}

      {tab === 'brands' && (
        <div className="space-y-3">
          <p className="rounded-lg border border-border bg-muted/30 p-3 text-xs leading-6 text-muted-foreground">
            نام و ارم هر دانشگاه در بالای صفحه ورود نمایش داده می‌شود. اگر دانشگاهی ارم اختصاصی نداشته باشد،
            ارم سراسری تنظیمات (UNIVERSITY_LOGO) نشان داده می‌شود. برندینگ، تم رنگی هدر و ناوبری همان دانشگاه است
            و اتصال ثمین کلیدهای سازمان امور دانشجویان را به‌صورت رمزنگاری‌شده نگه می‌دارد.
          </p>
          {universities.map((u) => (
            <UniversityBrandCard key={u.id} uni={u} busy={busy} run={run} />
          ))}
          {!universities.length && <p className="text-xs text-muted-foreground">دانشگاهی در محدودهٔ دسترسی شما نیست.</p>}
        </div>
      )}
    </div>
  );
}

function UniversityBrandCard({ uni, busy, run }: {
  uni: ShowcaseUniversity;
  busy: boolean;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const [open, setOpen] = useState<'brand' | 'samin' | null>(null);
  const [draft, setDraft] = useState<UniTheme>(uni.brand);
  const [samin, setSamin] = useState({
    clientId: '', clientSecret: '', username: '', password: '',
    apiBaseUrl: 'https://apim.saorg.ir', authBaseUrl: 'https://apiauth.saorg.ir/oauth2/token',
  });
  const [saminLoaded, setSaminLoaded] = useState(false);

  async function openSamin() {
    setOpen(open === 'samin' ? null : 'samin');
    if (saminLoaded) return;
    try {
      const data = await getUniversityBranding(uni.id);
      const c = data.saminConnection;
      if (c) {
        setSamin((s) => ({
          ...s, clientId: c.clientId ?? '', username: c.username ?? '',
          apiBaseUrl: c.apiBaseUrl, authBaseUrl: c.authBaseUrl,
        }));
      }
      setSaminLoaded(true);
    } catch { /* فرم با پیش‌فرض‌ها باز می‌ماند؛ خطای ذخیره پیام می‌دهد */ }
  }

  return (
    <Card><CardContent className="space-y-3 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {uni.logoUrl
            ? <img src={uni.logoUrl} alt="" className="h-12 w-12 rounded-xl border bg-white object-contain p-1" />
            : <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-700 text-lg font-black text-white">آ</div>}
          <div>
            <p className="flex items-center gap-2 text-sm font-extrabold">
              <span className={`inline-block h-2.5 w-2.5 rounded-full ${uni.dot}`} aria-hidden />
              {uni.title}
              {uni.hasBrand && <Badge variant="secondary">برند اختصاصی</Badge>}
            </p>
            <p className="font-mono text-[10px] text-muted-foreground" dir="ltr">{uni.code}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="cursor-pointer rounded-md bg-muted px-3 py-1.5 text-xs font-bold hover:bg-muted/70">
            📤 {uni.logoUrl ? 'تعویض ارم' : 'آپلود ارم'}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void run(() => uploadUniversityLogo(uni.id, f), `ارم ${uni.code} ذخیره شد.`);
              }} />
          </label>
          {uni.logoUrl && (
            <Button size="sm" variant="destructive" disabled={busy}
              onClick={() => { if (window.confirm('ارم این دانشگاه حذف شود؟')) void run(() => deleteUniversityLogo(uni.id), 'ارم حذف شد.'); }}>
              حذف ارم
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => { setDraft(uni.brand); setOpen(open === 'brand' ? null : 'brand'); }}>برندینگ</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void openSamin()}>اتصال ثمین</Button>
        </div>
      </div>

      {open === 'brand' && (
        <div className="space-y-3 rounded-xl border border-fuchsia-300/60 p-3">
          <p className="text-[11px] leading-5 text-muted-foreground">
            تم از پیش‌فرض سخت‌کد شروع می‌شود؛ یک تم آماده انتخاب کنید یا کلاس‌های Tailwind را مستقیم ویرایش کنید.
          </p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(UNI_THEMES).map(([code, th]) => (
              <button key={code} type="button" onClick={() => setDraft(th)}
                className={`min-h-[36px] rounded border px-2 py-1 text-[11px] ${th.badge}`}>{code}</button>
            ))}
          </div>
          <div className={`rounded-xl p-3 ${draft.header}`}>
            <p className="text-xs text-white">پیش‌نمایش هدر (header)</p>
            <p className={`mt-1 text-[11px] ${draft.soft}`}>متن نرم (soft)</p>
          </div>
          <div className="grid gap-2">
            {BRAND_FIELDS.map((f) => (
              <label key={f.key} className="flex items-center gap-2 text-xs">
                <span className="w-44 shrink-0 text-muted-foreground">{f.label}</span>
                <Input dir="ltr" className="flex-1 font-mono text-[11px]" value={draft[f.key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void run(() => saveUniversityBrand(uni.id, draft), `برندینگ ${uni.code} ذخیره شد.`)}>ذخیره برندینگ</Button>
            {uni.hasBrand && (
              <Button size="sm" variant="outline" disabled={busy}
                onClick={() => void run(() => resetUniversityBrand(uni.id), `برندینگ ${uni.code} به پیش‌فرض برگشت.`)}>بازگشت به تم پیش‌فرض</Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(null)}>انصراف</Button>
          </div>
        </div>
      )}

      {open === 'samin' && (
        <div className="space-y-2 rounded-xl border border-emerald-300/60 p-3">
          <p className="text-[11px] leading-5 text-muted-foreground">
            رمزها رمزنگاری‌شده ذخیره می‌شوند؛ خالی‌گذاشتن رمز یعنی بدون تغییر. نشانی‌ها فقط میزبان‌های رسمی ثمین را می‌پذیرند.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input dir="ltr" placeholder="client_id" value={samin.clientId} onChange={(e) => setSamin({ ...samin, clientId: e.target.value })} />
            <Input dir="ltr" type="password" placeholder="client_secret (خالی = بدون تغییر)" value={samin.clientSecret} onChange={(e) => setSamin({ ...samin, clientSecret: e.target.value })} />
            <Input dir="ltr" placeholder="username" value={samin.username} onChange={(e) => setSamin({ ...samin, username: e.target.value })} />
            <Input dir="ltr" type="password" placeholder="password (خالی = بدون تغییر)" value={samin.password} onChange={(e) => setSamin({ ...samin, password: e.target.value })} />
            <Input dir="ltr" placeholder="https://apim.saorg.ir" value={samin.apiBaseUrl} onChange={(e) => setSamin({ ...samin, apiBaseUrl: e.target.value })} />
            <Input dir="ltr" placeholder="https://apiauth.saorg.ir/oauth2/token" value={samin.authBaseUrl} onChange={(e) => setSamin({ ...samin, authBaseUrl: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy}
              onClick={() => void run(async () => {
                await saveSaminConnection(uni.id, samin);
                setSamin((s) => ({ ...s, clientSecret: '', password: '' }));
              }, 'اتصال ثمین ذخیره شد (رمزها رمزنگاری شد).')}>ذخیره اتصال</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(null)}>انصراف</Button>
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}
