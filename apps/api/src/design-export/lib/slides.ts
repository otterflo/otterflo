// The `slides` export (contracts/design.md, "Screenshots and export"): a .pptx with one 16:9 slide
// per artboard, the artboard drawn as an image, fitted and centered. Framework-free.
import pptxgen from 'pptxgenjs';

// pptxgenjs ships ESM at runtime but CommonJS-style types: its default export is the class either way.
type PptxClass = typeof pptxgen.default;
const PptxGenJS: PptxClass = ((pptxgen as unknown as { default?: PptxClass }).default ?? pptxgen) as PptxClass;

/** LAYOUT_16x9, in inches. */
const SLIDE_WIDTH = 10;
const SLIDE_HEIGHT = 5.625;

export interface SlideImage {
  name: string;
  /** PNG bytes, and their size in pixels. */
  bytes: Buffer;
  width: number;
  height: number;
}

/** Where an image of `width` × `height` sits on a slide: fitted inside it and centered, in inches. */
export function fitOnSlide(width: number, height: number): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(SLIDE_WIDTH / width, SLIDE_HEIGHT / height);
  const w = width * scale;
  const h = height * scale;
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  return { x: round((SLIDE_WIDTH - w) / 2), y: round((SLIDE_HEIGHT - h) / 2), w: round(w), h: round(h) };
}

export async function slidesFile(title: string, images: readonly SlideImage[]): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.title = title;
  pptx.company = '';
  pptx.author = 'Otterflo';
  for (const image of images) {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };
    slide.addImage({ data: `image/png;base64,${image.bytes.toString('base64')}`, altText: image.name, ...fitOnSlide(image.width, image.height) });
  }
  const written = await pptx.write({ outputType: 'nodebuffer', compression: true });
  return Buffer.isBuffer(written) ? written : Buffer.from(written as ArrayBuffer);
}
