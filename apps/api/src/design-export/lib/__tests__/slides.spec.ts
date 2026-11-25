import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { fitOnSlide, slidesFile } from '../slides.js';
import { zipFiles } from '../zip.js';

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('slides', () => {
  it('fits each artboard on a 16:9 slide, centered', () => {
    expect(fitOnSlide(1920, 1080)).toEqual({ x: 0, y: 0, w: 10, h: 5.625 });
    expect(fitOnSlide(1080, 1080)).toEqual({ x: 2.1875, y: 0, w: 5.625, h: 5.625 });
    expect(fitOnSlide(1200, 300)).toEqual({ x: 0, y: 1.5625, w: 10, h: 2.5 });
  });

  it('makes a .pptx with a slide per artboard', async () => {
    const pptx = await slidesFile('Q4 update', [
      { name: 'Title', bytes: PNG, width: 1920, height: 1080 },
      { name: 'Revenue', bytes: PNG, width: 1080, height: 1080 },
    ]);
    const files = unzipSync(new Uint8Array(pptx));
    const names = Object.keys(files);
    expect(names).toContain('[Content_Types].xml');
    expect(names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(2);
    expect(names.filter((name) => /^ppt\/media\/.+\.png$/.test(name))).toHaveLength(2);
    const presentation = Buffer.from(files['ppt/presentation.xml']!).toString();
    // 16:9 at 10 × 5.625 in.
    expect(presentation).toContain('<p:sldSz cx="9144000" cy="5143500"');
  });
});

describe('zipFiles', () => {
  it('stores each file under its name', () => {
    const zip = zipFiles([
      { name: 'Instagram post@2x.png', bytes: PNG },
      { name: 'Story@2x.png', bytes: PNG },
    ]);
    const files = unzipSync(new Uint8Array(zip));
    expect(Object.keys(files)).toEqual(['Instagram post@2x.png', 'Story@2x.png']);
    expect(Buffer.from(files['Story@2x.png']!)).toEqual(PNG);
  });
});
