/**
 * اعلان حداقلی تایپ برای PizZip (کتابخانهٔ zip بدون تایپ منتشرشده).
 * فقط همان سطحی که در `src/lib/doc-docx.ts` استفاده می‌کنیم اعلان شده است؛
 * این کار از `any` پراکنده در کد جلوگیری می‌کند.
 */
declare module 'pizzip' {
  type ZipEntry = {
    name: string;
    dir?: boolean;
    asText(): string;
  };

  export default class PizZip {
    constructor(data?: unknown, options?: unknown);
    files: Record<string, ZipEntry>;
    file(name: string): ZipEntry | null;
    file(name: string, data: string | Buffer): this;
    generate(options: { type: 'nodebuffer'; compression?: 'STORE' | 'DEFLATE' }): Buffer;
  }
}
