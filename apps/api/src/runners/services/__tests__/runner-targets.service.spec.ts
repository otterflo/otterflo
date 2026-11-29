import { describe, expect, it } from 'vitest';
import { typedChatRefusal } from '../runner-targets.service.js';

const RUN = '3f8e1c2a-0000-4000-8000-000000000001';
const person = { apiKey: null, run: null };
const key = { apiKey: { id: 'key-1', name: 'Scripts', workspaceId: RUN }, run: null };
const agent = {
  apiKey: { id: `run:${RUN}`, name: 'Claude Code', workspaceId: RUN },
  run: { id: RUN, agent: { id: 'claude-code', name: 'Claude Code' }, expiresAt: new Date() },
};
const ONLY_CHATS = 'Antigravity runs on your Mac only for chats you type yourself.';

describe('an agent a Mac runs only for chats the person types', () => {
  it('takes a chat its person sends signed in, and nothing else', () => {
    expect(typedChatRefusal('antigravity', { kind: 'chat', routine: false, startedBy: person })).toBeNull();
    expect(typedChatRefusal('antigravity', { kind: 'task', routine: false, startedBy: person })).toBe(ONLY_CHATS);
    expect(typedChatRefusal('antigravity', { kind: 'chat', routine: true, startedBy: person })).toBe(ONLY_CHATS);
    expect(typedChatRefusal('antigravity', { kind: 'chat', routine: false, startedBy: key })).toBe(ONLY_CHATS);
    expect(typedChatRefusal('antigravity', { kind: 'chat', routine: false, startedBy: agent })).toBe(ONLY_CHATS);
  });

  it("leaves every other agent to the Mac's own checks", () => {
    for (const id of ['claude-code', 'codex', 'opencode', 'otterflo', 'no-such-agent']) {
      expect(typedChatRefusal(id, { kind: 'task', routine: true, startedBy: key })).toBeNull();
    }
  });
});
