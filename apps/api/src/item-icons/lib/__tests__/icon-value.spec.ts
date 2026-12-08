import { describe, expect, it } from 'vitest';
import { checkIcon, isEmoji, parseIcon, readIcon } from '../icon-value.js';

describe('icon values (contracts/icons-and-design-links.md, "The value")', () => {
  it('reads emoji, curated icons and uploads', () => {
    expect(parseIcon('🎄')).toEqual({ kind: 'emoji', emoji: '🎄' });
    expect(parseIcon('🏔️')).toEqual({ kind: 'emoji', emoji: '🏔️' });
    expect(parseIcon('👩‍💻')).toEqual({ kind: 'emoji', emoji: '👩‍💻' });
    expect(parseIcon('🇺🇸')).toEqual({ kind: 'emoji', emoji: '🇺🇸' });
    expect(parseIcon(' icon:star:red ')).toEqual({ kind: 'icon', name: 'star', color: 'red' });
    expect(readIcon('upload:5B0C1E2A-0000-4000-8000-000000000001')).toBe('upload:5b0c1e2a-0000-4000-8000-000000000001');
  });

  it('reads anything else as no icon', () => {
    for (const value of ['', 'hello', 'a🎄', '🎄 🎄', 'icon:star', 'icon:Star:red', 'icon:star:red:x', 'upload:nope', 42, null, ['🎄'], '🎄'.repeat(17)]) {
      expect(parseIcon(value)).toBeNull();
    }
    expect(isEmoji('★')).toBe(false);
  });

  it('keeps a name it does not know when reading, and refuses it when a person sets it', () => {
    expect(readIcon('icon:spaceship:red')).toBe('icon:spaceship:red');
    expect(checkIcon('icon:spaceship:red')).toEqual({ error: expect.stringMatching(/isn't one of Otterflo's icons/) });
    expect(checkIcon('icon:star:purple')).toEqual({ error: expect.stringMatching(/icon colors/) });
    expect(checkIcon('nope')).toEqual({ error: expect.stringMatching(/isn't an icon/) });
    expect(checkIcon('icon:rocket:blue')).toEqual({ icon: 'icon:rocket:blue' });
  });
});
