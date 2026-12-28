import { MAX_INPUT_BYTES, redactInput } from '@otterflo/policy';
import { expandCase, readCases } from '@otterflo/policy/cases';
import { describe, expect, it } from 'vitest';
import {
  MAX_VIEW_ROOTS,
  cleanViewRoots,
  cleanApproval,
  cleanChangedFiles,
  cleanDelta,
  cleanError,
  cleanMessageDelivered,
  cleanMessageText,
  cleanPerson,
  cleanPlanEntries,
  cleanRouted,
  cleanStepFinished,
  cleanStepPaths,
  cleanStepStarted,
  cleanSummary,
  cleanUsedSources,
  MAX_PLAN_ENTRIES,
  MAX_STEP_PATHS,
  MAX_USED_AT_ONCE,
  redactedEventData,
  toldEvents,
} from '../run-event-data.js';

const id = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const HALF_EMOJI = '\uD83D';
// What Postgres refuses: NUL anywhere, and a lone surrogate inside jsonb.
const storable = (value: string) => !value.includes('\u0000') && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);

describe('run event data', () => {
  it("keeps a view.roots' distinct share root ids, at most 500, and nothing else", () => {
    const root = '7a1c2d3e-0000-4000-8000-00000000000a';
    expect(cleanViewRoots([root, root.toUpperCase(), 'Finance', 7, null])).toEqual([root]);
    expect(cleanViewRoots([])).toBeNull();
    expect(cleanViewRoots('7a1c2d3e-0000-4000-8000-00000000000a')).toBeNull();
    const many = Array.from({ length: 600 }, (_, i) => `7a1c2d3e-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(cleanViewRoots(many)).toHaveLength(MAX_VIEW_ROOTS);
  });

  it("keeps a recall.used's distinct looks at data sources, each with its levels, and nothing else", () => {
    const levels = 'a'.repeat(32);
    const key = `7a1c2d3e-0000-4000-8000-00000000000a:default:${levels}`;
    const look = { sourceId: '7a1c2d3e-0000-4000-8000-00000000000a', audienceId: null, levelsId: levels };
    expect(cleanUsedSources([key, key, `${look.sourceId}:default`, `Larkspur:default:${levels}`, `${look.sourceId}:default:'; DROP`, 7, null])).toEqual([look]);
    expect(cleanUsedSources(key)).toEqual([]);
    expect(cleanUsedSources(undefined)).toEqual([]);
    const many = Array.from({ length: 60 }, (_, i) => `7a1c2d3e-0000-4000-8000-${String(i).padStart(12, '0')}:default:${levels}`);
    expect(cleanUsedSources(many)).toHaveLength(MAX_USED_AT_ONCE);
  });

  it('drops NUL and replaces half an emoji in every text the runner sends', () => {
    const text = `a\u0000b${HALF_EMOJI}c`;
    expect(cleanDelta(text)).toBe('ab\uFFFDc');
    expect(cleanMessageText(text)).toBe('ab\uFFFDc');
    expect(cleanSummary(text)).toBe('ab\uFFFDc');
    expect(cleanError(text)).toBe('ab\uFFFDc');
    expect(cleanStepStarted({ stepId: text, tool: { name: text, server: text }, title: text })).toEqual({
      stepId: 'ab\uFFFDc',
      tool: { name: 'ab\uFFFDc', server: 'ab\uFFFDc' },
      title: 'ab\uFFFDc',
    });
    expect(cleanChangedFiles([`/General/${text}.md`])).toEqual(['/General/ab\uFFFDc.md']);
    expect(cleanPerson({ userId: text, name: text })).toEqual({ userId: 'ab\uFFFDc', name: 'ab\uFFFDc' });
    expect(cleanPerson({ name: 'nobody' })).toBeNull();
  });

  it("keeps a plan's items with ACP's statuses, the whole plan each time", () => {
    expect(
      cleanPlanEntries([
        { content: '  Read the brief ', priority: 'high', status: 'completed' },
        { content: `Draft ${HALF_EMOJI}the post`, status: 'in_progress' },
        { content: 'Ask for review', status: 'cancelled' },
        { content: ' ', status: 'pending' },
        { status: 'pending' },
        'Write it',
        null,
      ]),
    ).toEqual([
      { content: 'Read the brief', status: 'completed' },
      { content: 'Draft \uFFFDthe post', status: 'in_progress' },
      { content: 'Ask for review', status: 'pending' },
    ]);
    // An empty plan is a plan with nothing on it; anything else isn't a plan.
    expect(cleanPlanEntries([])).toEqual([]);
    expect(cleanPlanEntries({ content: 'x' })).toBeNull();
    expect(cleanPlanEntries(undefined)).toBeNull();
    const many = Array.from({ length: 150 }, (_, i) => ({ content: `Step ${i}`, status: 'pending' }));
    expect(cleanPlanEntries(many)).toHaveLength(MAX_PLAN_ENTRIES);
    expect(Array.from(cleanPlanEntries([{ content: 'x'.repeat(5000), status: 'pending' }])![0]!.content)).toHaveLength(2000);
  });

  it("keeps a step's workspace paths: absolute, clean, each once, and only when the runner sent a list", () => {
    expect(cleanStepPaths(['/Marketing/brand.md', '/Marketing/brand.md', 'relative.md', '/a/../etc/passwd', '/a/./b', `/x\u0000y`, 7, `/General/${HALF_EMOJI}.md`])).toEqual([
      '/Marketing/brand.md',
      '/General/\uFFFD.md',
    ]);
    expect(cleanStepPaths(Array.from({ length: 100 }, (_, i) => `/General/${i}.md`))).toHaveLength(MAX_STEP_PATHS);
    expect(cleanStepPaths([`/${'x'.repeat(5000)}`])).toEqual([]);
    expect(cleanStepPaths('/Marketing/brand.md')).toBeNull();
    const step = { stepId: 's1', tool: { name: 'read', server: 'sandbox' }, title: 'Read brand.md' };
    expect(cleanStepStarted({ ...step, paths: ['/Marketing/brand.md', '/tmp/../x'] })).toEqual({ ...step, paths: ['/Marketing/brand.md'] });
    expect(cleanStepStarted({ ...step, paths: [] })).toEqual({ ...step, paths: [] });
    expect(cleanStepStarted(step)).toEqual(step);
    // A script's call names the script's step, so the run view folds it under it.
    expect(cleanStepStarted({ ...step, stepId: 's1/1', parentStepId: 's1' })).toEqual({ ...step, stepId: 's1/1', parentStepId: 's1' });
    expect(cleanStepStarted({ ...step, parentStepId: 42 })).toEqual(step);
    expect(cleanStepFinished({ stepId: 's1', status: 'ok', summary: 'Done', paths: ['/Marketing/brand.md'] })).toEqual({
      stepId: 's1',
      status: 'ok',
      summary: 'Done',
      paths: ['/Marketing/brand.md'],
    });
    expect(cleanStepFinished({ stepId: 's1', status: 'ok', summary: 'Done' })).toEqual({ stepId: 's1', status: 'ok', summary: 'Done' });
  });

  it('cuts long text by characters, never through an emoji', () => {
    const summary = cleanSummary(`${'x'.repeat(1998)}😀😀😀`)!;
    expect(Array.from(summary)).toHaveLength(2000);
    expect(summary.endsWith('😀…')).toBe(true);
    expect(storable(summary)).toBe(true);
  });

  it("cleans an approval's input, keys too, and cuts one too large to show, flagged", () => {
    const approval = cleanApproval({
      id,
      tool: 'write_file',
      title: `Save ${HALF_EMOJI}`,
      input: { [`pa\u0000th`]: '/General/a.md', content: [`x\u0000y`, { deep: HALF_EMOJI }] },
    })!;
    expect(approval.title).toBe('Save \uFFFD');
    expect(approval.input).toEqual({ path: '/General/a.md', content: ['xy', { deep: '\uFFFD' }] });
    // jsonb refuses the escapes JSON.stringify writes for these.
    expect(JSON.stringify(approval)).not.toMatch(/\\u0000|\\ud8/i);
    // As much as fits in 64 KiB, marked so the card offers no Allow.
    expect(cleanApproval({ id, tool: 'write_file', input: { content: 'x'.repeat(70_000) } })!.input).toEqual({
      content: `${'x'.repeat(65_497)}…`,
      inputTruncated: true,
    });
  });

  it("keeps a write card that is too big, without its files' bytes, which it once stored with nothing on it", () => {
    const email = (contentBase64: unknown) => ({ to: ['riley@globex.example'], subject: 'Plans', text: 'Attached.', attachments: [{ filename: 'plans.pdf', contentBase64 }] });
    const plugin = (contentBase64: unknown) => ({ account: { id: 'a1', name: 'Acme Email' }, preview: { kind: 'email', subject: 'Plans' }, items: 1, inputs: [email(contentBase64)] });
    const card = (given: unknown) => cleanApproval({ id, tool: 'run_plugin_api', source: 'mcp', input: {}, plugin: given })!.plugin;
    const small = plugin(Buffer.alloc(48_000, 'a').toString('base64'));
    expect(card(small)).toEqual(small);
    expect(card(plugin(Buffer.alloc(150_000, 'a').toString('base64')))).toEqual({ ...plugin({ leftOut: 150_000 }), tooBig: true });
  });

  it("removes secrets from a runner's or the Mac app's card on its way in, which it once stored as they came", () => {
    // A card for one of the person's own MCP tools, as the Mac app sent it before it removed any key.
    const approval = cleanApproval({
      id,
      tool: 'create_issue',
      title: 'Use create_issue',
      source: 'worker',
      input: { api_key: 'lin_api_acme_1', headers: { Authorization: 'Bearer acme', Accept: 'application/json' }, title: 'Fix the login page', description: 'y'.repeat(70_000) },
    })!;
    expect(approval.input).toMatchObject({
      api_key: '[removed]',
      headers: { Authorization: '[removed]', Accept: 'application/json' },
      title: 'Fix the login page',
      inputTruncated: true,
    });
    const description = approval.input.description as string;
    expect(description.endsWith('…') && description.length > 60_000 && /^y+…$/.test(description)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(approval.input))).toBeLessThanOrEqual(MAX_INPUT_BYTES);
    // Whatever the source, and whatever shape: a list is kept as its value, none as {}.
    expect(cleanApproval({ id, tool: 'x', source: 'mcp', input: [{ token: 't' }] })!.input).toEqual({ value: [{ token: '[removed]' }] });
    expect(cleanApproval({ id, tool: 'x' })!.input).toEqual({});
  });

  // The rule every implementation follows (packages/policy/cases/redaction.json): what a runner, the
  // Mac app or a person's own runner sends comes out of the API's ingest as the rule says.
  it.each(readCases('redaction').cases.map((each) => [each.name, each] as const))('stores a card input as the shared case says: %s', (_name, each) => {
    expect(cleanApproval({ id, tool: 'write_file', input: expandCase(each.input) })!.input).toEqual(expandCase(each.output));
  });

  it('redacts the tool input of an event it sets aside, and leaves other events as they came', () => {
    const approval = { id, tool: 'shell', input: { command: 'deploy', apiKey: 'acme-key-1' } };
    expect(redactedEventData('approval.requested', { approval })).toEqual({ approval: { ...approval, input: { command: 'deploy', apiKey: '[removed]' } } });
    expect(redactedEventData('step.started', { stepId: 's1', input: { token: 't', path: '/a.md' } })).toEqual({ stepId: 's1', input: { token: '[removed]', path: '/a.md' } });
    expect(redactedEventData('step.started', { stepId: 's1' })).toBeNull();
    expect(redactedEventData('message.delta', { text: 'hi' })).toBeNull();
    expect(redactedEventData('approval.requested', { approval: 'odd' })).toBeNull();
    expect(redactInput(redactedEventData('step.started', { input: 'x'.repeat(70_000) })!.input)).toMatchObject({ inputTruncated: true });
  });

  it("reads the runner's message.delivered and nothing else (contracts/agent-runs.md, \"Messages while a run works\")", () => {
    expect(cleanMessageDelivered({ messageId: id.toUpperCase(), delivery: 'steer', via: 'steer', text: 'not kept' })).toEqual({ messageId: id, delivery: 'steer', via: 'steer' });
    expect(cleanMessageDelivered({ messageId: id, delivery: 'follow_up', via: 'prompt' })).toEqual({ messageId: id, delivery: 'follow_up', via: 'prompt' });
    expect(cleanMessageDelivered({ messageId: 'nope', delivery: 'steer', via: 'steer' })).toBeNull();
    expect(cleanMessageDelivered({ messageId: id, delivery: 'interrupt', via: 'steer' })).toBeNull();
    expect(cleanMessageDelivered({ messageId: id, delivery: 'steer' })).toBeNull();
  });
});

