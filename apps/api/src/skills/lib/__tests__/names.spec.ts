import { describe, expect, it } from 'vitest';
import { agentName, isSkillName, nameFrom, uniqueName, isUntitledName, nameForFirstTitle } from '../names.js';

describe('skill names (contracts/skills.md, "Names")', () => {
  it('makes a name from a title as the standard expects it', () => {
    expect(nameFrom('Launch email')).toBe('launch-email');
    expect(nameFrom('Hearth & Co. holiday email')).toBe('hearth-co-holiday-email');
    expect(nameFrom('Q1 planning')).toBe('q1-planning');
    expect(nameFrom('Café crème brûlée')).toBe('cafe-creme-brulee');
    expect(nameFrom('  --  ')).toBe('skill');
    expect(nameFrom('***')).toBe('skill');
  });

  it('cuts a long name at a hyphen, within 64 characters', () => {
    const name = nameFrom('A very long title that goes on and on about the launch email and its many follow ups for spring');
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name.endsWith('-')).toBe(false);
    expect(isSkillName(name)).toBe(true);
  });

  it("never gives a name Claude Code keeps for itself", () => {
    expect(nameFrom('Synced')).toBe('skill-synced');
    expect(nameFrom('anthropic skills thing')).toBe('skill-anthropic-skills-thing');
    expect(nameFrom('anthropic tools')).toBe('anthropic-tools');
    expect(nameFrom('Anthropic-Skills')).toBe('skill-anthropic-skills');
  });

  it('knows an id from a name people wrote', () => {
    expect(isSkillName('launch-email')).toBe(true);
    for (const bad of ['Launch Email', 'launch--email', '-launch', 'launch-', 'launch email', '', 'x'.repeat(65)]) expect(isSkillName(bad), bad).toBe(false);
  });

  it('numbers a name another skill in the same place has', () => {
    expect(uniqueName('launch-email', new Set())).toBe('launch-email');
    expect(uniqueName('launch-email', new Set(['launch-email']))).toBe('launch-email-2');
    expect(uniqueName('launch-email', new Set(['launch-email', 'launch-email-2']))).toBe('launch-email-3');
    expect(uniqueName('x'.repeat(64), new Set(['x'.repeat(64)])).length).toBeLessThanOrEqual(64);
  });

  it('gives agents the written name, one made from it, or one made from the folder', () => {
    expect(agentName('launch-email', 'Launch email')).toEqual({ name: 'launch-email', problem: null });
    expect(agentName('Launch Email', 'Whatever')).toEqual({ name: 'launch-email', problem: 'not_an_id' });
    expect(agentName(null, 'Weekly update')).toEqual({ name: 'weekly-update', problem: 'missing' });
    expect(agentName('synced', 'Sync')).toEqual({ name: 'skill-synced', problem: 'not_an_id' });
  });
});

describe('a new skill made untitled', () => {
  it('takes its name from its first real title, unique in its place', () => {
    expect(nameForFirstTitle('untitled-skill', 'Launch email', new Set())).toBe('launch-email');
    expect(nameForFirstTitle('untitled-skill-2', 'Launch email', new Set(['launch-email']))).toBe('launch-email-2');
  });

  it("keeps a name that was a person's own, and an untitled one while the title stays untitled", () => {
    expect(nameForFirstTitle('launch-email', 'Spring launch email', new Set())).toBeNull();
    expect(nameForFirstTitle('untitled-skill', 'Untitled skill 2', new Set())).toBeNull();
    expect(isUntitledName('untitled-skill-12')).toBe(true);
    expect(isUntitledName('untitled-skills')).toBe(false);
  });
});
