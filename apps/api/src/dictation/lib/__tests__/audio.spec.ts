import { describe, expect, it } from 'vitest';
import { audioKind, providerLanguage, secondsHint, wavSeconds } from '../audio.js';

/** A WAV of `seconds` of 16-bit mono silence at `rate`, with `dataSize` in its header (default: the real size). */
function wav(seconds: number, rate = 16_000, dataSize?: number): Buffer {
  const data = Math.round(seconds * rate * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize ?? data, 40);
  return Buffer.concat([header, Buffer.alloc(data)]);
}

describe('audioKind', () => {
  it('knows MediaRecorder’s containers and WAV by their first bytes', () => {
    expect(audioKind(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20)]))).toBe('webm');
    expect(audioKind(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(20)]))).toBe('ogg');
    expect(audioKind(Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypiso5'), Buffer.alloc(20)]))).toBe('mp4');
    expect(audioKind(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(20)]))).toBe('mp4');
    expect(audioKind(wav(0.1))).toBe('wav');
  });

  it('refuses anything else, whatever it is called', () => {
    expect(audioKind(Buffer.from('<html><body>not audio</body></html>'))).toBeNull();
    expect(audioKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(audioKind(Buffer.from('OggS'))).toBeNull();
  });
});

describe('wavSeconds', () => {
  it("reads a WAV's length from its header", () => {
    expect(wavSeconds(wav(2.5))).toBeCloseTo(2.5, 5);
    expect(wavSeconds(wav(1, 48_000))).toBeCloseTo(1, 5);
  });

  it('counts what follows the header when a streaming recorder left the size unset', () => {
    expect(wavSeconds(wav(1.5, 16_000, 0))).toBeCloseTo(1.5, 5);
    expect(wavSeconds(wav(1.5, 16_000, 0xffffffff))).toBeCloseTo(1.5, 5);
  });

  it("answers null for what isn't a readable WAV", () => {
    expect(wavSeconds(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20)]))).toBeNull();
    expect(wavSeconds(wav(1).subarray(0, 30))).toBeNull();
  });
});

describe('providerLanguage', () => {
  it('sends no language for auto or nothing, and the primary subtag for a BCP-47 tag', () => {
    expect(providerLanguage('auto')).toBeNull();
    expect(providerLanguage('AUTO')).toBeNull();
    expect(providerLanguage(null)).toBeNull();
    expect(providerLanguage('')).toBeNull();
    expect(providerLanguage('en')).toBe('en');
    expect(providerLanguage('pt-BR')).toBe('pt');
    expect(providerLanguage('zh-Hant-TW')).toBe('zh');
    expect(providerLanguage('FR')).toBe('fr');
  });

  it("refuses what isn't a tag", () => {
    expect(providerLanguage('english please')).toBeUndefined();
    expect(providerLanguage('e')).toBeUndefined();
    expect(providerLanguage('en_US')).toBeUndefined();
  });
});

describe('secondsHint', () => {
  it('reads the recorder’s count, or null', () => {
    expect(secondsHint('12.5')).toBe(12.5);
    expect(secondsHint('0')).toBe(0);
    expect(secondsHint(null)).toBeNull();
    expect(secondsHint('')).toBeNull();
    expect(secondsHint('-3')).toBeNull();
    expect(secondsHint('ten')).toBeNull();
  });
});
