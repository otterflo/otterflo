// Verified skills (contracts/skills-catalog.md): the list Otterflo writes and checks, read from
// Otterflo Cloud (`GET /v1/catalog/skills`) or the copy bundled with the release, and the record a
// copy in a workspace keeps of where it came from. Framework-free.

/** The cloud's route for the list. */
export const SKILL_CATALOG_PATH = '/v1/catalog/skills';

/** How long a list read from the cloud is used before it is read again. */
export const SKILL_CATALOG_TTL_MS = 10 * 60 * 1000;

/** After a failed read, how long the fallback is used before the cloud is asked again. */
export const CATALOG_RETRY_MS = 60 * 1000;

/** The categories a verified skill is filed under (contracts/skills-catalog.md, "Categories"). */
export const SKILL_CATEGORIES = ['sales', 'marketing', 'writing', 'research', 'engineering', 'support', 'design', 'finance', 'operations', 'data'] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

/** One verified skill, as the cloud and the bundled copy have it. */
export interface VerifiedSkill {
  /** Kebab-case, stable: a copy in a workspace remembers it. */
  id: string;
  title: string;
  category: SkillCategory;
  /** One sentence for its card. */
  summary: string;
  /** The plugins it works with: provider ids, or `lookups` for the built-in lookups. */
  worksWith: string[];
  /** The whole SKILL.md. */
  body: string;
  updatedAt: string;
}

export interface VerifiedSkillList {
  version: string;
  skills: VerifiedSkill[];
}

/** What a copy added from the list keeps in `skill_sources.imported_from`. */
export interface CatalogOrigin {
  kind: 'catalog';
  id: string;
  title: string;
  category: string;
  /** The list's version it was copied from. */
  version: string;
  /** The entry's `updatedAt` then. */
  updatedAt: string;
  /** The SKILL.md's version right after the copy: unchanged since while the skill's version is this. */
  skillVersion: number | null;
}

/** A skill's `catalog` field (contracts/skills-catalog.md, "The Skill's catalog field"). */
export interface SkillCatalogField {
  id: string;
  title: string;
  category: string;
  version: string;
  /** Unchanged since it was copied: Verified. Edited: the workspace's own (Custom, "based on <title>"). */
  verified: boolean;
}

const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const PROVIDER = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_BODY = 64 * 1024;

const str = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim() && value.length <= max ? value : null);

/** One entry as the contract has it, or null when it isn't. */
export function readVerifiedSkill(value: unknown): VerifiedSkill | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const id = typeof entry.id === 'string' && ID.test(entry.id) ? entry.id : null;
  const title = str(entry.title, 120);
  const category = typeof entry.category === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(entry.category) ? (entry.category as SkillCategory) : null;
  const summary = str(entry.summary, 300);
  const body = str(entry.body, MAX_BODY);
  const updatedAt = typeof entry.updatedAt === 'string' && !Number.isNaN(Date.parse(entry.updatedAt)) ? entry.updatedAt : null;
  const worksWith = Array.isArray(entry.worksWith) ? entry.worksWith.filter((item): item is string => typeof item === 'string' && PROVIDER.test(item)).slice(0, 10) : [];
  if (!id || !title || !category || !summary || !body || !updatedAt) return null;
  return { id, title: title.trim(), category, summary: summary.trim(), worksWith, body, updatedAt };
}

/** The cloud's answer as a list, malformed entries dropped (and a repeated id after its first), or null when it isn't one at all. */
export function readSkillCatalog(value: unknown): VerifiedSkillList | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.version !== 'string' || !body.version.trim() || !Array.isArray(body.skills)) return null;
  const seen = new Set<string>();
  const skills: VerifiedSkill[] = [];
  for (const raw of body.skills.slice(0, 500)) {
    const entry = readVerifiedSkill(raw);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    skills.push(entry);
  }
  return { version: body.version.trim().slice(0, 64), skills };
}

