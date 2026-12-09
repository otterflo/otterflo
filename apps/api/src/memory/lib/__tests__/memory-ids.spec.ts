import { describe, expect, it } from 'vitest';
import { fingerprint, normalizeFact } from '../fingerprint.js';
import { derivedId, ID_ALPHABET, isAnyMemoryId, isMemoryId, newMemoryId } from '../memory-ids.js';

describe('memory ids', () => {
  it('makes m_ and 10 lower-case Crockford base32 characters, without i, l, o or u', () => {
    expect(ID_ALPHABET).toHaveLength(32);
    expect(ID_ALPHABET).not.toMatch(/[ilou]/);
    for (let i = 0; i < 200; i++) {
      const id = newMemoryId();
      expect(id).toMatch(/^m_[0-9a-hjkmnp-tv-z]{10}$/);
      expect(isMemoryId(id)).toBe(true);
    }
    expect(newMemoryId(() => Buffer.alloc(7))).toBe('m_0000000000');
    expect(newMemoryId(() => Buffer.alloc(7, 0xff))).toBe('m_zzzzzzzzzz');
  });

  it('tells ids apart', () => {
    expect(isMemoryId('m_7q2x9k4d1w')).toBe(true);
    for (const bad of ['m_7q2x9k4d1', 'm_7q2x9k4d1wx', 'M_7q2x9k4d1w', 'm_7q2x9k4dlw', 'h_7q2x9k4d1w', '']) expect(isMemoryId(bad)).toBe(false);
    expect(isAnyMemoryId('h_7q2x9k4d1w')).toBe(true);
    expect(isAnyMemoryId('m_7q2x9k4d1w')).toBe(true);
    expect(isAnyMemoryId('x_7q2x9k4d1w')).toBe(false);
  });

  it('derives the same h_ id from the same words, whatever their case and punctuation, and another for a repeat', () => {
    const id = derivedId('Launch day is December 29, 2026.', 0);
    expect(id).toMatch(/^h_[0-9a-hjkmnp-tv-z]{10}$/);
    expect(derivedId('launch day is december 29 2026', 0)).toBe(id);
    expect(derivedId('Launch day is December 29, 2026.', 1)).not.toBe(id);
    expect(derivedId('Launch day is December 30, 2026.', 0)).not.toBe(id);
  });
});

describe('fingerprints', () => {
  it('normalizes: NFC, lower case, no punctuation, one space', () => {
    expect(normalizeFact('  Launch day is   December 29, 2026!  ')).toBe('launch day is december 29 2026');
    expect(normalizeFact('Café opens at 9 a.m.')).toBe(normalizeFact('Café opens at 9 a.m.'));
    expect(normalizeFact('Hearth & Co. — $4.99')).toBe('hearth co 4 99');
  });

  it('hashes the normalized text with the key, keeping no text', () => {
    const key = Buffer.from('k'.repeat(32));
    const print = fingerprint('Launch day is December 29, 2026.', key);
    expect(print).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint('launch day is december 29 2026', key)).toBe(print);
    expect(fingerprint('Launch day is December 29, 2026.', Buffer.from('x'.repeat(32)))).not.toBe(print);
    expect(print).not.toContain('launch');
  });
});
