import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Loader2, Search } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  getUserRoleAssignments,
  updateUserRoleValidity,
  type UserRoleValidityRole,
  type UserRoleValidityUser,
} from '@/lib/admin-modules6-api';

// ═══ اعتبار زمانی انتساب نقش‌ها — port of the permissions validity section ═══
// Jalali inputs (YYYY/MM/DD); empty = no limit. ADMIN-only (server-enforced).

const STATUS_BADGE: Record<string, string> = {
  'فعال': 'bg-emerald-600 text-white',
  'بدون محدودیت': 'bg-slate-500 text-white',
  'شروع‌نشده': 'bg-amber-200 text-amber-900',
  'منقضی': 'bg-rose-600 text-white',
};

// validFromJalali comes back in Persian digits; the input wants Latin digits.
const toLatin = (s: string) => s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

function RoleValidityRow({ user, role, onMsg }: {
  user: UserRoleValidityUser;
  role: UserRoleValidityRole;
  onMsg: (m: string) => void;
}) {
  const qc = useQueryClient();
  const [from, setFrom] = useState(role.validFrom ? toLatin(role.validFromJalali) : '');
  const [until, setUntil] = useState(role.validUntil ? toLatin(role.validUntilJalali) : '');
  const save = useMutation({
    mutationFn: () => updateUserRoleValidity(user.userId, role.roleId, from.trim() || null, until.trim() || null),
    onSuccess: () => {
      onMsg(`✅ بازهٔ اعتبار نقش «${role.roleTitle}» برای ${user.name} ذخیره شد.`);
      void qc.invalidateQueries({ queryKey: ['admin-role-assignments'] });
    },
    onError: (e: Error) => onMsg(`⛔ ${e.message}`),
  });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-[11px]">
      <span className="font-bold">{role.roleTitle}</span>
      <span className="font-mono text-[9px] text-muted-foreground" dir="ltr">{role.roleCode}</span>
      <Badge className={STATUS_BADGE[role.statusLabel] ?? 'bg-muted text-muted-foreground'}>{role.statusLabel}</Badge>
      <span className="text-muted-foreground">
        از {role.validFromJalali} تا {role.validUntilJalali}
      </span>
      <span className="flex items-center gap-1">
        <Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="شروع ۱۴۰۵/۰۱/۱۵"
          className="h-7 w-32 text-[11px]" dir="ltr" aria-label="تاریخ شروع اعتبار" />
        <Input value={until} onChange={(e) => setUntil(e.target.value)} placeholder="پایان ۱۴۰۵/۱۲/۲۹"
          className="h-7 w-32 text-[11px]" dir="ltr" aria-label="تاریخ پایان اعتبار" />
        <Button size="sm" variant="outline" className="h-7 text-[10px]" disabled={save.isPending}
          onClick={() => save.mutate()}>
          {save.isPending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
          ذخیرهٔ بازه
        </Button>
        {(from || until) ? (
          <Button size="sm" variant="ghost" className="h-7 text-[10px]"
            disabled={save.isPending}
            onClick={() => { setFrom(''); setUntil(''); }}>
            پاک کردن ورودی
          </Button>
        ) : null}
      </span>
    </div>
  );
}

export function RoleValiditySection() {
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin-role-assignments', applied],
    queryFn: () => getUserRoleAssignments(applied, 50),
    staleTime: 10_000,
  });

  return (
    <Card>
      <CardContent className="space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-black">
          <CalendarClock className="size-4" aria-hidden /> اعتبار زمانی نقش‌های کاربران
        </h2>
        <p className="text-[11px] text-muted-foreground">
          تاریخ‌ها شمسی‌اند (مثل ۱۴۰۵/۰۱/۱۵)؛ خالی گذاشتن هر طرف یعنی بدون محدودیت.
          شروع از ابتدای روز و پایان تا انتهای همان روز معتبر است و تغییر در ممیزی ثبت می‌شود.
        </p>
        {msg ? <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs font-bold">{msg}</div> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="جست‌وجو (نام، نام خانوادگی یا کد ملی دقیق)…" className="h-8 min-w-64 flex-1 text-[11px]"
            onKeyDown={(e) => { if (e.key === 'Enter') setApplied(search.trim()); }} />
          <Button size="sm" className="h-8 text-[11px]" onClick={() => setApplied(search.trim())}>
            <Search className="size-3.5" aria-hidden /> جست‌وجو
          </Button>
        </div>
        {q.isLoading ? <Skeleton className="h-32 w-full" /> : q.isError ? (
          <p className="text-xs text-muted-foreground">بارگذاری نقش‌های کاربران ناموفق بود.</p>
        ) : (q.data ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">کاربری با نقش یافت نشد.</p>
        ) : (
          <div className="space-y-3">
            {(q.data ?? []).map((u) => (
              <div key={u.userId} className="space-y-1.5">
                <p className="text-xs font-black">
                  {u.name}
                  {u.nationalCode ? <span className="mr-2 font-mono text-[10px] font-normal text-muted-foreground" dir="ltr">{faDigits(u.nationalCode)}</span> : null}
                </p>
                {u.roles.map((r) => (
                  <RoleValidityRow key={`${u.userId}-${r.roleId}-${r.validFrom ?? ''}-${r.validUntil ?? ''}`}
                    user={u} role={r} onMsg={setMsg} />
                ))}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
