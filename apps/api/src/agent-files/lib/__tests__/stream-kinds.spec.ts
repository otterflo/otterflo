import { describe, expect, it } from 'vitest';
import { carries, kindsOf } from '../stream-kinds.js';

describe("what a stream of a person's events carries", () => {
  it('is named by `only`: github, chats, or both with a comma between', () => {
    expect(kindsOf('github')).toEqual(['github']);
    expect(kindsOf('chats')).toEqual(['chats']);
    expect(kindsOf('github,chats')).toEqual(['github', 'chats']);
    expect(kindsOf('chats, github,chats')).toEqual(['chats', 'github']);
  });

  it('is nothing `only` can name otherwise: one name it does not know spoils the list', () => {
    for (const only of [undefined, '', ',', 'github,', 'GitHub', 'github;chats', 'github chats', 'github,tasks', 'agent-files', 'constructor', ['github', 'chats'], { github: '1' }]) {
      expect(kindsOf(only)).toBeNull();
    }
  });

  it("is the kinds asked for alone, and without any the app's own events, never the chats'", () => {
    const types = ['agent-files', 'approval', 'github.changes.updated', 'chat.messages.updated'];
    const seen = (only?: string) => types.filter(carries(kindsOf(only)));
    expect(seen('github')).toEqual(['github.changes.updated']);
    expect(seen('chats')).toEqual(['chat.messages.updated']);
    expect(seen('github,chats')).toEqual(['github.changes.updated', 'chat.messages.updated']);
    expect(seen()).toEqual(['agent-files', 'approval', 'github.changes.updated']);
  });
});
