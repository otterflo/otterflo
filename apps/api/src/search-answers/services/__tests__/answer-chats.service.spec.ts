import { describe, expect, it } from 'vitest';
import { reachOf } from '../answer-chats.service.js';
import type { AnswerSource } from '../answer-sources.service.js';

const source = (fields: Partial<AnswerSource>): AnswerSource => ({
  n: 1,
  kind: 'file',
  title: 'x',
  path: null,
  nodeId: null,
  taskId: null,
  chatId: null,
  messageId: null,
  commentId: null,
  userId: null,
  teamId: null,
  status: null,
  url: null,
  passage: '',
  updatedAt: null,
  rootId: null,
  ...fields,
});

describe('who may read an answer opened as a chat', () => {
  it('records the folders of its files and tasks, and what its chat sources drew on', () => {
    const sources = [
      source({ kind: 'file', rootId: 'root-marketing' }),
      source({ kind: 'task', rootId: 'root-finance' }),
      source({ kind: 'chat', chatId: 'c1', messageId: 'm1' }),
      source({ kind: 'chat', chatId: 'c2', messageId: 'm2' }),
      source({ kind: 'person', userId: 'u1' }),
    ];
    const messages = [
      { id: 'm1', role: 'assistant', source_roots: ['root-sales'], source_uses: ['src1:default'], plugin_uses: ['acct1'] },
      { id: 'm2', role: 'user', source_roots: null, source_uses: null, plugin_uses: ['acct2'] },
    ];
    expect(reachOf(sources, messages)).toEqual({
      sourceRoots: ['root-finance', 'root-marketing', 'root-sales'],
      sourceUses: ['src1:default'],
      pluginUses: ['acct1', 'acct2'],
      sourceChats: ['c1', 'c2'],
    });
  });

  it('records the chats it quoted, and the chats its chat sources quoted in turn, so sharing it never shows them to someone they were not shared with', () => {
    const sources = [source({ kind: 'chat', chatId: 'c1', messageId: 'm1' }), source({ kind: 'chat', chatId: 'c3' }), source({ kind: 'file', rootId: 'root-sales' })];
    const messages = [{ id: 'm1', role: 'assistant', source_roots: [], source_uses: [], plugin_uses: [], source_chats: ['c9', 'c1'] }];
    expect(reachOf(sources, messages).sourceChats).toEqual(['c1', 'c3', 'c9']);
    expect(reachOf([source({ kind: 'file', rootId: 'root-sales' })], []).sourceChats).toEqual([]);
  });

  it('counts an agent message with nothing on record as every folder and source its person opens', () => {
    const reach = reachOf([source({ kind: 'chat', messageId: 'm1' })], [{ id: 'm1', role: 'assistant', source_roots: null, source_uses: null, plugin_uses: [] }]);
    expect(reach).toEqual({ sourceRoots: null, sourceUses: null, pluginUses: [], sourceChats: [] });
  });
});
