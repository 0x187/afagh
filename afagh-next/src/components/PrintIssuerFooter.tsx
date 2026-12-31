/**
 * فوتر «چاپ/صدور توسط …» — روی همهٔ فرم‌های چاپی.
 *
 * سندِ چاپی باید معلوم کند چه کسی آن را صادر کرده (درخواست کاربر). این کامپوننت
 * سروری است و فقط نمایش می‌دهد؛ داده از `getPrintIssuer()` می‌آید.
 *
 * در چاپ با رنگ مشکی و خط بالای نازک چاپ می‌شود تا روی کاغذ سیاه‌وسفید هم
 * خوانا باشد.
 */
export default function PrintIssuerFooter({
  issuer,
  className,
}: {
  issuer: { name?: string | null; role?: string | null } | null;
  className?: string;
}) {
  if (!issuer?.name) return null;
  return (
    <div
      className={
        className ??
        'mt-2 border-t border-slate-300 px-3 py-1 text-[12px] text-slate-600 print:text-black'
      }
    >
      چاپ/صدور توسط: <span className="font-bold">{issuer.name}</span>
      {issuer.role ? ` — ${issuer.role}` : ''} · سامانهٔ آفاق
    </div>
  );
}