/** A source's `imported_from` as a catalog origin, or null for any other source. */
export function catalogOrigin(importedFrom: Record<string, unknown> | null | undefined): CatalogOrigin | null {
  if (!importedFrom || importedFrom.kind !== 'catalog' || typeof importedFrom.id !== 'string') return null;
  return {
    kind: 'catalog',
    id: importedFrom.id,
    title: typeof importedFrom.title === 'string' ? importedFrom.title : importedFrom.id,
    category: typeof importedFrom.category === 'string' ? importedFrom.category : '',
    version: typeof importedFrom.version === 'string' ? importedFrom.version : '',
    updatedAt: typeof importedFrom.updatedAt === 'string' ? importedFrom.updatedAt : '',
    skillVersion: typeof importedFrom.skillVersion === 'number' ? importedFrom.skillVersion : null,
  };
}

/** The Skill's `catalog` field: Verified while its SKILL.md is the version the copy made. */
export function catalogField(importedFrom: Record<string, unknown> | null | undefined, version: number): SkillCatalogField | null {
  const origin = catalogOrigin(importedFrom);
  if (!origin) return null;
  return { id: origin.id, title: origin.title, category: origin.category, version: origin.version, verified: origin.skillVersion !== null && origin.skillVersion === version };
}

/** The list's entry as its card shows it: everything but the body. */
export function catalogCard(entry: VerifiedSkill, added: string | null): Omit<VerifiedSkill, 'body'> & { added: string | null } {
  return { id: entry.id, title: entry.title, category: entry.category, summary: entry.summary, worksWith: entry.worksWith, updatedAt: entry.updatedAt, added };
}

/** Where the list is read from: Otterflo Cloud while the server has credentials, else the bundled copy. */
export interface CatalogSourceOptions {
  /** Whether the server can reach Otterflo Cloud now (it has credentials). */
  linked: () => Promise<boolean>;
  /** `GET /v1/catalog/skills`' body; throws when the cloud refuses or can't be reached. */
  fetch: () => Promise<unknown>;
  bundled: VerifiedSkillList;
  now?: () => number;
  ttlMs?: number;
}

/**
 * The verified skills list now (contracts/skills-catalog.md, "Where the list comes from"): the
 * cloud's, kept 10 minutes; on any failure the last good cloud copy, else the bundled one; a server
 * not linked (or `OTTERFLO_CLOUD=off`) gets the bundled one.
 */
export class CatalogSource {
  private cached: { list: VerifiedSkillList; at: number } | null = null;
  private pending: Promise<{ list: VerifiedSkillList; source: 'cloud' | 'bundled' }> | null = null;
  /** When the last read failed: no read again for a minute, so a cloud out of reach doesn't slow every page. */
  private failedAt: number | null = null;

  constructor(private readonly options: CatalogSourceOptions) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  async list(): Promise<{ list: VerifiedSkillList; source: 'cloud' | 'bundled' }> {
    if (!(await this.options.linked())) return { list: this.options.bundled, source: 'bundled' };
    if (this.cached && this.now() - this.cached.at < (this.options.ttlMs ?? SKILL_CATALOG_TTL_MS)) return { list: this.cached.list, source: 'cloud' };
    if (this.failedAt !== null && this.now() - this.failedAt < CATALOG_RETRY_MS) return this.fallback();
    // One read at a time: requests that come while it runs wait for it.
    this.pending ??= this.read().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async read(): Promise<{ list: VerifiedSkillList; source: 'cloud' | 'bundled' }> {
    try {
      const list = readSkillCatalog(await this.options.fetch());
      if (!list) throw new Error("The verified skills list isn't what the contract says.");
      this.cached = { list, at: this.now() };
      this.failedAt = null;
      return { list, source: 'cloud' };
    } catch {
      this.failedAt = this.now();
      return this.fallback();
    }
  }

  private fallback(): { list: VerifiedSkillList; source: 'cloud' | 'bundled' } {
    return this.cached ? { list: this.cached.list, source: 'cloud' } : { list: this.options.bundled, source: 'bundled' };
  }
}
