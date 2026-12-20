import { requireRole } from '@/lib/auth';
import { getMinistryAdapterStatus } from '@/lib/ministry-adapter';

export const dynamic = 'force-dynamic';

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-gray-100 py-3 last:border-b-0">
      <dt className="text-sm text-gray-600">{label}</dt>
      <dd className="text-sm font-medium text-gray-900 text-left">{value}</dd>
    </div>
  );
}

export default async function MinistryStatusPage() {
  await requireRole(['ADMIN']);
  const status = getMinistryAdapterStatus();

  return (
    <div className="space-y-6 p-6" dir="rtl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">وضعیت استعلام وزارت</h1>
        <p className="mt-2 text-sm text-gray-600">
          این بخش فقط وضعیت پیکربندی آداپتر استعلام وزارت را نمایش می‌دهد. در این نسخه هیچ
          استعلام واقعی انجام نمی‌شود و هیچ داده‌ای ذخیره یا ارسال نمی‌گردد.
        </p>
      </div>

      <div className="max-w-2xl rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-gray-900">پیکربندی</h2>
          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
              status.enabled
                ? 'bg-amber-100 text-amber-800'
                : 'bg-gray-100 text-gray-700'
            }`}
          >
            {status.enabled ? 'پیکربندی‌شده' : 'غیرفعال'}
          </span>
        </div>

        <dl>
          <StatusRow label="وضعیت" value={status.label} />
          <StatusRow label="جزئیات" value={status.reasonLabel} />
          <StatusRow
            label="آدرس سرویس (MINISTRY_API_BASE)"
            value={status.basePresent ? 'تعریف شده' : 'تعریف نشده'}
          />
          <StatusRow
            label="کلید دسترسی (MINISTRY_API_KEY)"
            value={status.keyPresent ? 'تعریف شده' : 'تعریف نشده'}
          />
        </dl>
      </div>

      <div className="max-w-2xl rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">محدودیت ایمنی</p>
        <ul className="mt-2 list-disc space-y-1 pr-5">
          <li>بدون مجوز/قرارداد و بدون endpoint واقعی، این آداپتر غیرفعال می‌ماند.</li>
          <li>فقط با تعیین متغیرهای محیطی مجاز فعال می‌شود؛ هیچ کلید یا آدرسی در این صفحه نمایش داده نمی‌شود.</li>
          <li>در حالت غیرفعال هیچ درخواست شبکه‌ای ارسال نمی‌شود و هیچ داده‌ای ذخیره نمی‌گردد.</li>
          <li>این صفحه دکمهٔ فعال‌سازی یا اجرای استعلام ندارد.</li>
        </ul>
      </div>
    </div>
  );
}
