import { describe, expect, it } from 'vitest';
import { givenNames, listLine, placeKey, type RunCandidate, rankSkills, shadows, skillsSection } from '../run-list.js';

const skill = (over: Partial<RunCandidate> & Pick<RunCandidate, 'id' | 'name' | 'scope'>): RunCandidate => ({
  title: over.name,
  teamId: null,
  projectId: null,
  where: 'Acme Studio',
  description: `Use this when ${over.name}.`,
  whenToUse: null,
  listed: true,
  match: 0,
  uses: 0,
  ...over,
});

describe('ranking (contracts/skills.md, "The list")', () => {
  it('ranks by match, then use, then place, ties by title', () => {
    const ranked = rankSkills([
      skill({ id: 'w', name: 'client-kickoff', scope: 'workspace' }),
      skill({ id: 'f', name: 'launch-email', scope: 'team', teamId: 'fern', where: 'Fernway', match: 0.4 }),
      skill({ id: 'p', name: 'weekly-update', scope: 'personal', where: 'Just for you' }),
      skill({ id: 's', name: 'client-report', scope: 'team', teamId: 'studio', where: 'Studio', uses: 12 }),
    ]);
    expect(ranked.map((r) => r.id)).toEqual(['f', 's', 'p', 'w']);
  });

  it("counts a task's own project first", () => {
    const ranked = rankSkills(
      [skill({ id: 'a', name: 'alpha', scope: 'project', projectId: 'other' }), skill({ id: 'b', name: 'beta', scope: 'project', projectId: 'mine' })],
      'mine',
    );
    expect(ranked[0]!.id).toBe('b');
  });
});

describe('the names a run gives its skills (contracts/skills.md, "Materialized names")', () => {
  it('gives the nearer scope the name, and keeps the shadowed one out', () => {
    const ranked = rankSkills([
      skill({ id: 'ws', name: 'launch-email', scope: 'workspace', match: 1 }),
      skill({ id: 'fern', name: 'launch-email', scope: 'team', teamId: 't1', where: 'Fernway' }),
      skill({ id: 'mine', name: 'weekly-update', scope: 'personal', where: 'Just for you' }),
      skill({ id: 'team-weekly', name: 'weekly-update', scope: 'team', teamId: 't1', where: 'Fernway' }),
    ]);
    const given = new Map(givenNames(ranked).map((g) => [g.id, g]));
    expect(given.get('fern')).toEqual({ id: 'fern', given: 'launch-email', shadowedBy: null });
    expect(given.get('ws')).toEqual({ id: 'ws', given: 'launch-email', shadowedBy: 'fern' });
    expect(given.get('mine')!.shadowedBy).toBeNull();
    expect(given.get('team-weekly')!.shadowedBy).toBe('mine');
  });

  it('gives siblings their place after the name, the higher ranked keeping it', () => {
    const ranked = rankSkills([
      skill({ id: 'fern', name: 'launch-email', scope: 'team', teamId: 't1', where: 'Fernway', match: 1 }),
      skill({ id: 'hearth', name: 'launch-email', scope: 'team', teamId: 't2', where: 'Hearth & Co.' }),
      skill({ id: 'proj', name: 'launch-email', scope: 'project', teamId: 't3', projectId: 'p', where: 'Studio · Spring' }),
    ]);
    const given = new Map(givenNames(ranked).map((g) => [g.id, g.given]));
    expect(given.get('fern')).toBe('launch-email');
    expect(given.get('hearth')).toBe('launch-email-hearth-co');
    expect(given.get('proj')).toBe('launch-email-studio-spring');
  });

  it("puts a project's skill before its own teamspace's", () => {
    expect(shadows({ scope: 'project', teamId: 't1' }, { scope: 'team', teamId: 't1' })).toBe(true);
    expect(shadows({ scope: 'project', teamId: 't2' }, { scope: 'team', teamId: 't1' })).toBe(false);
    expect(shadows({ scope: 'team', teamId: 't1' }, { scope: 'team', teamId: 't2' })).toBe(false);
  });

  it('reaches a shadowed skill by its place and name', () => {
    expect(placeKey({ scope: 'workspace', where: 'Acme Studio' })).toBe('workspace');
    expect(placeKey({ scope: 'team', where: 'Hearth & Co.' })).toBe('hearth-co');
  });
});

describe('the list in AGENTS.md and the guide', () => {
  it('names each skill, where it lives and when to use it, cut to 200 characters', () => {
    expect(listLine({ given: 'launch-email', where: 'Fernway', description: 'Use this when writing a launch email.', whenToUse: null })).toBe('- launch-email · Fernway · Use this when writing a launch email.');
    expect(listLine({ given: 'x', where: 'Y', description: 'a'.repeat(400), whenToUse: null }).length).toBeLessThan(220);
  });

  it('stays within its 1,000 tokens and 30 skills however many a workspace has (case 20)', () => {
    const skills = Array.from({ length: 200 }, (_, i) => ({ given: `skill-${i}`, where: 'Fernway', description: 'Use this when '.padEnd(190, 'x'), whenToUse: null }));
    const section = skillsSection({ skills, total: 200, native: false })!;
    expect(section.length).toBeLessThanOrEqual(4_000);
    expect(section.split('\n').filter((line) => line.startsWith('- ')).length).toBeLessThanOrEqual(30);
    expect(section).toMatch(/\d+ more: list_skills finds them\.$/);
  });

  it('is one line for agents that read skills from their own folder', () => {
    const section = skillsSection({ skills: [], total: 9, native: true, materialized: { count: 9, from: ['Fernway', 'Studio', 'your own'] } })!;
    expect(section).toBe("## Skills\n\nThis workspace's skills are in your skills folder (9, from Fernway, Studio and your own). Use them when a task matches; say which you used.");
  });

  it('is left out when a run gets no skills, and says how to make them when agents may', () => {
    expect(skillsSection({ skills: [], total: 0, native: false })).toBeNull();
    const making = skillsSection({ skills: [{ given: 'a', where: 'B', description: 'c', whenToUse: null }], total: 1, native: false, making: { save: true, offer: true } })!;
    expect(making).toContain('save_skill');
    expect(making).toContain('Save as a skill');
  });
});
