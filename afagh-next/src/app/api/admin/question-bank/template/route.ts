import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { ALLOWED } from '@/lib/online-exam-access';
import { buildQuestionBankTemplate } from '@/lib/online-exam-template';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** قالب اکسل واردسازی بانک سؤال — یک شیت برای هر نوع سؤال، شامل تشریحی. */
export async function GET() {
  // requireRole در صورت عدم مجوز redirect می‌کند؛ نباید داخل try/catch باشد
  // وگرنه خطای هدایت بلعیده شده و به‌جای ریدایرکت، 403 گیج‌کننده برگردانده می‌شود.
  await requireRole(ALLOWED);
  let buf: Buffer;
  try {
    buf = buildQuestionBankTemplate();
  } catch {
    return NextResponse.json({ ok: false, error: 'ساخت فایل قالب ناموفق بود.' }, { status: 500 });
  }
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="online-exam-question-bank-template.xlsx"',
      'Cache-Control': 'no-store',
    },
  });
}
