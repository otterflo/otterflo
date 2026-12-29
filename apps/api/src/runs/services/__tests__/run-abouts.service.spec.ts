import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { ChatMessage } from '../../../chats/entities/chat-message.entity.js';
import { type AboutThing, type AboutTold, type MessageAboutKind, type MessageAboutPart, storedAbout } from '../../../chats/lib/message-about.js';
import { AboutKindsService } from '../../../chats/services/about-kinds.service.js';
import type { Env } from '../../../config/lib/env.js';
import { readerFor, withMyFiles } from '../../../sharing/lib/hidden-parts.js';
import type { Run } from '../../entities/run.entity.js';
import { RunAboutsService } from '../run-abouts.service.js';

const NOT_OPEN = "Attached as what this message is about: something this run can't open. It may be gone, in someone's Private, or closed to some of the people who read this chat";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ENGINEERING, FINANCE, MOVED, OWN] = ['sr-engineering', 'sr-finance', 'sr-moved', 'sr-private-alex'];

/** A message of Alex's about a thing. */
const message = (id: string, kind: MessageAboutKind, thing: AboutThing, parts: MessageAboutPart[] = [], more: Partial<ChatMessage> = {}) =>
  ({ id, role: 'user', content: `About ${thing.name}`, authorUserId: 'alex', about: storedAbout(kind, thing, parts), ...more }) as ChatMessage;
const file = (nodeId: string, name: string, root = ENGINEERING): AboutThing => ({ id: nodeId, name, file: { nodeId, rootId: root }, uses: { roots: [root] } });

/** The service with stand-ins: what Alex opens, what the run reaches, what the storage service answers, and the events it records. */
function harness(options: { narrowed?: string[]; shared?: boolean; myFiles?: boolean; ownRoot?: string | null; tell?: (id: string) => AboutTold | null; counted?: Array<Record<string, string[]>>; failing?: boolean } = {}) {
  const events: Array<{ type: string; data: Record<string, unknown> }> = [];
  const nodes = new Map<string, { id: string; path: string; rootId: string } | 'down'>();
  const looked = { reach: 0, tokens: [] as unknown[] };
  const kinds = new AboutKindsService();
  const rules = { resolve: async () => null, visible: async (items: readonly unknown[]) => items.map(() => true) };
  kinds.set('node', rules);
  kinds.set('chat', rules);
  kinds.set('account', rules);
  kinds.set('database', rules);
  kinds.set('approval', { ...rules, tell: async (items) => items.map(({ id, said }) => ({ thing: said!, more: [`Attached with that card: ${id}`] })) });
  kinds.set('repo', { ...rules, tell: async (items) => items.map(({ id }) => options.tell?.(id) ?? null) });
  const own = options.ownRoot === undefined ? OWN : options.ownRoot;
  const reader = withMyFiles(readerFor([], { all: false, roots: new Set([ENGINEERING, FINANCE, MOVED]) }), { own, names: new Map() });
  const state = { failing: options.failing ?? false };
  const service = new RunAboutsService(
    kinds,
    {
      query: async (sql: string, [ids]: [string[]]) => {
        if (sql.includes('"run_roots"')) return options.counted ?? [];
        return ids.map((id) => ({ id }));
      },
    } as never,
    { reader: async () => (looked.reach++, reader), chatFiles: async () => null, peopleFiles: async () => ({ own, names: new Map() }) } as never,
    { reader: async () => ({ canSee: () => true }) } as never,
    { reader: async () => ({ canUse: (id: string) => id !== uuid(99) }) } as never,
    { issue: async (_actor: Actor, _workspace: string, _agent: unknown, asked: unknown) => (looked.tokens.push(asked), { token: 't' }) } as never,
    { narrowingFor: async () => ({ shared: options.shared ?? !!options.narrowed, roots: options.narrowed ?? null }) } as never,
    {
      appendEvent: async (_run: string, type: string, data: Record<string, unknown>) => {
        if (state.failing) throw new Error('down');
        events.push({ type, data });
      },
    } as never,
    { STORAGE_INTERNAL_URL: 'http://storage.test' } as Env,
  );
  vi.stubGlobal('fetch', async (url: string | URL) => {
    const node = nodes.get(decodeURIComponent(String(url).split('/').at(-1)!));
    if (node === 'down') throw new Error('down');
    return node ? Response.json(node) : Response.json({ error: { code: 'not_found', message: 'Gone.' } }, { status: 404 });
  });
  const run = { id: 'run-1', workspaceId: uuid(1), chatId: uuid(2), startedBy: 'alex', myFiles: options.myFiles ?? false } as Run;
  return { service, run, reading: () => service.for(run, {} as Actor), events, nodes, looked, state };
}

