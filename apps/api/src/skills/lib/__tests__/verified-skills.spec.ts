import { describe, expect, it } from 'vitest';
import { readSkillCatalog, SKILL_CATEGORIES } from '../skill-catalog.js';
import { MAX_DESCRIPTION, MAX_SKILL_MD_BYTES, parseSkillFile, SKILL_FILE } from '../skill-file.js';
import { scanSkill } from '../skill-scan.js';
import { BUNDLED_SKILLS } from '../verified-skills.js';

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

describe('the bundled verified skills', () => {
  it('has 12 to 30 skills with unique ids', () => {
    const ids = BUNDLED_SKILLS.skills.map((skill) => skill.id);
    expect(ids.length).toBeGreaterThanOrEqual(12);
    expect(ids.length).toBeLessThanOrEqual(30);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is what the cloud would answer: every entry survives the reader unchanged', () => {
    expect(readSkillCatalog(JSON.parse(JSON.stringify(BUNDLED_SKILLS)))).toEqual(BUNDLED_SKILLS);
  });

  it('files every skill under a known category', () => {
    for (const skill of BUNDLED_SKILLS.skills) expect(SKILL_CATEGORIES).toContain(skill.category);
  });

  it.each(BUNDLED_SKILLS.skills.map((skill) => [skill.id, skill] as const))('%s is a whole SKILL.md that passes the strict scan', (id, skill) => {
    const parsed = parseSkillFile(skill.body, skill.title);
    expect(parsed.writtenName).toBe(id);
    expect(parsed.nameProblem).toBeNull();
    expect(parsed.description).toBeTruthy();
    expect(parsed.description!.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
    expect(parsed.droppedKeys).toEqual([]);
    expect(Buffer.byteLength(skill.body)).toBeLessThan(MAX_SKILL_MD_BYTES);
    expect(words(parsed.instructions)).toBeGreaterThanOrEqual(150);
    expect(words(parsed.instructions)).toBeLessThanOrEqual(400);
    expect(skill.summary.length).toBeLessThanOrEqual(120);
    expect(scanSkill({ files: [{ path: SKILL_FILE, text: skill.body }], strict: true }).status).toBe('passed');
  });

  it('works with plugins by their provider ids, or the built-in lookups', () => {
    for (const skill of BUNDLED_SKILLS.skills) for (const id of skill.worksWith) expect(id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });
});
