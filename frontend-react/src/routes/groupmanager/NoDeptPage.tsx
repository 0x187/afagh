import { Link, useSearchParams } from 'react-router-dom';

import { Card, CardContent } from '@/components/ui/card';

// Port of afagh-next/src/app/group-manager/no-dept/page.tsx — the
// "dead end" page for the group-manager panel. Two distinct states land
// here and their messages must differ, otherwise the user does not know
// who to ask for what:
//   reason=no-staff -> no staff record at all.
//   (default)       -> staff record exists but is not linked to a department.
// The Go API returns the same `reason` values (httpapi/groupmanager.go),
// and GmLayout redirects here when it sees one.
export function GmNoDeptPage() {
  const [params] = useSearchParams();
  const noStaff = params.get('reason') === 'no-staff';

  return (
    <Card className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40">
      <CardContent className="space-y-3 p-6 text-amber-900 dark:text-amber-100">
        <p className="text-sm font-black">
          {noStaff ? 'پروندهٔ کارمندی شما ساخته نشده است' : 'پروندهٔ شما به گروه آموزشی وصل نیست'}
        </p>
        <p className="text-xs leading-7">
          {noStaff
            ? 'نقش «مدیر گروه» برای حساب شما فعال است، ولی هنوز پروندهٔ کارمندی (استاف) به این حساب وصل نشده؛ به همین دلیل معلوم نیست شما مدیر کدام گروه هستید.'
            : 'پروندهٔ کارمندی شما وجود دارد ولی گروه آموزشی آن خالی است؛ تا وقتی گروه مشخص نشود، فهرست دروس و ارائه‌ها قابل نمایش نیست.'}
        </p>
        <p className="text-xs leading-7">
          لطفاً از مدیر سامانه بخواهید در پنل «گروه‌های آموزشی و مدیران گروه» (
          <span className="font-mono text-[11px]">/admin/departments</span>) پروندهٔ شما را
          {noStaff ? ' بسازد و به گروه آموزشی وصل کند.' : ' به گروه آموزشی مربوطه وصل کند.'}
        </p>
        <div className="flex flex-wrap gap-2 pt-1 text-xs">
          <Link
            to="/"
            className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-bold text-amber-900 hover:bg-amber-100"
          >
            بازگشت به کارتابل من
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
