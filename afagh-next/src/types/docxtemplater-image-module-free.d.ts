/**
 * اعلان حداقلی تایپ برای docxtemplater-image-module-free (بدون تایپ منتشرشده).
 * فقط همان سطحی که در `src/lib/doc-docx.ts` استفاده می‌شود.
 */
declare module 'docxtemplater-image-module-free' {
  type ImageModuleOptions = {
    centered?: boolean;
    fileType?: 'docx' | 'pptx';
    getImage: (tagValue: string, tagName: string) => Buffer | null;
    getSize: (img: Buffer, tagValue: string, tagName: string) => [number, number];
  };
  export default class ImageModule {
    constructor(options: ImageModuleOptions);
  }
}
