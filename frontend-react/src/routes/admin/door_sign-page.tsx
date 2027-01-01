// ═══ پوستر سردر کلاس — صفحهٔ وصل‌پذیر روی دادهٔ تختهٔ هفتگی ═══
// معادل ?print=door در Next: انتخاب کلاس + مدل الف/ب + جزئیات کارت +
// سیاه‌وسفید/کد درس/تعداد دانشجو، سپس چاپ از استودیو (برگهٔ ثابت A4 افقی).
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { DoorSignDetailSelect, DoorSignPoster, readDoorSignDetail, type DoorSignDetail } from '@/components/print/door_sign';
import { PrintStudioButton } from '@/components/print/print_studio';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getDoorSignRoomQr, getWeeklyBoard } from '@/lib/admin-api';

export function DoorSignPage() {
  const [roomId, setRoomId] = useState<number | null>(null);
  const [model, setModel] = useState<'A' | 'B'>('A');
  const [detail, setDetail] = useState<DoorSignDetail>(() => readDoorSignDetail());
  const [mono, setMono] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [printCount, setPrintCount] = useState(false);
  const q = useQuery({
    queryKey: ['admin-weekly-board', 'door-sign'],
    queryFn: () => getWeeklyBoard(),
    staleTime: 60_000,
  });

  const data = q.data;
  const room = useMemo(
    () => data?.rooms.find((r) => r.id === roomId) ?? data?.rooms[0] ?? null,
    [data, roomId],
  );
  const entries = useMemo(
    () => (data && room ? data.rows.filter((r) => r.roomId === room.id) : []),
    [data, room],
  );
  const buildingName = entries.find((r) => r.buildingName)?.buildingName ?? null;
  // QR تأیید حضور استاد — Go تولید می‌کند؛ خطا یعنی پوستر فقط با کپشن
  // (همان fallback آپ‌استریم هنگام خطای تولید QR).
  const qrQ = useQuery({
    queryKey: ['admin-door-sign-qr', room?.id],
    queryFn: () => getDoorSignRoomQr(room!.id),
    enabled: room != null,
    staleTime: 300_000,
    retry: false,
  });

  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (q.isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت برنامهٔ کلاس‌ها ناموفق بود.</CardContent></Card>;
  }

  const selectCls = 'mt-1 block rounded-xl border border-border bg-background px-3 py-2 text-sm';
  return (
    <div className="space-y-3">
      <Card className="print:hidden">
        <CardContent className="flex flex-wrap items-end gap-3 p-3">
          <label className="text-xs font-bold">کلاس
            <select className={selectCls} value={room?.id ?? ''}
              onChange={(e) => setRoomId(Number(e.target.value) || null)}>
              {data.rooms.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold">مدل چیدمان
            <select className={selectCls} value={model} onChange={(e) => setModel(e.target.value as 'A' | 'B')}>
              <option value="A">الف — روزها ستون</option>
              <option value="B">ب — روزها سطر</option>
            </select>
          </label>
          <DoorSignDetailSelect value={detail} onChange={setDetail} />
          <label className="flex min-h-[44px] items-center gap-1 text-xs font-bold">
            <input type="checkbox" checked={mono} onChange={(e) => setMono(e.target.checked)} /> سیاه‌وسفید
          </label>
          <label className="flex min-h-[44px] items-center gap-1 text-xs font-bold">
            <input type="checkbox" checked={showCode} onChange={(e) => setShowCode(e.target.checked)} /> کد درس
          </label>
          <label className="flex min-h-[44px] items-center gap-1 text-xs font-bold">
            <input type="checkbox" checked={printCount} onChange={(e) => setPrintCount(e.target.checked)} /> تعداد دانشجو
          </label>
          <span className="flex-1" />
          <PrintStudioButton selector=".ds-sheet" title="پوستر سردر کلاس" orientation="landscape" bw={mono} />
        </CardContent>
      </Card>
      {room ? (
        <div className="overflow-x-auto">
          <DoorSignPoster
            entries={entries}
            room={{ id: room.id, name: room.title, buildingName }}
            termTitle={data.term.title}
            model={model}
            detail={detail}
            mono={mono}
            showCode={showCode}
            printCount={printCount}
            startHour={data.hourFrom}
            endHour={data.hourTo}
            qrDataUrl={qrQ.data?.roomId === room.id ? qrQ.data.qrDataUrl || undefined : undefined}
          />
        </div>
      ) : (
        <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">کلاسی در برنامهٔ این ترم نیست.</CardContent></Card>
      )}
    </div>
  );
}
