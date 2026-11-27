import { describe, expect, it } from 'vitest';
import { maskEmail, previewName, previewStatus } from '../preview.js';

describe('invite preview', () => {
  const now = new Date('2026-11-23T12:00:00Z');

  it('shows a pending invitation past its time as expired, and the others as they are', () => {
    expect(previewStatus('pending', new Date('2026-11-24T12:00:00Z'), now)).toBe('pending');
    expect(previewStatus('pending', new Date('2026-11-23T12:00:00Z'), now)).toBe('expired');
    expect(previewStatus('pending', new Date('2026-11-01T12:00:00Z'), now)).toBe('expired');
    // An answered or canceled one keeps its status, even past its time.
    for (const status of ['accepted', 'rejected', 'canceled']) expect(previewStatus(status, new Date('2026-11-01T12:00:00Z'), now)).toBe(status);
    expect(previewStatus('something-new', new Date('2026-11-24T12:00:00Z'), now)).toBe('canceled');
  });

  it('masks addresses: the first character and the domain stay', () => {
    expect(maskEmail('sam.carter@northwind.example')).toBe('s•••@northwind.example');
    expect(maskEmail('a@example.com')).toBe('a•••@example.com');
    expect(maskEmail('élodie@example.com')).toBe('é•••@example.com');
    expect(maskEmail('not-an-address')).toBe('•••');
    expect(maskEmail('@example.com')).toBe('•••');
    expect(maskEmail('sam@')).toBe('•••');
  });

  it("names people by their name, else by their masked address, never the address itself", () => {
    expect(previewName('Alex Morgan', 'alex@example.com')).toBe('Alex Morgan');
    expect(previewName('  ', 'alex@example.com')).toBe('a•••@example.com');
    expect(previewName(null, 'alex@example.com')).toBe('a•••@example.com');
  });
});
