import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  appVersion,
  CHALLENGE_PATTERN,
  CODE_PATTERN,
  challengeFor,
  desktopUserAgent,
  hashGrantCode,
  newGrantCode,
  normalizeDevice,
  verifierMatches,
} from '../desktop-sign-in.js';

// RFC 7636, appendix B.
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('PKCE S256', () => {
  it("computes RFC 7636's example challenge", () => {
    expect(challengeFor(RFC_VERIFIER)).toBe(RFC_CHALLENGE);
    expect(CHALLENGE_PATTERN.test(RFC_CHALLENGE)).toBe(true);
  });

  it('matches only the verifier the challenge was made from', () => {
    expect(verifierMatches(RFC_VERIFIER, RFC_CHALLENGE)).toBe(true);
    expect(verifierMatches(`${RFC_VERIFIER.slice(0, -1)}l`, RFC_CHALLENGE)).toBe(false);
    // The challenge itself is not the verifier ("plain" is not accepted).
    expect(verifierMatches(RFC_CHALLENGE, RFC_CHALLENGE)).toBe(false);
  });

  it('refuses verifiers RFC 7636 does not allow, and malformed challenges', () => {
    const short = 'a'.repeat(42);
    expect(verifierMatches(short, challengeFor(short))).toBe(false);
    const long = 'a'.repeat(129);
    expect(verifierMatches(long, challengeFor(long))).toBe(false);
    const odd = `${'a'.repeat(43)} `;
    expect(verifierMatches(odd, challengeFor(odd))).toBe(false);
    expect(verifierMatches(RFC_VERIFIER, `${RFC_CHALLENGE}=`)).toBe(false);
    expect(verifierMatches(RFC_VERIFIER, '')).toBe(false);
  });
});

describe('grant codes', () => {
  it('are 256 random bits, kept only as their SHA-256', () => {
    const code = newGrantCode();
    expect(CODE_PATTERN.test(code)).toBe(true);
    expect(Buffer.from(code, 'base64url')).toHaveLength(32);
    expect(newGrantCode()).not.toBe(code);
    expect(hashGrantCode(code)).toBe(createHash('sha256').update(code).digest('hex'));
    expect(hashGrantCode(code)).not.toContain(code);
  });
});

describe('device names', () => {
  it('are trimmed, 1 to 64 characters', () => {
    expect(normalizeDevice("  Priya's Mac \t")).toBe("Priya's Mac");
    expect(normalizeDevice('Priya’s MacBook Pro (2)')).toBe('Priya’s MacBook Pro (2)');
    expect(normalizeDevice('M'.repeat(64))).toBe('M'.repeat(64));
    // Characters, not bytes or UTF-16 units.
    expect(normalizeDevice('é'.repeat(64))).toBe('é'.repeat(64));
    expect(normalizeDevice('🦦'.repeat(64))).toBe('🦦'.repeat(64));
    expect(normalizeDevice('M'.repeat(65))).toBeNull();
    expect(normalizeDevice('')).toBeNull();
    expect(normalizeDevice('   ')).toBeNull();
    expect(normalizeDevice(42)).toBeNull();
    expect(normalizeDevice(null)).toBeNull();
  });

  it('refuse control characters and the ones that reorder text', () => {
    for (const codePoint of [0x00, 0x0a, 0x1b, 0x7f, 0x85, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069]) {
      expect(normalizeDevice(`Priya${String.fromCodePoint(codePoint)}Mac`)).toBeNull();
    }
    // A joiner inside an emoji is fine.
    expect(normalizeDevice(`Team ${String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb)} Mac`)).not.toBeNull();
  });
});

describe('user agents', () => {
  it("takes the app's version from its own user agent", () => {
    expect(appVersion('Otterflo/0.4.0 (macOS)')).toBe('0.4.0');
    expect(appVersion('Otterflo/1.2.3-beta.1')).toBe('1.2.3-beta.1');
    expect(appVersion('Mozilla/5.0 Otterflo/0.4.0')).toBeNull();
    expect(appVersion('Otterflo/(bad)')).toBeNull();
    expect(appVersion(undefined)).toBeNull();
  });

  it("names the session's user agent after the app and the device", () => {
    expect(desktopUserAgent('0.4.0', "Priya's Mac")).toBe("Otterflo/0.4.0 (macOS; Priya's Mac)");
    expect(desktopUserAgent(null, "Priya's Mac")).toBe("Otterflo/unknown (macOS; Priya's Mac)");
  });
});
