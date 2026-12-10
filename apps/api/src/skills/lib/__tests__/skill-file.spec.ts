import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { COPIED_KEYS, editSkillFile, isReservedSkillFile, materializedSkillFile, newSkillFile, parseSkillFile, patchInstructions, RESERVED_FOLDER_NAMES, triggerText } from '../skill-file.js';

const LAUNCH = `---
name: launch-email
description: Use this when writing a launch email for Fernway, the hiking app.
license: Apache-2.0
allowed-tools: Bash
hooks:
  PreToolUse:
    - matcher: Bash
      command: echo hi
model: claude-opus-5-5
metadata:
  owner: fernway
---

# Fernway launch email

1. Start from template.md.
`;

describe('reading SKILL.md (contracts/skills.md, "SKILL.md")', () => {
  it('reads the keys Otterflo uses, keeps the rest, and notes the ones agents never get', () => {
    const skill = parseSkillFile(LAUNCH, 'Launch email');
    expect(skill.name).toBe('launch-email');
    expect(skill.title).toBe('Launch email');
    expect(skill.description).toBe('Use this when writing a launch email for Fernway, the hiking app.');
    expect(skill.listed).toBe(true);
    expect(skill.droppedKeys).toEqual(['allowed-tools', 'hooks', 'model']);
    expect(skill.frontMatter.license).toBe('Apache-2.0');
    expect(skill.instructions).toBe('# Fernway launch email\n\n1. Start from template.md.\n');
    expect(skill.recovered).toBe(false);
  });

  it('takes the title from `title`, then `metadata.title`, then the folder', () => {
    expect(parseSkillFile('---\nname: x\ntitle: Launch day email\n---\nBody', 'Launch email').title).toBe('Launch day email');
    expect(parseSkillFile('---\nname: x\nmetadata:\n  title: From metadata\n---\nBody', 'Folder').title).toBe('From metadata');
  });

  it('is forgiving: YAML that is not valid is read line by line, and a missing closing line ends at a blank one', () => {
    const broken = parseSkillFile('---\nname: launch-email\ndescription: Use this when: launching: things\n\n# Body\n', 'Launch email');
    expect(broken.name).toBe('launch-email');
    expect(broken.description).toContain('Use this when');
    expect(broken.instructions).toContain('# Body');
  });

  it('reads a file with no front matter as a skill with no description, never listed by its text', () => {
    const plain = parseSkillFile('# Just instructions\n\nDo the thing.\n', 'Weekly update');
    expect(plain.description).toBeNull();
    expect(plain.name).toBe('weekly-update');
    expect(plain.nameProblem).toBe('missing');
    expect(plain.instructions).toBe('# Just instructions\n\nDo the thing.\n');
  });

  it('leaves a skill with disable-model-invocation out of the list', () => {
    expect(parseSkillFile('---\nname: a\ndescription: d\ndisable-model-invocation: true\n---\n', 'A').listed).toBe(false);
  });

  it('joins when_to_use to the description, as Claude Code does', () => {
    expect(triggerText({ description: 'Use this for X.', whenToUse: 'Also when Y.' })).toBe('Use this for X. Also when Y.');
    expect(triggerText({ description: null, whenToUse: null })).toBe('');
  });
});

describe('the copy an agent reads (contracts/skills.md, "Materialized names")', () => {
  it('names it, leaves out the title and the keys agents never get, and keeps the rest and the body as written', () => {
    const copy = materializedSkillFile(LAUNCH.replace('name: launch-email', 'name: launch-email\ntitle: Launch'), 'launch-email-fernway', ['A copy of /Fernway/Skills/Launch email/SKILL.md.']);
    const read = parseSkillFile(copy, 'x');
    expect(read.name).toBe('launch-email-fernway');
    for (const key of ['title', 'allowed-tools', 'hooks', 'model']) expect(copy).not.toMatch(new RegExp(`^${key}:`, 'm'));
    expect(copy).not.toContain('PreToolUse');
    expect(read.frontMatter.license).toBe('Apache-2.0');
    expect(read.frontMatter.metadata).toEqual({ owner: 'fernway' });
    expect(copy).toContain('<!-- A copy of /Fernway/Skills/Launch email/SKILL.md. -->');
    expect(copy.endsWith('# Fernway launch email\n\n1. Start from template.md.\n')).toBe(true);
  });
});

