import { describe, expect, it } from 'vitest';
import { KeysUsageError, parseKeysCommand } from '../keys-command.js';

describe('keys command', () => {
  it('reads status and reseal, with a batch size', () => {
    expect(parseKeysCommand([])).toEqual({ kind: 'help' });
    expect(parseKeysCommand(['status'])).toEqual({ kind: 'status' });
    expect(parseKeysCommand(['reseal'])).toEqual({ kind: 'reseal', batchSize: 500 });
    expect(parseKeysCommand(['reseal', '--batch-size', '50'])).toEqual({ kind: 'reseal', batchSize: 50 });
    expect(parseKeysCommand(['reseal', '--batch-size=7'])).toEqual({ kind: 'reseal', batchSize: 7 });
  });

  it('refuses what it does not know', () => {
    for (const argv of [['rotate'], ['status', '--all'], ['reseal', '--batch-size', '0'], ['reseal', '--batch-size'], ['reseal', '--force']]) {
      expect(() => parseKeysCommand(argv), argv.join(' ')).toThrow(KeysUsageError);
    }
  });
});
