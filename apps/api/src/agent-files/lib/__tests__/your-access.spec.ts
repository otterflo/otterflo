import { describe, expect, it } from 'vitest';
import { askRules, runRules } from '../../../runs/lib/run-modes.js';
import { ACCESS_CHARS, type AccessFacts, fitLines, renderYourAccess, rulesLine } from '../your-access.js';

const facts = (over: Partial<AccessFacts> = {}): AccessFacts => ({
  personName: 'Alex Morgan',
  role: 'member',
  workspaceName: 'Acme',
  teams: ['Development', 'Marketing'],
  reach: { kind: 'person' },
  folders: [
    { path: '/General', canEdit: true },
    { path: '/Development', canEdit: true },
    { path: '/Marketing', canEdit: true },
  ],
  repos: [{ path: '/Development/web', repo: 'acme/web', branch: 'main' }],
  github: 'connected',
  databases: [{ name: 'Orders', folder: '/General', kind: 'postgres', audience: 'Everyone', masked: true }],
  plugins: [
    {
      name: 'Acme support inbox',
      handle: 'hello@acme.example',
      providerName: 'Email (IMAP)',
      whose: 'workspace',
      abilities: [
        { id: 'read', rule: 'allowed' },
        { id: 'send', rule: 'ask' },
        { id: 'delete', rule: 'off' },
      ],
    },
  ],
  secrets: ['SENTRY_DSN', 'STRIPE_TEST_KEY'],
  budgets: { runCents: 500, monthly: [{ name: 'Acme', limitCents: 50_000 }] },
  rules: runRules('auto', {}),
  mode: 'auto',
  cap: 'full_access',
  sandbox: false,
  ...over,
});

describe('renderYourAccess', () => {
  it('says who, then one line each: folders, repos, databases, plugins, secrets, budgets and rules', () => {
    const text = renderYourAccess(facts());
    const lines = text.split('\n');
    expect(lines[0]).toBe('Alex Morgan · member of Acme · teams Development, Marketing. Check live with workspace_map, describe_folder, list_sources and list_plugins.');
    expect(lines[1]).toBe('');
    expect(lines.slice(2)).toEqual([
      '- Folders: /General (can edit), /Development (can edit), /Marketing (can edit)',
      '- Repos: /Development/web · acme/web (main). Push with your own git; pull requests through open_pull_request (asks first)',
      '- Databases: Orders in /General (postgres, as Everyone; some columns are masked)',
      "- Plugins: Acme support inbox (Email (IMAP) · hello@acme.example, the workspace's): read Allowed, send Asks first, delete Off",
      '- Secrets Otterflo runs may use: SENTRY_DSN, STRIPE_TEST_KEY (names only; never in this folder)',
      '- Budgets: a run for you may spend up to $5.00; monthly: Acme $500.00',
      expect.stringMatching(
        /^- Rules: reading runs, writing files runs, .*queries run, plugin calls follow each account's rules, .*\. Mode: Auto \(Acme allows up to Full access\): changes that can be undone run; deleting, sending, spending and access changes ask first\. Go ahead with steps that can be undone without asking the person$/,
      ),
    ]);
  });

  it('says what each mode means: in Ask before changes, every change asks first', () => {
    const text = renderYourAccess(facts({ rules: runRules('ask_before_changes', {}), mode: 'ask_before_changes' }));
    expect(text).toMatch(/- Rules: reading runs, writing files asks first, restoring versions asks first, changing tasks asks first, queries ask first, .*making routines asks first, starting agents asks first, /);
    expect(text).toMatch(/Mode: Ask before changes \(Acme allows up to Full access\): every change asks first$/);
  });

  it('leaves out what the person has none of', () => {
    const text = renderYourAccess(facts({ teams: [], repos: [], databases: [], plugins: [], secrets: [], folders: [], budgets: { runCents: 500, monthly: [] } }));
    expect(text).toContain('· in General only.');
    expect(text).toContain('- Folders: none you can open');
    for (const gone of ['Repos', 'Databases', 'Plugins', 'Secrets']) expect(text).not.toContain(`- ${gone}`);
    expect(text).toContain('- Budgets: a run for you may spend up to $5.00; no monthly budgets');
  });

  it('lists the first 12 folders and 10 databases, then a count; past 10 plugin accounts, a count per provider', () => {
    const folders = Array.from({ length: 20 }, (_, i) => ({ path: `/Team ${String(i + 1).padStart(2, '0')}`, canEdit: i % 2 === 0 }));
    const databases = Array.from({ length: 14 }, (_, i) => ({ name: `DB${i + 1}`, folder: '/General', kind: 'postgres', audience: null, masked: false }));
    const plugins = Array.from({ length: 12 }, (_, i) => ({ name: `Box ${i}`, handle: `box${i}@acme.example`, providerName: i < 8 ? 'Email (IMAP)' : 'Notion', whose: 'yours' as const, abilities: [] }));
    const text = renderYourAccess(facts({ folders, databases, plugins }));
    expect(text).toContain('/Team 12 (read only), … and 8 more (workspace_map)');
    expect(text).not.toContain('/Team 13');
    expect(text).toContain('DB10 in /General (postgres, as the default audience), … and 4 more (list_sources)');
    expect(text).toContain("- Plugins: 12 accounts (Email (IMAP) 8, Notion 4); list_plugins shows each one's rules");
  });

  it('applies run_plugin_api over each ability: Off turns plugins off, Ask makes every call ask', () => {
    expect(renderYourAccess(facts({ rules: { run_plugin_api: 'off' } }))).toContain('- Plugins: off (your rules turn run_plugin_api off)');
    expect(renderYourAccess(facts({ rules: { run_plugin_api: 'ask' } }))).toContain('read Asks first, send Asks first, delete Off');
  });

  it("says when pull requests can't open", () => {
    expect(renderYourAccess(facts({ github: 'none' }))).toContain("GitHub isn't connected to Acme right now, so pull requests can't open");
  });

  it("describes a task run's reach, its pushes and its secrets", () => {
    const text = renderYourAccess(
      facts({
        reach: { kind: 'task', team: 'Marketing', folder: '/Marketing/Spring launch' },
        folders: [
          { path: '/General', canEdit: false },
          { path: '/Marketing', canEdit: true },
        ],
        budgets: { runCents: 250, monthly: [] },
        sandbox: true,
        rules: runRules('accept_edits', {}),
        mode: 'accept_edits',
        cap: 'accept_edits',
      }),
    );
    expect(text).toContain("This task's run reaches what everyone in Marketing can open, and changes files in /Marketing/Spring launch only.");
    expect(text).toContain('- Folders: /General (read only), /Marketing (can edit)');
    // Pushes of the conversation's own branch run with no rule set (contracts/github.md, "The push rule").
    expect(text).toContain('Pushes go through Otterflo (git_push runs)');
    expect(text).toContain('pull requests through open_pull_request (runs for your own branch, asks first for others)');
    expect(text).toContain('- Secrets this run may get: SENTRY_DSN, STRIPE_TEST_KEY');
    expect(text).toContain('- Budgets: this run may spend up to $2.50; no monthly budgets');
    expect(text).toMatch(
      /editing designs runs, searching and reading the web runs, shell commands ask first, editing code runs, pushing to GitHub runs, rewriting a pushed branch asks first, internet access in the sandbox is off\. Mode: Accept edits: file, task and code edits run; other changes ask first$/,
    );
  });

  it("says a shared chat's run reaches only what every reader can open", () => {
    expect(renderYourAccess(facts({ reach: { kind: 'chat', shared: true } }))).toContain('This chat is shared, so this run reaches only what everyone reading it can open.');
    expect(renderYourAccess(facts({ reach: { kind: 'chat', shared: false } }))).not.toContain('This chat is shared');
  });

  it('keeps the section within its budget, cutting the longest lines at a separator', () => {
    const plugins = Array.from({ length: 10 }, (_, i) => ({
      name: `A very long mailbox name ${i}`,
      handle: `a-very-long-mailbox-name-${i}@acme.example`,
      providerName: 'Email (IMAP)',
      whose: 'workspace' as const,
      abilities: ['read', 'draft', 'send', 'organize', 'delete'].map((id) => ({ id, rule: 'ask' as const })),
    }));
    const secrets = Array.from({ length: 30 }, (_, i) => `A_RATHER_LONG_SECRET_NAME_NUMBER_${i}`);
    const text = renderYourAccess(facts({ plugins, secrets }));
    expect(text.length).toBeLessThanOrEqual(ACCESS_CHARS);
    expect(text).toMatch(/- Plugins: .* …\n/);
    expect(text).toContain('- Rules: ');
  });
});

