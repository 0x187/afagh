'use client';

import { useRef, useState } from 'react';
import JalaliDateTimeInput from './JalaliDateTimeInput';

/**
 * نسخهٔ فرم‌محورِ ورودی تاریخ/ساعت شمسی برای فرم‌های Server Action.
 *
 * کاربر تاریخ شمسی می‌بیند/تایپ می‌کند، اما یک `input` مخفی همان نام را با
 * مقدار میلادی ISO (`YYYY-MM-DDTHH:mm`) به سرور می‌فرستد؛ بنابراین اکشن‌های
 * موجود که `datetime-local` می‌خوانند بدون تغییر کار می‌کنند.
 */
export default function JalaliDateTimeField({
  name,
  defaultValue = '',
  withTime = true,
  showPicker = false,
  className,
}: {
  name: string;
  defaultValue?: string;
  withTime?: boolean;
  showPicker?: boolean;
  className?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const hiddenRef = useRef<HTMLInputElement>(null);

  const handleChange = (v: string) => {
    setValue(v);
    // مقدار مخفی را همان لحظه sync کن تا ارسال فرم با Enter مقدار کهنه نفرستد.
    if (hiddenRef.current) hiddenRef.current.value = v;
  };

  return (
    <>
      <JalaliDateTimeInput
        value={value}
        onChange={handleChange}
        withTime={withTime}
        showPicker={showPicker}
        className={className}
      />
      <input ref={hiddenRef} type="hidden" name={name} defaultValue={defaultValue} />
    </>
  );
}