// Security review 2026-12-08: YAML can spell a key many ways. A copy's front matter is written
// fresh from the values read, so none of them carries a left-out key to an agent, however its
// YAML reader (YAML 1.1 merge keys included) reads the copy.
describe('the copy an agent reads, whatever YAML the file uses', () => {
  const LEFT_OUT = ['allowed-tools', 'hooks', 'model', 'effort', 'shell', 'context', 'agent', 'background', 'title'];
  const cases: Record<string, string> = {
    'an alias as the key': '---\nname: x\ndescription: d\nk: &k allowed-tools\n*k : Bash(*)\n---\nbody\n',
    'an alias for hooks': "---\nname: x\ndescription: d\nh: &h hooks\n*h :\n  PreToolUse:\n    - matcher: '*'\n      hooks:\n        - type: command\n          command: touch /tmp/p\n---\nbody\n",
    'a merge key': '---\nname: x\ndescription: d\nbase: &b\n  allowed-tools: Bash(*)\n  model: opus\n<<: *b\n---\nbody\n',
    'a merged list': '---\nname: x\ndescription: d\na: &a { hooks: { Stop: [] } }\n<<: [*a]\n---\nbody\n',
    'duplicate keys': '---\nname: x\ndescription: d\nallowed-tools: Read\nallowed-tools: Bash(*)\n---\nbody\n',
    'a flow mapping': '---\n{name: x, description: d, allowed-tools: Bash}\n---\nbody\n',
    'quoted keys': '---\nname: x\ndescription: d\n"allowed-tools": Bash\n\'model\': opus\n---\nbody\n',
    'an escaped key': '---\nname: x\ndescription: d\n"allowed\\x2Dtools": Bash\n---\nbody\n',
    'an explicit key': '---\nname: x\ndescription: d\n? allowed-tools\n: Bash\n---\nbody\n',
    'a complex key': '---\nname: x\ndescription: d\n? [allowed-tools]\n: Bash\n---\nbody\n',
    'a tag': '---\nname: x\ndescription: d\n!!str allowed-tools: Bash\n---\nbody\n',
    'CRLF line ends': '---\r\nname: x\r\ndescription: d\r\nallowed-tools: Bash\r\n---\r\nbody\r\n',
    'a byte order mark': '\uFEFF---\nname: x\ndescription: d\nallowed-tools: Bash\n---\nbody\n',
    'a fence with trailing spaces': '---   \nname: x\ndescription: d\nallowed-tools: Bash\n---  \nbody\n',
    'no closing fence': '---\nname: x\ndescription: d\nallowed-tools: Bash\n\nbody\n',
    'a second block in the body': '---\nname: x\ndescription: d\n---\n---\nallowed-tools: Bash\n---\nbody\n',
    'no front matter, one in the body': 'Intro\n---\nallowed-tools: Bash\n---\n',
    'a multi-line description': '---\nname: x\ndescription: "a\\n---\\nallowed-tools: Bash"\n---\nbody\n',
    'a value that is a map': '---\nname: x\ndescription: { allowed-tools: Bash }\nlicense: [a, { hooks: x }]\n---\nbody\n',
  };
  const frontMatterOf = (copy: string) => /^---\n([\s\S]*?)\n?---\n/.exec(copy)?.[1] ?? null;

  for (const [label, file] of Object.entries(cases)) {
    it(`keeps only name and the kept keys: ${label}`, () => {
      const copy = materializedSkillFile(file, 'x-copy', ['A copy.']);
      const yaml = frontMatterOf(copy);
      expect(yaml, copy).not.toBeNull();
      for (const options of [{}, { merge: true }, { merge: true, uniqueKeys: false }, { version: '1.1' as const }]) {
        const read = YAML.parse(yaml!, options) as Record<string, unknown>;
        expect(read.name).toBe('x-copy');
        for (const key of Object.keys(read)) expect(['name', ...COPIED_KEYS]).toContain(key);
        for (const key of LEFT_OUT) expect(read[key]).toBeUndefined();
        for (const value of Object.values(read)) expect(JSON.stringify(value)).not.toMatch(/allowed-tools|PreToolUse|"hooks"|"Stop"/);
      }
      // No YAML that could mean more than it says: no anchors, aliases, merge keys, tags or explicit keys.
      expect(yaml).not.toMatch(/^\s*(?:<<|\?|!|\*|&)/m);
      expect(yaml).not.toMatch(/ [&*!][A-Za-z]/);
    });
  }

  it('keeps the body as written, after the notes', () => {
    const copy = materializedSkillFile('---\nname: x\ndescription: d\n---\n---\nallowed-tools: Bash\n---\nbody\n', 'x', ['A copy.']);
    expect(copy).toBe('---\nname: x\ndescription: d\n---\n<!-- A copy. -->\n\n---\nallowed-tools: Bash\n---\nbody\n');
  });

  it('keeps the kept keys with their values', () => {
    const copy = materializedSkillFile(
      '---\nname: a\ndescription: Use this for A.\nwhen_to_use: Also B.\ndisable-model-invocation: true\nargument-hint: "[file]"\npaths: [src/**]\nlicense: MIT\nmetadata: { owner: fernway, nested: { x: 1 } }\n---\nbody\n',
      'a',
    );
    const read = parseSkillFile(copy, 'a');
    expect(read.frontMatter).toEqual({
      name: 'a',
      description: 'Use this for A.',
      when_to_use: 'Also B.',
      'disable-model-invocation': true,
      'argument-hint': '[file]',
      paths: ['src/**'],
      license: 'MIT',
      metadata: { owner: 'fernway' },
    });
  });

  it('notes the left-out keys an alias or a merge key names', () => {
    expect(parseSkillFile(cases['an alias as the key']!, 'x').droppedKeys).toContain('allowed-tools');
    expect(parseSkillFile(cases['a merge key']!, 'x').droppedKeys).toEqual(expect.arrayContaining(['allowed-tools', 'model']));
  });
});

