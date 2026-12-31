import assert from 'node:assert/strict';
import {
  countWrappedLines,
  doorSignBadgeMetrics,
  emOfText,
  fitTitlePt,
  maxTitleLines,
} from '@/lib/door-sign-fit';

console.log('• door-sign-fit —');

{
  // 🔗 یک نماد تصویری است (~۱em)، نه ۰.۳۲em مثل حروف لاتین
  const plain = emOfText('حقوق اداري 1');
  const withLink = emOfText('حقوق اداري 1 🔗');
  assert.ok(withLink - plain > 0.8, `emoji should count as ~1em, delta=${withLink - plain}`);
}

{
  // شکست سطر واقعی: «بین الملل خصوصي 1» در کارت باریک ۳ سطر می‌شود (نه ۲)
  const title = 'حقوق بين الملل خصوصي 1';
  const innerWpt = (29.36 - 3.05) * (72 / 25.4); // پهنای واقعی کارت ۲۹.۳۶mm
  const lines13 = countWrappedLines(title, 13, innerWpt, null);
  assert.ok(lines13 >= 3, `expected >=3 wrapped lines at 13pt, got ${lines13}`);
}

{
  // مورد واقعی room 25 مدل B: عنوان+لینک+برچسب فرد در کارت ۲۹.۳۶×۱۳.۷۶mm با استاد
  const pt = fitTitlePt(
    'حقوق مدني 2- اموال و مالکيت 🔗',
    29.36,
    13.76,
    3,
    'prof',
    doorSignBadgeMetrics('فرد'),
    { profName: 'لیلا سلیمانی علیار' },
  );
  const innerWpt = (29.36 - 3.05) * (72 / 25.4);
  const lines = countWrappedLines('حقوق مدني 2- اموال و مالکيت 🔗', pt, innerWpt, doorSignBadgeMetrics('فرد'));
  assert.ok(lines <= 3, `lines should fit within 3, got ${lines} at ${pt}pt`);
  assert.ok(pt >= 5 && pt <= 13, `pt in range, got ${pt}`);
  // باید بزرگ‌تر از ۵pt باشد (واقعاً جا می‌شود)
  assert.ok(pt >= 7, `should not collapse to minimum, got ${pt}`);
}

{
  // کارت بلندِ هم‌پوشان (۲ ساعت، نیم‌عرض): عنوان بلند باید بدون بریدگی جا شود
  const pt = fitTitlePt(
    'حقوق جزاي اختصاصي4- حرايم عليه شخصيت معنوي افراد 🔗',
    29.36,
    21.28,
    3,
    'prof',
    doorSignBadgeMetrics('زوج'),
    { profName: 'راشین ضیاء' },
  );
  const innerWpt = (29.36 - 3.05) * (72 / 25.4);
  const lines = countWrappedLines('حقوق جزاي اختصاصي4- حرايم عليه شخصيت معنوي افراد 🔗', pt, innerWpt, doorSignBadgeMetrics('زوج'));
  assert.ok(lines <= 3, `lines should fit, got ${lines} at ${pt}pt`);
  assert.ok(pt >= 5, `pt >= 5, got ${pt}`);
}

{
  // maxTitleLines: باریک و بلند => ۳ سطر، خیلی کوتاه (نیم‌ساعت) => حداکثر ۲، عریض => ۱
  assert.equal(maxTitleLines(29.36, 'prof', 12.0), 2);
  assert.equal(maxTitleLines(29.36, 'prof', 21.2), 3);
  assert.equal(maxTitleLines(29.36, 'title', 21.2), 4);
  assert.equal(maxTitleLines(80, 'prof', 40), 1);
}

console.log('  ✓ door-sign-fit cases passed');
