'use client';

import PanelSwitcher from '@/components/PanelSwitcher';
import { availablePanels } from '@/lib/panel-links';
import type { SiblingAccount } from '@/lib/account-switch';
import type { HeadedDept } from '@/lib/group-manager';
import MobilePortalNav from '@/components/portal/MobilePortalNav';
import DeptSwitcher from './DeptSwitcher';

/**
 * ناوبریِ موبایلِ کارتابل مدیر گروه — دکمهٔ شناورِ «منو» بالا-راست + شیتِ
 * پایین + نوارِ پایینِ چهارتب (الگوی یکسانِ کارتابل استاد؛ پوستهٔ مشترک
 * در `MobilePortalNav` است).
 *
 * پیش‌تر این مؤلفه یک نوارِ قرصیِ چندردیفه زیرِ سربرگ بود: روی موبایل
 * ارتفاعِ سربرگِ چسبان را چند برابر می‌کرد و هیچ‌کدام از ابزارهای هدر
 * (کارتابل‌ها/تم/خروج) جای مشخصی نداشتند. حالا سربرگِ موبایل فقط هویت
 * است؛ سوییچرِ کارتابل و سوییچرِ گروهِ فعال داخلِ شیت‌اند و راهنما
 * تهِ شیت می‌آید. در دسکتاپ (`lg+`) همان ابزارها در سربرگ و سایدبارِ
 * مشترک (`PortalNav` با `GM_GROUPS`) سر جای خود می‌مانند.
 *
 * فهرستِ مقاصد همان ۹ مقصدِ پیشین است (تخت، بدون گروه‌بندی)؛ تب‌های
 * نوارِ پایین چهار مقصدِ پرتکرارند (دروسِ گروه که صفحهٔ نخست هم به
 * همان‌جا هدایت می‌شود، ارائه‌ها، برنامه‌ریزی و کلاس‌ها).
 */

const ITEMS = [
  { href: '/group-manager', label: 'خانه', icon: '🏠', exact: true },
  { href: '/group-manager/courses', label: 'دروس گروه', icon: '📚' },
  { href: '/group-manager/offerings', label: 'ارائه‌های ترم', icon: '🗂️' },
  { href: '/group-manager/scheduling', label: 'برنامه‌ریزی درسی', icon: '🗓️' },
  { href: '/group-manager/grants', label: 'تخصیص درس ترم بالاتر', icon: '⬆️' },
  { href: '/group-manager/classrooms', label: 'کلاس‌ها', icon: '🏫' },
  { href: '/group-manager/equivalence', label: 'معادل‌سازی دروس', icon: '🔁' },
  { href: '/group-manager/bypass', label: 'درخواست‌های بدون پیش‌نیاز', icon: '⤴️' },
  { href: '/group-manager/compensatory', label: 'دانشجویان جبرانی', icon: '🧾' },
];

const BOTTOM_TABS: { href: string; label: string }[] = [
  { href: '/group-manager/courses', label: 'دروس' },
  { href: '/group-manager/offerings', label: 'ارائه‌ها' },
  { href: '/group-manager/scheduling', label: 'برنامه‌ریزی' },
  { href: '/group-manager/classrooms', label: 'کلاس‌ها' },
];

/* پرتکرارهای شیت مدیر گروه — همان الگوی استاد/دانشجو: پنج مقصدِ باقی‌مانده
   بیرونِ نوار پایین (خانه و درخواست‌های مهلت‌دار) بالای فهرست می‌نشینند؛
   آیکون از `ITEMS` می‌آید و `MobilePortalNav` آن‌ها را از فهرست حذف می‌کند. */
const PINNED_QUICK = [
  { href: '/group-manager', label: 'خانه' },
  { href: '/group-manager/bypass', label: 'بدون پیش‌نیاز' },
  { href: '/group-manager/grants', label: 'تخصیص درس' },
  { href: '/group-manager/equivalence', label: 'معادل‌سازی' },
  { href: '/group-manager/compensatory', label: 'جبرانی' },
];

export default function GroupManagerNav({
  roles,
  permissionCount = 0,
  siblings = [],
  groupTitle,
  depts = [],
  activeDeptId = 0,
}: {
  roles: string[];
  permissionCount?: number;
  groupTitle?: string;
  siblings?: SiblingAccount[];
  depts?: HeadedDept[];
  activeDeptId?: number;
}) {
  /* سوییچرِ کارتابل فقط وقتی چیزی برای جابه‌جایی هست رندر می‌شود —
     وگرنه نوارِ ابزارِ تیرهٔ شیت خالی می‌ماند (همان شرطِ خودِ
     `PanelSwitcher`: بقیهٔ کارتابل‌ها + حساب‌های هم‌کدملی). */
  const hasPanels =
    availablePanels(roles, permissionCount).filter(l => l.key !== 'group-manager').length + siblings.length > 0;
  const hasDepts = depts.length > 1;
  const mobileTools = (hasPanels || hasDepts) ? (
    <>
      {hasPanels && (
        <PanelSwitcher
          roles={roles}
          current="group-manager"
          permissionCount={permissionCount}
          siblings={siblings}
          groupTitle={groupTitle}
        />
      )}
      {hasDepts && (
        <div className="min-w-0 basis-full">
          <DeptSwitcher depts={depts} activeId={activeDeptId} variant="sheet" />
        </div>
      )}
    </>
  ) : undefined;

  return (
    <MobilePortalNav
      surface="group-manager"
      items={ITEMS}
      pinned={PINNED_QUICK}
      bottomTabs={BOTTOM_TABS}
      mobileTools={mobileTools}
      help={{ href: '/help/group-manager', label: 'راهنمای مدیر گروه' }}
      title="منوی مدیر گروه"
      triggerAriaLabel="باز کردن منوی مدیر گروه"
    />
  );
}