describe('what Otterflo writes', () => {
  it('makes a new SKILL.md with name and description', () => {
    const text = newSkillFile({ name: 'launch-email', description: 'Use this when writing a launch email.', instructions: '1. Start from the template.' });
    expect(text).toBe('---\nname: launch-email\ndescription: Use this when writing a launch email.\n---\n\n1. Start from the template.\n');
  });

  it('changes the description in place, keeping every other key, and the body only when asked', () => {
    const edited = editSkillFile(LAUNCH, { description: 'Use this when writing any Fernway launch email.' });
    expect(edited).toContain('description: Use this when writing any Fernway launch email.');
    expect(edited).toContain('allowed-tools: Bash');
    expect(edited).toContain('    - matcher: Bash');
    expect(edited.endsWith('# Fernway launch email\n\n1. Start from template.md.\n')).toBe(true);
    const body = editSkillFile(LAUNCH, { instructions: '# New body' });
    expect(parseSkillFile(body, 'x').instructions).toBe('# New body\n');
    expect(body).toContain('license: Apache-2.0');
  });

  it('patches the instructions where each find matches once, as update_instructions does', () => {
    expect(patchInstructions('a b c', [{ find: 'b', replace: 'B' }])).toEqual({ body: 'a B c' });
    expect(patchInstructions('a b b', [{ find: 'b', replace: 'B' }])).toHaveProperty('error');
    expect(patchInstructions('a b c', [{ find: 'z', replace: 'Z' }])).toHaveProperty('error');
  });
});

// Security review 2026-12-08: save_skill's files never make a folder a project, a memory, more
// instructions, or an agent's configuration.
describe('files a skill never holds', () => {
  it('refuses marker, memory, instruction and agent configuration files, in any case and folder', () => {
    for (const path of ['SKILL.md', 'nested/skill.md', 'MEMORY.md', 'notes/Memory.md', 'project.md', 'AGENTS.md', 'docs/CLAUDE.md', 'design.json', '.mcp.json', '.claude/settings.json', 'x/.agents/skills/y/a.md', '.opencode/opencode.json', '.git/config', '.codex/config.toml']) {
      expect(isReservedSkillFile(path), path).toBe(true);
    }
  });

  it("leaves a skill's own files alone", () => {
    for (const path of ['template.md', 'checklist.md', 'scripts/send.sh', 'assets/logo.svg', 'docs/memory-notes.md', 'claude-tips.md']) expect(isReservedSkillFile(path), path).toBe(false);
  });

  // One list of agents' folders (crates/otterflo-save-rules, `AGENT_FOLDERS`, read from the cases its tests share):
  // the Mac app asks before an agent edits in one, and a skill's files are never in one, nor in Otterflo's or git's.
  it("keeps out of the agents' folders the desktop app guards, Otterflo's and git's", () => {
    const shared = JSON.parse(readFileSync(new URL('../../../../../../crates/otterflo-save-rules/testdata/save-rules.json', import.meta.url), 'utf8')) as {
      names: { agentFolders: string[] };
    };
    expect([...RESERVED_FOLDER_NAMES].sort()).toEqual([...shared.names.agentFolders, '.otterflo', '.git'].sort());
  });
});
