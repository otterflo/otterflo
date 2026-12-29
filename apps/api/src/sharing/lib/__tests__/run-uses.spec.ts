import { describe, expect, it } from 'vitest';
import { readerFor, withChatFiles } from '../hidden-parts.js';
import { pluginReaderFor } from '../plugin-uses.js';
import { chatRunsHiddenFrom, type RunUsesReader } from '../run-uses.js';
import { sourceReaderFor } from '../source-uses.js';

const TEAMS = [
  { id: 't-general', name: 'General', key: 'GEN', rootId: 'root-general' },
  { id: 't-finance', name: 'Finance', key: 'FIN', rootId: 'root-finance' },
];
const CHAT = 'c1';
const run = (id: string, startedBy = 'alex') => ({ id, kind: 'chat', chatId: CHAT, startedBy });
const uses = (...rows: Array<[string, string, string]>) => async () => rows.map(([run_id, kind, use]) => ({ run_id, kind, use }));

/** Sam, who opens General only. */
const sam: RunUsesReader = {
  userId: 'sam',
  folders: () => withChatFiles(readerFor(TEAMS, { all: false, roots: new Set(['root-general']) }), { rootId: 'root-chat-files', name: `Chat files ${CHAT}` }),
  sources: async () => sourceReaderFor([], new Set()),
  plugins: async () =>
    pluginReaderFor([{ id: 'a-mail', name: 'Alex’s Gmail', handle: 'alex@acme.example', ownerKind: 'person', ownerUserId: 'alex', teamIds: [], general: false }], {
      userId: 'sam',
      manager: false,
      teamIds: new Set(['t-general']),
    }),
  chats: async (ids) => new Set(ids.filter((id) => id === 'c-shared')),
};

describe('chat runs whose words a reader doesn’t see', () => {
  it('hides the ones that used a folder they can’t open, and only those', async () => {
    const hidden = await chatRunsHiddenFrom(uses(['r1', 'root', 'root-general'], ['r2', 'root', 'root-general'], ['r2', 'root', 'root-finance']), sam, [run('r1'), run('r2'), run('r3')]);
    expect([...hidden]).toEqual(['r2']);
  });

  it('counts the chat’s own files as open to its readers', async () => {
    expect(await chatRunsHiddenFrom(uses(['r1', 'root', 'root-chat-files']), sam, [run('r1')])).toEqual(new Set());
  });

  it('hides the ones that used someone’s own account, a data source or a chat of someone else’s', async () => {
    const hidden = await chatRunsHiddenFrom(
      uses(['r1', 'account', 'a-mail'], ['r2', 'source', 's1:default:l1'], ['r3', 'chat', 'c-private'], ['r4', 'chat', 'c-shared']),
      sam,
      [run('r1'), run('r2'), run('r3'), run('r4')],
    );
    expect([...hidden]).toEqual(['r1', 'r2', 'r3']);
  });

  it('shows a run from before uses were kept to its person only', async () => {
    const rows = uses(['r1', 'unrecorded', ''], ['r2', 'unrecorded', '']);
    expect([...(await chatRunsHiddenFrom(rows, sam, [run('r1'), run('r2', 'sam')]))]).toEqual(['r1']);
  });

  it('leaves task runs to their own rule, and asks for nothing that no run used', async () => {
    const never = async () => {
      throw new Error('asked');
    };
    expect(await chatRunsHiddenFrom(never, sam, [{ ...run('r1'), kind: 'task' }])).toEqual(new Set());
    expect(await chatRunsHiddenFrom(uses(['r1', 'root', 'root-general']), { ...sam, sources: never, plugins: never, chats: never }, [run('r1')])).toEqual(new Set());
  });
});
