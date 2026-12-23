// ═══ Wave D communications — shared UI bits ═══
import type { ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { faDigits } from '@/lib/fa';

export const selectCls =
  'mt-1 h-8 w-full rounded-lg border border-input bg-transparent px-2 text-xs dark:bg-slate-900';
export const textareaCls =
  'mt-1 w-full rounded-lg border border-input bg-transparent px-2 py-1.5 text-xs';

export function PageHead({ title, hint }: { title: string; hint?: string }) {
  return (
    <Card className="border-0 bg-gradient-to-l from-slate-800 via-indigo-900 to-slate-900 text-white">
      <CardContent className="p-5">
        <h1 className="text-base font-black">{title}</h1>
        {hint ? <p className="mt-0.5 text-xs text-indigo-100">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

export function Msg({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-2 text-xs shadow-xs">{text}</div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <Label className="text-[11px]">{label}</Label>
      {children}
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return <p className="py-6 text-center text-xs text-muted-foreground">{text}</p>;
}

export function StatusBadge({ label, tone }: { label: string; tone?: 'ok' | 'warn' | 'bad' | 'muted' }) {
  const cls = {
    ok: 'border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
    warn: 'border-transparent bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
    bad: 'border-transparent bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
    muted: 'border-transparent bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  }[tone ?? 'muted'];
  return <Badge className={cls}>{label}</Badge>;
}

/** ISO timestamp → Persian-digit display (date + time). */
export function faDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return faDigits(value.slice(0, 16).replace('T', ' ').replace(/-/g, '/'));
}

/** ISO timestamp → datetime-local input value. */
export function toLocalInput(value: string | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AUDIENCE_FA: Record<string, string> = {
  ALL: 'همه', STUDENT: 'دانشجویان', PROFESSOR: 'اساتید', USER: 'کاربر مشخص',
};
