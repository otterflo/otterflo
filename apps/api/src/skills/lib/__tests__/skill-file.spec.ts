import { describe, expect, it } from 'vitest';
import { editSkillFile, materializedSkillFile, newSkillFile, parseSkillFile, patchInstructions, triggerText } from '../skill-file.js';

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
