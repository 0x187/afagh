#!/usr/bin/env -S npx tsx --conditions=react-server
/**
 * بازسازی (backfill) پاسخ‌های قدیمی ارزشیابی دانشجو — G1.
 *
 * ردیف‌های قدیمی `evaluation_responses` فقط `offeringId` و `textAnswer`
 * (`key=value` یا `comment=...`) داشتند و ستون‌های ساختاریافته
 * (`periodId/questionId/selectedOptionId/universityId`) آن‌ها خالی بود؛ یعنی
 * گزارش‌های BI و پنل استاد آن‌ها را نمی‌دیدند. این ابزار همان ردیف‌ها را
 * درجا به ساختار استاندارد نگاشت می‌کند.
 *
 * پیش‌فرض: dry-run — هیچ ردیفی (حتی کاتالوگ فرم/سؤال) نوشته نمی‌شود.
 * با `--apply` به‌روزرسانی واقعی در تراکنش به‌ازای هر دانشگاه انجام می‌شود.
 *
 * اجرا روی سرور (بارگذاری env بدون چاپ مقادیر):
 *   set -a; . ./.env; set +a
 *   npx tsx --conditions=react-server scripts/backfill-legacy-evaluation.mts            # dry-run
 *   npx tsx --conditions=react-server scripts/backfill-legacy-evaluation.mts --apply
 *
 * گزینه‌ها:
 *   --apply          اجرای واقعی (پیش‌فرض: فقط گزارش)
 *   --limit <n>      حداکثر تعداد ردیف قدیمی برای بررسی در این اجرا
 *   --help           نمایش راهنما
 *
 * گزارش فقط شامل شمارش و شناسهٔ دانشگاه است؛ متن پاسخ/نظر (احتمال PII) هرگز
 * چاپ نمی‌شود.
 */
import { backfillLegacyEvaluationResponses } from '../src/lib/evaluation-response-server.ts';

function usage(): string {
  return [
    'Usage: npx tsx --conditions=react-server scripts/backfill-legacy-evaluation.mts [--apply] [--limit N]',
    '  --apply      write changes (default is read-only dry-run)',
    '  --limit N    inspect at most N legacy rows',
  ].join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let apply = false;
  let limit: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(usage());
      return;
    } else if (arg === '--limit' || arg.startsWith('--limit=')) {
      const raw = arg === '--limit' ? args[++i] : arg.slice('--limit='.length);
      const n = Number(raw);
      if (!Number.isSafeInteger(n) || n <= 0) {
        throw new Error('--limit must be a positive integer');
      }
      limit = n;
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }

  const report = await backfillLegacyEvaluationResponses({ apply, limit });
  console.log(JSON.stringify(report, null, 2));

  if ((report.reasons.TX_FAILED ?? 0) > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('legacy evaluation backfill failed:', (err as Error)?.message ?? err);
  process.exitCode = 1;
});
