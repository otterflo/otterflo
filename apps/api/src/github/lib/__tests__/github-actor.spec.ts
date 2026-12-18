import { describe, expect, it } from 'vitest';
import { ACTION_WORDS, viaOtterflo, withAttribution } from '../github-actor.js';

describe('attribution of what the App writes for a person', () => {
  it('ends a comment through the App with "<name> via Otterflo"', () => {
    const actor = { kind: 'app' as const, userId: 'u1', name: 'Alex Morgan', attribution: viaOtterflo('Alex Morgan'), runId: null };
    expect(withAttribution('Looks good.\n\n', actor)).toBe('Looks good.\n\n---\nAlex Morgan via Otterflo');
  });

  it("leaves the person's own comments and agents' as they are", () => {
    expect(withAttribution('Mine.', { kind: 'person', userId: 'u1', name: 'Alex Morgan', login: 'alexmorgan', linkId: 'l1' })).toBe('Mine.');
    expect(withAttribution('By an agent.', { kind: 'app', userId: 'u1', name: 'Claude Code for Alex Morgan', attribution: null, runId: 'r1' })).toBe('By an agent.');
  });

  it('words every action', () => {
    expect(`Connect GitHub to ${ACTION_WORDS.approve.asYourself} as yourself.`).toBe('Connect GitHub to approve as yourself.');
    expect(`Connect GitHub to ${ACTION_WORDS.merge.asYourself} as yourself.`).toBe('Connect GitHub to merge this pull request as yourself.');
  });
});