describe('rulesLine', () => {
  it('says each group once, with the mode applied by the caller', () => {
    expect(rulesLine({ write_file: 'allowed', convert_document: 'allowed', query_source: 'allowed' }, false)).toMatch(/^reading runs, writing files runs, .*queries run, /);
    expect(rulesLine({ '*': 'off' }, false)).toMatch(/^reading is off, writing files is off, .*queries are off/);
    // A group whose tools differ.
    expect(rulesLine({ list_files: 'off' }, false)).toMatch(/^reading varies by tool,/);
    expect(rulesLine({}, false)).not.toContain('shell');
  });
});

describe('fitLines', () => {
  it('leaves lines that fit alone', () => {
    expect(fitLines('head', ['- a', '- b'], 100)).toEqual(['- a', '- b']);
  });
});

describe('"Your access" for a run that plans first (contracts/agent-runs.md, "Plan first")', () => {
  it('says nothing changes until the plan is approved, and shows the rules it works by then', () => {
    // The files are written once, at the start: they carry the rules once the plan is approved, never the planning ones.
    const text = renderYourAccess(facts({ rules: runRules('auto', {}), mode: 'auto', sandbox: true, planFirst: true }));
    expect(text).toContain(
      '- Plan first: nothing changes until your person approves your plan (propose_plan). The rules below are the ones you work by once they approve it.',
    );
    expect(text.indexOf('- Plan first:')).toBeLessThan(text.indexOf('- Rules:'));
    const rules = text.split('\n').find((line) => line.startsWith('- Rules:'))!;
    expect(rules).not.toMatch(/\boff\b.*(shell|edit|git_push)/);
    expect(renderYourAccess(facts({ planFirst: false }))).not.toContain('Plan first');
  });
});

describe('"Your access" for a run in Ask (contracts/agent-runs.md, "Ask")', () => {
  it('says each change waits for the person, before the rules, which already ask', () => {
    const text = renderYourAccess(facts({ rules: askRules(runRules('auto', {})), mode: 'auto', sandbox: true, ask: true }));
    expect(text).toContain('- Ask: your person approves each change in this run. Every tool that changes something asks, whatever its rule below says; Off stays off.');
    expect(text.indexOf('- Ask:')).toBeLessThan(text.indexOf('- Rules:'));
    expect(renderYourAccess(facts({ ask: false }))).not.toContain('- Ask:');
  });
});
