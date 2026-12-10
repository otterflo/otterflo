import { describe, expect, it } from 'vitest';
import { DICTATION_LIMITS, dictationWorstCents, isTranscriptionModelId, secondsCents, TRANSCRIPTION_MODEL, transcriptionCharge, transcriptionRate } from '../transcription.js';

describe('transcription prices', () => {
  it("prices gpt-transcribe at OpenAI's $0.0045 a minute, and nothing else", () => {
    expect(TRANSCRIPTION_MODEL).toBe('gpt-transcribe');
    expect(transcriptionRate({ provider: 'openai', id: 'gpt-transcribe' })).toBe(0.0045);
    expect(transcriptionRate({ provider: 'openai-compatible', id: 'gpt-transcribe' })).toBeNull();
    expect(transcriptionRate({ provider: 'openai', id: 'gpt-4o-mini-transcribe' })).toBeNull();
  });

  it('counts seconds at the per-minute rate, in cents', () => {
    expect(secondsCents(0.0045, 60)).toBeCloseTo(0.45, 10);
    expect(secondsCents(0.0045, 4)).toBeCloseTo(0.03, 10);
    expect(secondsCents(0.0045, -3)).toBe(0);
  });

  it('holds ten minutes as the worst case, and nothing for a model without a price', () => {
    expect(DICTATION_LIMITS.maxSeconds).toBe(600);
    expect(dictationWorstCents(0.0045)).toBeCloseTo(4.5, 10);
    expect(dictationWorstCents(null)).toBe(0);
  });
});

describe('transcriptionCharge', () => {
  const sent = { sent: true, refused: false, usageSeconds: null, knownSeconds: null };

  it("charges the provider's count of the audio, as its cost", () => {
    const charge = transcriptionCharge(0.0045, { ...sent, usageSeconds: 30, knownSeconds: 31 });
    expect(charge.chargeCents).toBeCloseTo(0.225, 10);
    expect(charge.costCents).toBeCloseTo(0.225, 10);
  });

  it("charges Otterflo's own count when the provider gave none, with no cost, capped at ten minutes", () => {
    expect(transcriptionCharge(0.0045, { ...sent, knownSeconds: 20 })).toEqual({ chargeCents: expect.closeTo(0.15, 10), costCents: null });
    expect(transcriptionCharge(0.0045, { ...sent, knownSeconds: 9_000 }).chargeCents).toBeCloseTo(4.5, 10);
  });

  it('charges the worst case when nobody knows how long it was', () => {
    expect(transcriptionCharge(0.0045, sent)).toEqual({ chargeCents: expect.closeTo(4.5, 10), costCents: null });
  });

  it('charges nothing for a call that never went out, was refused, or has no price', () => {
    expect(transcriptionCharge(0.0045, { ...sent, sent: false, usageSeconds: 30 })).toEqual({ chargeCents: 0, costCents: null });
    expect(transcriptionCharge(0.0045, { ...sent, refused: true, usageSeconds: 30 })).toEqual({ chargeCents: 0, costCents: null });
    expect(transcriptionCharge(null, { ...sent, usageSeconds: 30 })).toEqual({ chargeCents: 0, costCents: null });
  });
});

describe('isTranscriptionModelId', () => {
  it('finds transcription models by name', () => {
    expect(['whisper-large-v3', 'gpt-transcribe', 'Systran/faster-whisper-small', 'voxtral-mini-transcribe'].every(isTranscriptionModelId)).toBe(true);
    expect(['gpt-6-luna', 'llama-4', 'scripted'].some(isTranscriptionModelId)).toBe(false);
  });
});
