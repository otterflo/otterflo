// Dictation's transcription model, its price and what a recording costs (contracts/product-api.md,
// "Dictation"; contracts/spend.md, "Dictation"). Framework-free.
import type { RunModel } from '../../runs/lib/run-types.js';

/**
 * OpenAI's lower-cost transcription model that isn't being retired: gpt-transcribe. (gpt-4o-mini-transcribe
 * costs less, but OpenAI shuts it down on 2027-02-26 and names gpt-transcribe as its replacement.)
 */
export const TRANSCRIPTION_MODEL = 'gpt-transcribe';

/** What one recording may be: ten minutes, and 25 MiB of audio (OpenAI's own limit for a file). */
export const DICTATION_LIMITS = {
  maxSeconds: 600,
  maxBytes: 25 * 1024 * 1024,
  /** The multipart form around the audio: its other fields and boundaries. */
  formOverheadBytes: 64 * 1024,
} as const;

/**
 * Transcription prices in US dollars per minute of audio, by `<provider>/<model id>`: OpenAI bills
 * gpt-transcribe by the audio's length ($0.0045 a minute, https://developers.openai.com/api/docs/pricing,
 * "Transcription", read 2026-12-10).
 *
 * TODO(#136): move this into the shared price table, packages/model-prices/prices.json (with its
 * cases), once that package is on main, and read it from there.
 */
export const TRANSCRIPTION_PRICES: Readonly<Record<string, { dollarsPerMinute: number; checked: string }>> = {
  'openai/gpt-transcribe': { dollarsPerMinute: 0.0045, checked: '2026-12-10' },
};

/** A transcription model's price, US dollars per minute of audio; null when it has none. */
export function transcriptionRate(model: RunModel): number | null {
  return TRANSCRIPTION_PRICES[`${model.provider}/${model.id}`]?.dollarsPerMinute ?? null;
}

/** What `seconds` of audio cost at `dollarsPerMinute`, in cents. */
export function secondsCents(dollarsPerMinute: number, seconds: number): number {
  return (Math.max(0, seconds) / 60) * dollarsPerMinute * 100;
}

/** A recording's worst case, in cents: the longest one there may be, ten minutes. 0 when unpriced. */
export function dictationWorstCents(dollarsPerMinute: number | null): number {
  return dollarsPerMinute === null ? 0 : secondsCents(dollarsPerMinute, DICTATION_LIMITS.maxSeconds);
}

/** How a transcription call ended, for its charge. */
export interface TranscriptionOutcome {
  /** The call reached the provider (a connection was made): it may bill it. */
  sent: boolean;
  /** The provider answered with an error status: it bills nothing. */
  refused: boolean;
  /** The audio's length as the provider counted it (`usage.seconds`); null when its answer didn't say. */
  usageSeconds: number | null;
  /** The audio's length as Otterflo knows it (a WAV's header, else the recorder's count); null when unknown. */
  knownSeconds: number | null;
}

/**
 * What a recording is charged, in cents, and what it cost by the provider's count (null when the
 * provider didn't count it): nothing when it never went out or was refused; its length at the
 * model's price, by the provider's count, else by what Otterflo knows of it, else its worst case.
 * A model without a price is charged nothing.
 */
export function transcriptionCharge(dollarsPerMinute: number | null, outcome: TranscriptionOutcome): { chargeCents: number; costCents: number | null } {
  if (dollarsPerMinute === null || !outcome.sent || outcome.refused) return { chargeCents: 0, costCents: null };
  if (outcome.usageSeconds !== null) {
    const cost = secondsCents(dollarsPerMinute, outcome.usageSeconds);
    return { chargeCents: cost, costCents: cost };
  }
  if (outcome.knownSeconds !== null) return { chargeCents: secondsCents(dollarsPerMinute, Math.min(outcome.knownSeconds, DICTATION_LIMITS.maxSeconds)), costCents: null };
  return { chargeCents: dictationWorstCents(dollarsPerMinute), costCents: null };
}

/** Whether an OpenAI-compatible provider's model is a transcription model, by its name. */
export function isTranscriptionModelId(id: string): boolean {
  return /transcri|whisper/i.test(id);
}
