import { describe, expect, it } from 'vitest';
import { titledByItself } from '../asked-chat.js';

describe('the title of a chat a routine keeps (contracts/routines.md, "The chat it was asked in")', () => {
  it('is replaced while it is the one the chat got from its first message', () => {
    const message = 'Every Monday before nine, tell us which bugs hit the most customers,\nand who reported them.';
    expect(titledByItself(null, message)).toBe(true);
    expect(titledByItself('', message)).toBe(true);
    expect(titledByItself('Every Monday before nine, tell us which bugs hit the most…', message)).toBe(true);
    expect(titledByItself('Every Monday, send me the bug digest.', '\nEvery Monday, send me the bug digest.\r\nAnd who reported them.')).toBe(true);
    // The web makes one line of its words before it cuts them.
    expect(titledByItself('Every Monday before nine, tell us', '  Every   Monday before\tnine, tell us  ')).toBe(true);
  });

  it('stays when a person gave it one', () => {
    expect(titledByItself('Bug digest', 'Every Monday, send me the bug digest.')).toBe(false);
    expect(titledByItself('Every Monday', 'Every Monday, send me the bug digest.')).toBe(false);
    expect(titledByItself('every monday', 'Every Monday, send me the bug digest.')).toBe(false);
    expect(titledByItself('Every Monday, send me the bug digest. (Dana)', 'Every Monday, send me the bug digest.')).toBe(false);
  });
});
