'use client';

export default function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="block w-full min-h-[44px] rounded-2xl bg-emerald-600 py-3 text-center text-xs font-black text-white shadow-lg transition hover:bg-emerald-500 print:hidden lg:min-h-0"
    >
      
      <span aria-hidden="true">🖨️</span> چاپ این تأییدیه
    </button>
  );
}
