-- مهاجرت ۰۱۴۴ — قفل مالی انتخاب واحد + پرداخت آنلاین
-- ستون «علیالحسابِ مقطع» برای سیاست ADVANCE_BY_DEGREE (src/lib/enrollment-payment-policy.ts).
-- مبلغ به ریال؛ NULL = علیالحسابی تعریف نشده (قفلِ علیالحساب اعمال نمی‌شود).
ALTER TABLE degree_level_configs
  ADD COLUMN IF NOT EXISTS "advanceAmount" numeric(12, 0);

COMMENT ON COLUMN degree_level_configs."advanceAmount" IS
  'مبلغ علیالحساب شهریه مقطع (ریال) — ملاک سیاست قفل مالی انتخاب واحد ADVANCE_BY_DEGREE';
