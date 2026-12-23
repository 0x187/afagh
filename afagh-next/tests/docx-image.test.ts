/**
 * رگرسیونِ تصویر QR در قالب ورد.
 *
 * چرا این تست:
 *   ۱) تگ درست `{{%qr}}` است (ماژول تصویر محتوا را از داخل جداکنندهٔ {{ }} می‌خواند).
 *      راهنمای قدیمی `{%qr}` می‌گفت که با جداکنندهٔ `{{ }}` هیچ‌وقت پارس نمی‌شد.
 *   ۲) ماژول تصویر فقط وقتی می‌کشد که کلید تگ در داده truthy باشد؛
 *      `renderDocxTemplate` این کلید را پاس نمی‌داد، پس QR هرگز چاپ نمی‌شد.
 *   ۳) بدون PNG، تگ باید پاک شود (نه اینکه خام در سند بماند).
 */
import { Document, Packer, Paragraph, TextRun } from 'docx';
import PizZip from 'pizzip';
import { renderDocxTemplate } from '../src/lib/doc-docx';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

/** PNG ۱×۱ معتبر */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function makeTemplate(qrTag: string): Promise<Buffer> {
  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({ children: [new TextRun(qrTag)] }),
        new Paragraph({ children: [new TextRun('{{fullName}}')] }),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}

const parts = (buf: Buffer) => {
  const zip = new PizZip(buf);
  const read = (name: string) => {
    const f = zip.file(name);
    return f ? f.asText() : '';
  };
  return {
    xml: read('word/document.xml'),
    rels: read('word/_rels/document.xml.rels'),
    media: Object.keys(zip.files).filter(n => n.startsWith('word/media/')),
    pngBytes: (name: string): Buffer => {
      const f = zip.file(name) as unknown as { asBinary: () => string } | null;
      return f ? Buffer.from(f.asBinary(), 'binary') : Buffer.alloc(0);
    },
  };
};

async function main() {
console.log('\n— با PNG: تصویر باید واقعاً درج شود —');
{
  const tpl = await makeTemplate('{{%qr}}');
  const out = renderDocxTemplate(tpl, { fullName: 'سارا محمدی' }, { qrPng: PNG });
  const p = parts(out);

  ok(p.media.length === 1, 'یک فایل تصویر در word/media ساخته می‌شود');
  ok(p.media[0].endsWith('.png'), 'پسوند فایل تصویر png است');
  const sig = p.pngBytes(p.media[0]);
  ok(sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47, 'محتوای فایل، PNG واقعی است (امضای فایل)');
  ok(p.xml.includes('w:drawing'), 'بلوک رسم (w:drawing) در سند درج شده');
  ok(/r:embed="rId\d+"/.test(p.xml), 'ارجاع به تصویر (r:embed) در سند هست');
  ok(/media\/[^"]+\.png/.test(p.rels), 'رابطهٔ تصویر در document.xml.rels ثبت شده');
  ok(!p.xml.includes('%qr'), 'تگ QR خام باقی نمانده');
  ok(p.xml.includes('سارا محمدی'), 'فیلد متنی هم پر شده است');
}

console.log('\n— بدون PNG: تگ باید پاک شود، نه چاپ —');
{
  const tpl = await makeTemplate('{{%qr}}');
  const out = renderDocxTemplate(tpl, { fullName: 'سارا محمدی' });
  const p = parts(out);

  ok(p.media.length === 0, 'تصویری درج نمی‌شود');
  ok(!p.xml.includes('%qr'), 'تگ {{%qr}} خام در سند نمی‌ماند');
  ok(p.xml.includes('سارا محمدی'), 'متن همچنان پر می‌شود');
}

console.log('\n— سازگاری: سینتکس قدیمی {%qr} هم پاک می‌شود —');
{
  const tpl = await makeTemplate('{%qr}');
  const out = renderDocxTemplate(tpl, { fullName: 'تست' });
  ok(!parts(out).xml.includes('{%qr}'), 'تگ قدیمی {%qr} بدون PNG حذف می‌شود');
}


}

main().then(() => {
  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
  if (fail > 0) process.exit(1);
});