describe('RunAboutsService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('looks nothing up while no message says what it is about', async () => {
    const { reading, looked, events } = harness();
    const plain = { id: 'm1', role: 'user', content: 'Hi', about: null } as ChatMessage;
    expect(await reading().own([plain])).toEqual({ lines: [], files: new Map() });
    expect(await reading().earlier([plain])).toEqual(new Map());
    expect([looked.reach, looked.tokens, events]).toEqual([0, [], []]);
  });

  it('tells a file by its path now, and counts the folder it was in and the one it is in as used, once', async () => {
    const { reading, nodes, events, looked } = harness();
    nodes.set(uuid(10), { id: uuid(10), path: '/Moved/plan.md', rootId: MOVED });
    const abouts = reading();
    const { lines, files } = await abouts.own([message('m1', 'node', file(uuid(10), 'plan.md'), [{ kind: 'line', label: 'Ship it', text: 'Ship it in May' }])]);
    expect(lines).toEqual(['Attached as what this message is about: /Moved/plan.md, pointing at the line "Ship it". It says: "Ship it in May"']);
    expect([...files.keys()]).toEqual([uuid(10)]);
    expect(events).toEqual([{ type: 'recall.used', data: { roots: [ENGINEERING, MOVED], sources: [], chats: [] } }]);
    expect([...(await abouts.earlier([message('m0', 'node', file(uuid(10), 'plan.md'))])).values()]).toEqual(['Attached as what this message is about: /Moved/plan.md']);
    expect(events).toHaveLength(1);
    expect(looked.reach).toBe(1);
  });

  it('counts again only what the run hasn’t used, and never the chat it is in', async () => {
    const { reading, events } = harness({ counted: [{ roots: [], sources: [], accounts: [uuid(20)], chats: [] }] });
    await reading().own([
      message('m1', 'account', { id: uuid(20), name: 'Used', said: 'the account "Used"', uses: { accounts: [uuid(20)] } }),
      message('m2', 'chat', { id: uuid(2), name: 'This one', said: 'the chat "This one"', uses: { chats: [uuid(2)] } }),
    ]);
    expect(events).toEqual([]);
  });

  it('is told only what the run reaches: gone, out of reach, or not to be read right now', async () => {
    const { reading, nodes, events, looked } = harness({ narrowed: [ENGINEERING] });
    nodes.set(uuid(11), 'down');
    nodes.set(uuid(12), { id: uuid(12), path: '/Finance/raises.md', rootId: FINANCE });
    const one = async (about: ChatMessage) => (await reading().own([about])).lines;
    const quote: MessageAboutPart[] = [{ kind: 'line', label: 'Raise', text: 'Raise 40' }];
    expect(await one(message('m1', 'node', file(uuid(10), 'gone.md'), quote))).toEqual([NOT_OPEN]);
    expect(await one(message('m2', 'node', file(uuid(11), 'down.md'), quote))).toEqual([NOT_OPEN]);
    expect(await one(message('m3', 'node', file(uuid(12), 'raises.md', FINANCE), quote))).toEqual([NOT_OPEN]);
    expect(events).toEqual([]);
    // Looked up with what the run reaches, so a file that moved out of it isn't found.
    expect(looked.tokens).toEqual([{ runId: 'run-1', onlyRoots: [ENGINEERING] }, { runId: 'run-1', onlyRoots: [ENGINEERING] }]);
  });

  it('is told of a thing without a file only where the run reaches the folder it is in now', async () => {
    const repo = message('m1', 'repo', { id: 'mount', name: 'acme/api', uses: { roots: [ENGINEERING] } });
    const moved = harness({ narrowed: [ENGINEERING], tell: () => ({ thing: 'the repository acme/api', roots: [FINANCE] }) });
    expect((await moved.reading().own([repo])).lines).toEqual([NOT_OPEN]);
    expect(moved.events).toEqual([]);
    const reached = harness({ tell: () => ({ thing: 'the repository acme/api', roots: [FINANCE] }) });
    expect((await reached.reading().own([repo])).lines).toEqual(['Attached as what this message is about: the repository acme/api']);
    expect(reached.events).toEqual([{ type: 'recall.used', data: { roots: [ENGINEERING, FINANCE], sources: [], chats: [] } }]);
    const gone = harness({ tell: () => null });
    expect((await gone.reading().own([repo])).lines).toEqual([NOT_OPEN]);
  });

  it('tells nothing it couldn’t count, and counts it the next time', async () => {
    const { reading, events, state, nodes } = harness({ failing: true });
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    nodes.set(uuid(10), { id: uuid(10), path: '/Engineering/plan.md', rootId: ENGINEERING });
    const abouts = reading();
    const plan = message('m1', 'node', file(uuid(10), 'plan.md'), [{ kind: 'line', label: 'Ship it' }]);
    expect(await abouts.own([plan])).toEqual({ lines: [NOT_OPEN], files: new Map() });
    expect(logged).toHaveBeenCalledTimes(1);
    state.failing = false;
    expect((await abouts.own([plan])).lines).toEqual(['Attached as what this message is about: /Engineering/plan.md, pointing at the line "Ship it"']);
    expect(events).toEqual([{ type: 'recall.used', data: { roots: [ENGINEERING], sources: [], chats: [] } }]);
  });

  it('records what it counts in portions an event takes', async () => {
    const { reading, events } = harness();
    const ids = (from: number, count: number) => Array.from({ length: count }, (_, at) => uuid(from + at));
    const card = message('m1', 'approval', { id: 'card', name: 'Send', said: 'the card "Send"', uses: { accounts: ids(200, 60), chats: ids(300, 120) } });
    await reading().own([card]);
    expect(events.map(({ type, data }) => [type, Object.values(data).map((list) => (list as string[]).length)])).toEqual([
      ['plugin.used', [50]],
      ['plugin.used', [10]],
      ['recall.used', [0, 0, 50]],
      ['recall.used', [0, 0, 50]],
      ['recall.used', [0, 0, 20]],
    ]);
  });

  it('counts what its person could use in no chat as theirs alone', async () => {
    const unused = message('m1', 'account', { id: uuid(99), name: 'Ledger', said: 'the account "Ledger"', uses: { accounts: [uuid(99)] } });
    const line = 'Attached as what this message is about: the account "Ledger"';
    const mine = { type: 'recall.used', data: { roots: [OWN], sources: [], chats: [] } };
    const shared = harness({ shared: true });
    expect((await shared.reading().own([unused])).lines).toEqual([line]);
    expect(shared.events).toEqual([mine]);
    // Said before, in a chat others read: not told, so this run's answers stay everyone's.
    const later = harness({ shared: true });
    expect([...(await later.reading().earlier([unused])).values()]).toEqual([NOT_OPEN]);
    expect(later.events).toEqual([]);
    // In a chat of their own, or a run they let reach their own files, it is.
    for (const options of [{ shared: false }, { shared: true, myFiles: true }]) {
      const open = harness(options);
      expect([...(await open.reading().earlier([unused])).values()]).toEqual([line]);
      expect(open.events).toEqual([mine]);
    }
    // Without files of their own there is nothing to count it as.
    const none = harness({ ownRoot: null });
    expect((await none.reading().own([unused])).lines).toEqual([NOT_OPEN]);
  });

  it('tells one line for messages about the same thing, else each by its words', async () => {
    const { reading, nodes } = harness();
    nodes.set(uuid(10), { id: uuid(10), path: '/Engineering/plan.md', rootId: ENGINEERING });
    const [a, b] = [message('m1', 'node', file(uuid(10), 'plan.md')), message('m2', 'node', file(uuid(10), 'plan.md'))];
    expect((await reading().own([a, b])).lines).toEqual(['Attached as what this message is about: /Engineering/plan.md']);
    const pointed = message('m3', 'node', file(uuid(10), 'plan.md'), [{ kind: 'line', label: 'Ship it' }], { content: 'And\n"this"' });
    expect((await reading().own([a, pointed])).lines).toEqual([
      'Attached as what the message "About plan.md" is about: /Engineering/plan.md',
      'Attached as what the message "And \\"this\\"" is about: /Engineering/plan.md, pointing at the line "Ship it"',
    ]);
    // A message about nothing among them: whose the thing is has to be said.
    expect((await reading().own([a, { id: 'm4', role: 'user', content: 'Hi', about: null } as ChatMessage])).lines).toEqual(['Attached as what the message "About plan.md" is about: /Engineering/plan.md']);
  });

  it('tells what is in a card once, for three of its own messages at most, and of the last five earlier ones', async () => {
    const card = (n: number) => message(`m${n}`, 'approval', { id: `card-${n}`, name: `Card ${n}`, said: `the card "Card ${n}"` }, [{ kind: 'passage', label: 'It', text: 'x'.repeat(900) }]);
    const abouts = harness().reading();
    const { lines } = await abouts.own([card(1), card(2), card(1), card(3), card(4)]);
    expect(lines.map((line) => line.split('\n').slice(1))).toEqual([['Attached with that card: card-1'], ['Attached with that card: card-2'], [], ['Attached with that card: card-3'], []]);
    // More than three start this run: their quotes are as short as an earlier message's.
    expect(lines.every((line) => /"x{499}…"/.test(line.split('\n')[0]!))).toBe(true);
    const earlier = await abouts.earlier([card(10), card(11), card(12), card(13), card(14), card(15)]);
    expect([...earlier.keys()]).toEqual(['m10', 'm11', 'm12', 'm13', 'm14']);
    expect([...earlier.values()].some((line) => line.includes('Attached with that card'))).toBe(false);
    const alone = await harness().reading().earlier([card(10), card(11)]);
    expect([...alone.values()].map((line) => line.includes('Attached with that card'))).toEqual([true, false]);
    // Three or fewer: whole.
    expect((await harness().reading().own([card(1)])).lines[0]).toContain(`"${'x'.repeat(900)}"`);
  });

  describe('messages for the people in a chat', () => {
    const said = (id: string, more: Partial<ChatMessage>) => ({ id, role: 'user', content: `Words of ${id}`, authorUserId: 'casey', authorName: 'Casey Reed', about: null, attachments: [], forPeople: true, ...more }) as ChatMessage;
    const [plan, raises, brief] = [{ nodeId: uuid(10), rootId: ENGINEERING }, { nodeId: uuid(11), rootId: FINANCE }, { nodeId: uuid(12), rootId: ENGINEERING }];
    const kept = (h: ReturnType<typeof harness>) => {
      h.nodes.set(uuid(10), { id: uuid(10), path: '/Engineering/plan.md', rootId: ENGINEERING });
      h.nodes.set(uuid(11), { id: uuid(11), path: '/Finance/raises.md', rootId: FINANCE });
      h.nodes.set(uuid(12), { id: uuid(12), path: '/Engineering/Q1, brief.pdf', rootId: ENGINEERING });
      return h;
    };

    it('says who wrote what, oldest first, with what it is about and the files the run can open, counted as used', async () => {
      const { reading, events } = kept(harness({ narrowed: [ENGINEERING] }));
      const about = message('m2', 'node', file(uuid(10), 'plan.md'), [{ kind: 'line', label: 'Ship it' }], {
        content: 'This\nfirst', authorUserId: 'alex', authorName: 'Alex Morgan', forPeople: true, attachments: [{ ...plan, about: true }, raises, brief],
      });
      expect(await reading().said([about, said('m1', {})])).toEqual([
        'Attached from this chat: "Casey Reed" wrote to the others in it: "Words of m1"',
        'Attached from this chat: "Alex Morgan" wrote to the others in it: "This\\nfirst", with "/Engineering/Q1, brief.pdf" attached. It is about: /Engineering/plan.md, pointing at the line "Ship it"',
      ]);
      expect(events).toEqual([{ type: 'recall.used', data: { roots: [ENGINEERING], sources: [], chats: [] } }]);
    });

    it('looks nothing up for plain words', async () => {
      const { reading, looked, events } = harness();
      expect(await reading().said([said('m2', {}), said('m1', {})])).toHaveLength(2);
      expect([looked.reach, looked.tokens, events]).toEqual([0, [], []]);
    });

    it("gives a later run's history the files of these messages, which no run started with, and of no others", async () => {
      const { reading } = kept(harness());
      const sent = { ...said('m3', { attachments: [plan] }), forPeople: null } as ChatMessage;
      const both = message('m4', 'node', file(uuid(10), 'plan.md'), [], { forPeople: true, attachments: [{ ...plan, about: true }, brief] });
      expect([...(await reading().earlier([both, sent, said('m2', { attachments: [plan, raises] }), said('m1', {})]))]).toEqual([
        ['m4', 'Attached: "/Engineering/Q1, brief.pdf"\n\nAttached as what this message is about: /Engineering/plan.md'],
        ['m2', 'Attached: /Engineering/plan.md, /Finance/raises.md'],
      ]);
    });
  });
});
