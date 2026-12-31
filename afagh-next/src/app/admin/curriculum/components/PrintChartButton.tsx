'use client';

import PrintButton from '@/components/PrintButton';

// نقطهٔ ورود استاندارد به استودیو چاپ چارت — پیش‌نمایش از `.curriculum-print-area`
// و چاپ واقعی همان مسیر قبلی: کلاس `printing-curriculum` روی بدنه + `window.print`
// با قواعد `@media print` چارت در globals.css (سربرگ وب و نوار فیلتر پنهان‌اند).
export default function PrintChartButton() {
 const handlePrint = () => {
 document.body.classList.add('printing-curriculum');
 const cleanup = () => {
 document.body.classList.remove('printing-curriculum');
 window.removeEventListener('afterprint', cleanup);
 };
 window.addEventListener('afterprint', cleanup);
 window.print();
 };
 return (
 <PrintButton orientation="landscape" cloneSelector=".curriculum-print-area" onPrint={() => handlePrint()} />
 );
}