describe('what a message tells a run of', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, i) => `7a1c2d3e-0000-4000-8000-${String(i).padStart(12, '0')}`);

  it('goes into one event a kind, the folders alone as before, and none for nothing', () => {
    const [root, account] = ids(2) as [string, string];
    const look = `${root}:default:${'a'.repeat(32)}`;
    expect(toldEvents([root], [], [])).toEqual([{ type: 'recall.used', data: { roots: [root], chats: [] } }]);
    expect(toldEvents([root], [look], [account])).toEqual([
      { type: 'recall.used', data: { roots: [root], chats: [] } },
      { type: 'recall.used', data: { roots: [], sources: [look], chats: [] } },
      { type: 'plugin.used', data: { accounts: [account] } },
    ]);
    expect(toldEvents([], [], [])).toEqual([]);
  });

  it('is all there after each event is cut to what is kept of one', () => {
    const roots = ids(MAX_VIEW_ROOTS + 1);
    const looks = ids(MAX_USED_AT_ONCE * 2 + 1).map((id) => `${id}:default:${'a'.repeat(32)}`);
    const accounts = ids(MAX_USED_AT_ONCE + 1);
    const events = toldEvents(roots, looks, accounts);
    expect(events.flatMap(({ data }) => cleanViewRoots(data.roots) ?? [])).toEqual(roots);
    expect(events.flatMap(({ data }) => cleanUsedSources(data.sources)).map((look) => look.sourceId)).toEqual(ids(looks.length));
    const told = events.filter(({ type }) => type === 'plugin.used').map(({ data }) => data.accounts as string[]);
    expect(told.flat()).toEqual(accounts);
    expect(Math.max(...told.map((part) => part.length))).toBeLessThanOrEqual(MAX_USED_AT_ONCE);
  });
});

describe('model.routed', () => {
  it('keeps the model and a thinking level', () => {
    expect(cleanRouted({ model: { provider: 'anthropic', id: 'claude-opus-5-5' }, thinking: 'high', extra: 'x' })).toEqual({
      model: { provider: 'anthropic', id: 'claude-opus-5-5' },
      thinking: 'high',
    });
    expect(cleanRouted({ model: { provider: 'google', id: 'gemini-4-carbon' } })).toEqual({ model: { provider: 'google', id: 'gemini-4-carbon' }, thinking: null });
    expect(cleanRouted({ model: { provider: 'openai', id: 'gpt-6.2-sol' }, thinking: '<b>max</b>' })!.thinking).toBeNull();
  });

  it('drops data without a model', () => {
    expect(cleanRouted({})).toBeNull();
    expect(cleanRouted({ model: { provider: 'anthropic' } })).toBeNull();
    expect(cleanRouted({ model: { provider: 'anthropic', id: 'x'.repeat(200) } })).toBeNull();
    expect(cleanRouted({ model: 'anthropic/claude-opus-5-5' })).toBeNull();
  });
});
