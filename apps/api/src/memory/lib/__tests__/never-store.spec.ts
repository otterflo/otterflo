import { describe, expect, it } from 'vitest';
import { entropyPerChar, luhn, NEVER_STORE_MESSAGES, neverStore, redactSecrets } from '../never-store.js';

describe('neverStore', () => {
  it('lets ordinary facts through', () => {
    for (const fact of [
      'Launch day is December 29, 2026.',
      'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.',
      'Pricing: Trail $4.99 billed yearly',
      'Paid social pushes Trail, billed yearly.',
      'Captions use sentence case, never Title Case.',
      'Alex wants weekly updates as three bullets, no tables.',
      'Acme Studio invoices client work on the 1st of each month.',
      'The password is in 1Password, ask Sam.',
      'The API key is stored in Settings › Secrets.',
      'Use the design token: --brand-primary for buttons.',
      'Call Jordan at 555-0142 after 10 a.m. Pacific.',
      'The launch plan lives at /Fernway/docs/Launch plan.md.',
      'Meeting ID is 2026-12-29 kickoff.',
      'Order 1234 5678 shipped on 2026-12-01.',
      'Pin the launch plan in the Fernway chat.',
      'The Spring launch project id is 0193f2aa-5c1e-7d2b-9a41-3f8e2c6d1b07.',
      'SpringLaunchHeroImageFinal is the file to use.',
    ]) {
      expect(neverStore(fact, { categories: true }), fact).toBeNull();
    }
  });

  it('refuses key shapes', () => {
    for (const secret of [
      'The key is sk-proj-abcdefghijklmnop1234',
      'sk-ant-api03-abcdef',
      'Use sk_live_51HxYzAbCdEf for billing',
      'rk_test_abcdefgh12345678',
      'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'gho_ABCDEFGHIJKLMNOPQRSTUV',
      'github_pat_11ABCDEFG0123456789_abcdefghijk',
      'Slack token xoxb-1234567890-abcdefghij',
      'AKIAIOSFODNN7EXAMPLE is the access key',
      'AIzaSyA-abcdefghijklmnopqrstuvwxyz12345',
      'Our key ofk_live_abcdef123456',
      'ofr_abcdefgh12',
      '-----BEGIN OPENSSH PRIVATE KEY-----',
      '-----BEGIN PRIVATE KEY-----',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      'Connect with postgres://admin:hunter2@db.acme.example:5432/app',
    ]) {
      expect(neverStore(secret), secret).toBe('secret');
    }
  });

  it('refuses random-looking strings, card numbers, IBANs and Social Security numbers', () => {
    expect(neverStore('The code is Xq7pL2vR9sT4wK8mN3bZ6yH1')).toBe('secret');
    expect(neverStore('Card 4111 1111 1111 1111 on file')).toBe('secret');
    expect(neverStore('Card 4111-1111-1111-1111')).toBe('secret');
    expect(neverStore('Card 4111 1111 1111 1112')).toBeNull();
    expect(neverStore('Pay to GB82 WEST 1234 5698 7654 32')).toBe('secret');
    expect(neverStore('Pay to DE89370400440532013000')).toBe('secret');
    expect(neverStore('Pay to GB82 WEST 1234 5698 7654 33')).toBeNull();
    expect(neverStore('Her SSN is 123-45-6789')).toBe('secret');
    expect(neverStore('Not an SSN: 000-12-3456')).toBeNull();
  });

  it('refuses a credential word with a value', () => {
    for (const secret of ['The Wi-Fi password is hunter2', 'password: correcthorse', 'PIN = 4821', 'Our recovery code is 8F3K-2Q9X', 'api_key=abc123def456', 'The token is AbCdEfGhIjKl', 'one-time code: 552310', 'passcode is "trailmix99"']) {
      expect(neverStore(secret), secret).toBe('secret');
    }
  });

  it("refuses the workspace's own secrets, but not short ones", () => {
    expect(neverStore('Use mellon-friend to get in', { secrets: ['mellon-friend'] })).toBe('secret');
    expect(neverStore('Ask Dana', { secrets: ['Dana'] })).toBeNull();
  });

  it('refuses health, money and HR details only with the categories backstop', () => {
    for (const fact of ['Dana was diagnosed with the flu.', 'Sam is pregnant.', "Jordan's salary is going up.", 'Casey was fired last week.', 'Alex has a performance review on Friday.', 'Sam is on sick leave.']) {
      expect(neverStore(fact, { categories: true }), fact).toBe('category');
      expect(neverStore(fact), fact).toBeNull();
    }
  });

  it('says why in plain words', () => {
    expect(NEVER_STORE_MESSAGES.secret).toBe("That looks like a password or key, so Otterflo won't remember it. Keep secrets in Settings › Secrets.");
    expect(NEVER_STORE_MESSAGES.category).toBe("Otterflo doesn't remember health, money or HR details about people.");
  });

  it('computes Luhn and entropy', () => {
    expect(luhn('4111111111111111')).toBe(true);
    expect(luhn('4111111111111112')).toBe(false);
    expect(entropyPerChar('aaaa')).toBe(0);
    expect(entropyPerChar('abcd')).toBe(2);
  });
});

describe('redactSecrets', () => {
  it('takes out key-shaped text and the keys in use, leaving the words', () => {
    expect(redactSecrets("Consumer 'api_key:AIzaSyA-1234567890abcdefghijklmnopqrs' has been suspended.")).toBe("Consumer 'api_key:[redacted]' has been suspended.");
    expect(redactSecrets('Bad key sk-ant-api03-abcdefghijklmnop and ghp_abcdefghijklmnopqrstuvwx.')).toBe('Bad key [redacted] and [redacted].');
    // The key in use, whatever its shape.
    expect(redactSecrets('Key test-google-key-123 was refused.', ['test-google-key-123'])).toBe('Key [redacted] was refused.');
    expect(redactSecrets('Safety violations blocked image generation.', ['test-google-key-123', null])).toBe('Safety violations blocked image generation.');
    // Too short to look for: ordinary words stay.
    expect(redactSecrets('A short key abc.', ['abc'])).toBe('A short key abc.');
  });
});
