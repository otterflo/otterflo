import { describe, expect, it } from 'vitest';
import { CATALOG_RETRY_MS, CatalogSource, catalogCard, catalogField, readSkillCatalog, SKILL_CATALOG_TTL_MS, type VerifiedSkillList } from '../skill-catalog.js';
import { BUNDLED_SKILLS } from '../verified-skills.js';

const entry = { id: 'weekly-update', title: 'Weekly update', category: 'operations', summary: 'The week in five lines.', worksWith: ['slack'], body: '---\nname: weekly-update\n---\n\nSteps.\n', updatedAt: '2026-12-19T00:00:00.000Z' };
const CLOUD: VerifiedSkillList = { version: '2026-12-20', skills: [entry as VerifiedSkillList['skills'][number]] };

describe('reading the cloud list', () => {
  it('keeps good entries and drops malformed ones and repeated ids', () => {
    const list = readSkillCatalog({
      version: '2026-12-20',
      skills: [entry, { ...entry }, { ...entry, id: 'Bad Id' }, { ...entry, id: 'no-category', category: 'astrology' }, { ...entry, id: 'no-body', body: '' }, { ...entry, id: 'bad-date', updatedAt: 'soon' }, null, 'text'],
    });
    expect(list?.skills.map((skill) => skill.id)).toEqual(['weekly-update']);
  });

  it('drops worksWith ids that are not provider ids', () => {
    expect(readSkillCatalog({ version: 'v', skills: [{ ...entry, worksWith: ['slack', 'Not Ok', 3, 'lookups'] }] })?.skills[0]?.worksWith).toEqual(['slack', 'lookups']);
  });

  it('is null for an answer that is not a list', () => {
    expect(readSkillCatalog(null)).toBeNull();
    expect(readSkillCatalog({ skills: [] })).toBeNull();
    expect(readSkillCatalog({ version: 'v', skills: 'none' })).toBeNull();
  });

  it("leaves the body out of an entry's card", () => {
    expect(catalogCard(CLOUD.skills[0]!, 'skill-1')).toEqual({ id: 'weekly-update', title: 'Weekly update', category: 'operations', summary: 'The week in five lines.', worksWith: ['slack'], updatedAt: entry.updatedAt, added: 'skill-1' });
  });
});

describe("a copy's catalog field", () => {
  const origin = { kind: 'catalog', id: 'research-a-company', title: 'Research a company', category: 'research', version: '2026-12-19', updatedAt: '2026-12-19T00:00:00.000Z', skillVersion: 1 };

  it('is Verified while the SKILL.md is the version the copy made', () => {
    expect(catalogField(origin, 1)).toEqual({ id: 'research-a-company', title: 'Research a company', category: 'research', version: '2026-12-19', verified: true });
  });

  it("is the workspace's own (not verified) once edited", () => {
    expect(catalogField(origin, 2)?.verified).toBe(false);
  });

  it('is not verified while the copy has no version yet', () => {
    expect(catalogField({ ...origin, skillVersion: undefined }, 1)?.verified).toBe(false);
  });

  it('is null for skills made, imported from GitHub or uploaded', () => {
    expect(catalogField(null, 1)).toBeNull();
    expect(catalogField({ kind: 'github', repo: 'acme-example/skills' }, 1)).toBeNull();
    expect(catalogField({ kind: 'upload', fileName: 'skills.zip' }, 1)).toBeNull();
  });
});

describe('where the list comes from', () => {
  function source(options: { linked?: boolean; answer?: () => unknown } = {}) {
    let now = 1_000_000;
    let reads = 0;
    const list = new CatalogSource({
      linked: async () => options.linked ?? true,
      fetch: async () => {
        reads++;
        return (options.answer ?? (() => CLOUD))();
      },
      bundled: BUNDLED_SKILLS,
      now: () => now,
    });
    return { list, reads: () => reads, tick: (ms: number) => (now += ms) };
  }

  it('is the bundled copy on a server that is not linked, without asking the cloud', async () => {
    const { list, reads } = source({ linked: false });
    expect(await list.list()).toEqual({ list: BUNDLED_SKILLS, source: 'bundled' });
    expect(reads()).toBe(0);
  });

  it("is the cloud's list on a linked server, read again after 10 minutes", async () => {
    const { list, reads, tick } = source();
    expect(await list.list()).toEqual({ list: CLOUD, source: 'cloud' });
    tick(SKILL_CATALOG_TTL_MS - 1);
    await list.list();
    expect(reads()).toBe(1);
    tick(1);
    await list.list();
    expect(reads()).toBe(2);
  });

  it('reads once for requests that come together', async () => {
    const { list, reads } = source();
    await Promise.all([list.list(), list.list(), list.list()]);
    expect(reads()).toBe(1);
  });

  it('falls back to the bundled copy when the cloud fails before it ever answered, and waits a minute to ask again', async () => {
    const { list, reads, tick } = source({
      answer: () => {
        throw new Error('unreachable');
      },
    });
    expect(await list.list()).toEqual({ list: BUNDLED_SKILLS, source: 'bundled' });
    await list.list();
    expect(reads()).toBe(1);
    tick(CATALOG_RETRY_MS);
    await list.list();
    expect(reads()).toBe(2);
  });

  it('keeps the last good cloud list when a later read fails or answers nonsense', async () => {
    let answer: unknown = CLOUD;
    const { list, tick } = source({
      answer: () => {
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    await list.list();
    tick(SKILL_CATALOG_TTL_MS);
    answer = new Error('503');
    expect(await list.list()).toEqual({ list: CLOUD, source: 'cloud' });
    tick(CATALOG_RETRY_MS);
    answer = { nonsense: true };
    expect(await list.list()).toEqual({ list: CLOUD, source: 'cloud' });
  });
});
