'use client';

import StandardPrintButton from '@/components/PrintButton';

/**
 * دکمهٔ چاپ تابلو — نقطهٔ ورود استاندارد به استودیو چاپ.
 * محتوای چاپی بسته به حالت صفحه یکی از این دو است و فقط یکی هم‌زمان در DOM است:
 * پوستر سردر کلاسی (`.ds-sheet`) یا جدول هفتگی (`.print-area`).
 * به ریشهٔ پوستر عمداً `.print-area` اضافه نمی‌شود چون قواعد چاپ پوستر
 * (door-sign-print) ناحیه‌های `.print-area` را هنگام حضور پوستر پنهان می‌کنند.
 * جهت اولیه افقی است (هر دو سند A4 افقی‌اند) و چاپ واقعی همان مسیر قبلی صفحه
 * (`window.print` + قواعد `@media print` خود صفحه) می‌ماند.
 */
export default function PrintButton() {
 return (
 <StandardPrintButton orientation="landscape" cloneSelector=".print-area, .ds-sheet" />
 );
}
