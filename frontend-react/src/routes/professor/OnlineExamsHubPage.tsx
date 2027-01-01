import { Link } from 'react-router-dom';

import { Card, CardContent } from '@/components/ui/card';

// ═══ هاب «آزمون آنلاین» کارتابل استاد — port of professor/online-exams
// (upstream 4b6eac8b): نقطهٔ ورود یک‌کلیکی به تعریف آزمون، بانک سوالات
// (درس‌محور)، فهرست آزمون‌های من و گزارش پایش. ═══

const CARDS = [
  {
    href: '/admin/online-exams#new-exam',
    title: 'تعریف آزمون جدید',
    desc: 'برای ارائهٔ درس ترم جاری آزمون بسازید؛ نوع، زمان و تنظیمات را در سازندهٔ آزمون کامل کنید.',
    cta: 'ساخت آزمون',
  },
  {
    href: '/admin/question-bank',
    title: 'بانک سوالات',
    desc: 'برای درس‌های خاص بانک سؤال بسازید و سؤال‌ها را داخل هر بانک مدیریت، تأیید یا وارد کنید.',
    cta: 'ورود به بانک سوالات',
  },
  {
    href: '/admin/online-exams#exams',
    title: 'آزمون‌های آنلاین من',
    desc: 'فهرست آزمون‌های شما؛ از هر آزمون مستقیم به سازنده، پایش لحظه‌ای، تصحیح و گزارش بروید.',
    cta: 'مشاهده آزمون‌ها',
  },
  {
    href: '/admin/online-exams/reports',
    title: 'گزارش پایش',
    desc: 'گزارش تجمیعی و فقط‌خواندنی از پایش آزمون‌ها (حضور، پیشرفت و وضعیت تلاش‌ها).',
    cta: 'دیدن گزارش پایش',
  },
] as const;

export function ProfessorOnlineExamsHubPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-base font-black">🧪 آزمون آنلاین</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          آزمون جدید بسازید، سؤال‌ها را از بانک درس خود انتخاب کنید و آزمون‌ها را پایش، تصحیح و گزارش بگیرید.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {CARDS.map((c) => (
          <Link key={c.href} to={c.href} className="group block">
            <Card className="h-full transition hover:border-sky-300 hover:shadow">
              <CardContent className="flex h-full flex-col justify-between gap-3 p-4">
                <div>
                  <h2 className="text-sm font-black group-hover:text-sky-800 dark:group-hover:text-sky-300">{c.title}</h2>
                  <p className="mt-1 text-xs leading-6 text-muted-foreground">{c.desc}</p>
                </div>
                <span className="inline-flex w-fit rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white group-hover:bg-sky-800">
                  {c.cta}
                </span>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
