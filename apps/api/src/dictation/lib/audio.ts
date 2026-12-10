// A dictated recording as the API takes it (contracts/product-api.md, "Dictation"): what kind of
// audio it is, by its first bytes, never by what the browser named it; a WAV's length from its
// header; and the language asked for, as the provider takes it. Framework-free.

/** The recordings the API takes: browsers' MediaRecorder output (WebM or Ogg with Opus, MP4 with AAC) and WAV. */
export type AudioKind = 'webm' | 'ogg' | 'mp4' | 'wav';

/** Each kind's media type and file extension, as the provider is sent it. */
export const AUDIO_FILES: Readonly<Record<AudioKind, { mediaType: string; extension: string }>> = {
  webm: { mediaType: 'audio/webm', extension: 'webm' },
  ogg: { mediaType: 'audio/ogg', extension: 'ogg' },
  mp4: { mediaType: 'audio/mp4', extension: 'mp4' },
  wav: { mediaType: 'audio/wav', extension: 'wav' },
};

const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

/** The kind of audio in `bytes`, by its signature; null for anything else. */
export function audioKind(bytes: Uint8Array): AudioKind | null {
  if (bytes.length < 12) return null;
  // EBML's header: WebM (and Matroska, which MediaRecorder never makes for audio).
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  if (ascii(bytes, 0, 4) === 'OggS') return 'ogg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') return 'wav';
  // ISO base media: its first box is `ftyp` (Safari's MediaRecorder writes `ftypiso5`, `ftypmp42`, `ftypM4A `).
  if (ascii(bytes, 4, 4) === 'ftyp') return 'mp4';
  return null;
}

/**
 * A WAV's length in seconds, from its `fmt ` chunk's byte rate and its `data` chunk's size; null
 * when the header can't be read. A recorder that streams may leave the data size unset (0 or
 * 0xFFFFFFFF): then what follows the header counts.
 */
export function wavSeconds(bytes: Uint8Array): number | null {
  if (audioKind(bytes) !== 'wav') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 12;
  let byteRate: number | null = null;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    if (id === 'fmt ' && at + 20 <= bytes.length) byteRate = view.getUint32(at + 16, true);
    if (id === 'data') {
      if (!byteRate) return null;
      const left = bytes.length - (at + 8);
      const dataBytes = size === 0 || size === 0xffffffff || size > left ? left : size;
      return dataBytes / byteRate;
    }
    // Chunks are padded to an even size.
    at += 8 + size + (size % 2);
  }
  return null;
}

/** A BCP-47 tag as the API takes it: a language, then optional subtags (`en`, `pt-BR`, `zh-Hant-TW`). */
const BCP47 = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;

/**
 * The language a recording is in, as the provider takes it (ISO-639-1, `pt-BR` → `pt`): null for
 * `auto` (the provider finds it) or nothing; undefined for a value that isn't `auto` or a BCP-47 tag.
 */
export function providerLanguage(value: string | null | undefined): string | null | undefined {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed.toLowerCase() === 'auto') return null;
  if (!BCP47.test(trimmed)) return undefined;
  return trimmed.split('-')[0]!.toLowerCase();
}

/**
 * The recorder's own count of a recording's length (the `seconds` field): a number of seconds
 * from 0 up, or null when it is missing or isn't one. Only a hint: the provider's count wins.
 */
export function secondsHint(value: string | null | undefined): number | null {
  if (value === null || value === undefined || !value.trim()) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}
