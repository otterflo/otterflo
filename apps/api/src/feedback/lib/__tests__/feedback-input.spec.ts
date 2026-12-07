import { describe, expect, it } from 'vitest';
import { cleanMessage, cleanNote, cleanPage, cleanVersion, decodeScreenshot, FEEDBACK_LIMITS, FeedbackInputError, screenshotFileName } from '../feedback-input.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of a png')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('rest of a jpeg')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

describe('feedback input (contracts/product-api.md, "Feedback (hosted)")', () => {
  it('trims the message, and refuses an empty or a too long one', () => {
    expect(cleanMessage('  The chat stopped answering.\n')).toBe('The chat stopped answering.');
    expect(cleanMessage('nul\u0000 gone')).toBe('nul gone');
    expect(() => cleanMessage('   ')).toThrow(FeedbackInputError);
    expect(() => cleanMessage('x'.repeat(FEEDBACK_LIMITS.messageChars + 1))).toThrow(/under 5,000 characters/);
    expect(cleanMessage('x'.repeat(FEEDBACK_LIMITS.messageChars))).toHaveLength(FEEDBACK_LIMITS.messageChars);
  });

  it("keeps the page's path only: no query, no fragment, and only a path", () => {
    expect(cleanPage('/w/acme/chats/3f1c?token=secret#reply')).toBe('/w/acme/chats/3f1c');
    expect(cleanPage('/w/acme/files#Finance')).toBe('/w/acme/files');
    expect(cleanPage('https://app.otterflo.com/w/acme')).toBeNull();
    expect(cleanPage('')).toBeNull();
    expect(cleanPage(null)).toBeNull();
    expect(cleanPage(`/${'a'.repeat(900)}`)).toHaveLength(FEEDBACK_LIMITS.pageChars);
  });

  it('keeps the version to one short line, and an empty note as none', () => {
    expect(cleanVersion(' 0.20.0 ')).toBe('0.20.0');
    expect(cleanVersion('Development\nbuild')).toBe('Development build');
    expect(cleanVersion('')).toBeNull();
    expect(cleanVersion('9'.repeat(80))).toHaveLength(FEEDBACK_LIMITS.versionChars);
    expect(cleanNote('   ')).toBeNull();
    expect(cleanNote("TypeError: Cannot read properties of undefined (reading 'id')")).toContain('TypeError');
    expect(() => cleanNote('x'.repeat(FEEDBACK_LIMITS.noteChars + 1))).toThrow(FeedbackInputError);
  });

  it('takes a PNG, JPEG or WebP screenshot that really is one', () => {
    expect(decodeScreenshot({ mediaType: 'image/png', data: PNG.toString('base64') })).toEqual({ type: 'image/png', bytes: PNG });
    expect(decodeScreenshot({ mediaType: 'image/jpeg', data: JPEG.toString('base64') })?.type).toBe('image/jpeg');
    expect(decodeScreenshot({ mediaType: 'image/webp', data: WEBP.toString('base64') })?.type).toBe('image/webp');
    expect(decodeScreenshot(null)).toBeNull();
  });

  it('refuses another type, a picture of another format, bad base64 and more than 5 MiB', () => {
    expect(() => decodeScreenshot({ mediaType: 'image/gif', data: PNG.toString('base64') })).toThrow(/PNG, JPEG or WebP/);
    expect(() => decodeScreenshot({ mediaType: 'image/png', data: JPEG.toString('base64') })).toThrow("The screenshot isn't a PNG picture.");
    expect(() => decodeScreenshot({ mediaType: 'image/png', data: 'not base64!' })).toThrow(/couldn't be read/);
    const big = Buffer.concat([PNG, Buffer.alloc(FEEDBACK_LIMITS.screenshotBytes)]);
    expect(() => decodeScreenshot({ mediaType: 'image/png', data: big.toString('base64') })).toThrow(/under 5 MB/);
  });

  it('names the attachment after its type', () => {
    expect(screenshotFileName('image/png')).toBe('screenshot.png');
    expect(screenshotFileName('image/jpeg')).toBe('screenshot.jpg');
    expect(screenshotFileName('image/webp')).toBe('screenshot.webp');
  });
});
