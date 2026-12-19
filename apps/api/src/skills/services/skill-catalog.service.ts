import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, notFound } from '../../common/lib/errors.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import type { AddCatalogSkillDto, SkillCatalogDto } from '../dto/skill-catalog.dto.js';
import type { SkillDto } from '../dto/skills.dto.js';
import { FakeCloudSkills } from '../lib/fake-cloud-skills.js';
import { type CatalogOrigin, CatalogSource, catalogCard, SKILL_CATALOG_PATH, type VerifiedSkill } from '../lib/skill-catalog.js';
import { parseSkillFile } from '../lib/skill-file.js';
import type { SkillScope } from '../lib/skill-types.js';
import { BUNDLED_SKILLS } from '../lib/verified-skills.js';
import { SkillAccessService } from './skill-access.service.js';
import { SkillWriterService } from './skill-writer.service.js';
import { SkillsService } from './skills.service.js';

/** How long the cloud gets to answer the list before the fallback is used. */
const CATALOG_TIMEOUT_MS = 10_000;

/**
 * Verified skills (contracts/skills-catalog.md): the list Otterflo writes and checks, from Otterflo
 * Cloud when the server is linked and from the copy bundled with the release otherwise, and adding
 * one to a workspace: a copy that remembers where it came from, Verified until someone edits it.
 */
@Injectable()
export class SkillCatalogService {
  /** The fake's side, when `OTTERFLO_CLOUD=fake`: the preview and tests read the list from it. */
  readonly fake: FakeCloudSkills | null;
  private readonly source: CatalogSource;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    private readonly skills: SkillsService,
    private readonly reader: SkillAccessService,
    private readonly writer: SkillWriterService,
  ) {
    if (cloud.fake) {
      this.fake = new FakeCloudSkills(cloud.fake, (cloud.seed().cloud as { skills?: unknown } | undefined)?.skills);
      this.fake.attach();
    } else {
      this.fake = null;
    }
    this.source = new CatalogSource({
      linked: async () => (await this.cloud.credentials()) !== null,
      fetch: async () => (await this.cloud.client.request({ method: 'GET', path: SKILL_CATALOG_PATH, timeoutMs: CATALOG_TIMEOUT_MS })).body,
      bundled: BUNDLED_SKILLS,
    });
  }

  /** The list now, and where it came from. */
  entries(): Promise<{ list: { version: string; skills: VerifiedSkill[] }; source: 'cloud' | 'bundled' }> {
    return this.source.list();
  }

  /** `GET …/skills/catalog`: each entry's card, with the copy of it the caller can open. */
  async list(actor: Actor, workspaceId: string): Promise<SkillCatalogDto> {
    const { reader } = await this.skills.open(actor, workspaceId);
    const { list, source } = await this.entries();
    const copies: Array<{ skill_id: string; catalog_id: string }> = await this.db.query(
      `SELECT "skill_id", "imported_from"->>'id' AS "catalog_id" FROM "skill_sources"
       WHERE "workspace_id" = $1 AND "gone_at" IS NULL AND "imported_from"->>'kind' = 'catalog'`,
      [reader.workspaceId],
    );
    const visible = copies.length ? new Set((await this.reader.read(reader, { ids: copies.map((row) => row.skill_id) })).map((row) => row.id)) : new Set<string>();
    const added = new Map<string, string>();
    for (const row of copies) if (visible.has(row.skill_id) && !added.has(row.catalog_id)) added.set(row.catalog_id, row.skill_id);
    return { version: list.version, source, skills: list.skills.map((entry) => catalogCard(entry, added.get(entry.id) ?? null)) };
  }

  /** `POST …/skills/catalog/:catalogId/add`: copies the entry into the place as a new skill, Verified. */
  async add(actor: Actor, workspaceId: string, catalogId: string, input: AddCatalogSkillDto): Promise<SkillDto> {
    this.skills.peopleOnly(actor);
    const { reader, slug } = await this.skills.open(actor, workspaceId);
    const { list } = await this.entries();
    const entry = list.skills.find((candidate) => candidate.id === catalogId);
    if (!entry) throw notFound("That verified skill isn't in the list.");
    const target = { scope: input.scope ?? ('workspace' as SkillScope), teamId: input.teamId ?? null, projectId: input.projectId ?? null };
    const place = await this.skills.placeFor(reader, target);
    if (await this.titleTaken(reader.workspaceId, place, entry.title)) throw conflict(`There's a skill called ${entry.title} there already.`);

    const parsed = parseSkillFile(entry.body, entry.id);
    const hasFrontMatter = Object.keys(parsed.frontMatter).length > 0;
    const origin: CatalogOrigin = { kind: 'catalog', id: entry.id, title: entry.title, category: entry.category, version: list.version, updatedAt: entry.updatedAt, skillVersion: null };
    const author = await this.skills.author(actor, reader.workspaceId);
    const write = await this.writer.create(
      reader.workspaceId,
      place,
      hasFrontMatter
        ? { title: entry.title, description: parsed.description ?? entry.summary, instructions: '', skillMd: entry.body, ...(parsed.writtenName ? { name: parsed.name } : {}) }
        : { title: entry.title, description: entry.summary, instructions: entry.body },
      author,
      { kind: 'import', importedFrom: origin },
    );
    // The SKILL.md's version now: the copy stays Verified while the skill is at it.
    await this.db.query(`UPDATE "skill_sources" SET "imported_from" = jsonb_set("imported_from", '{skillVersion}', to_jsonb($2::int)) WHERE "skill_id" = $1`, [write.skillId, write.version]);
    await this.db.query(
      `INSERT INTO "skill_changes" ("workspace_id", "skill_id", "kind", "status", "scope", "team_id", "project_id", "title", "name", "version", "reason", "by")
       VALUES ($1, $2, 'imported', 'saved', $3, $4, $5, $6, $7, $8, $9, $10)`,
      [reader.workspaceId, write.skillId, place.scope, place.teamId, place.projectId, write.title, write.name, write.version, null, JSON.stringify(author.by)],
    );
    const skill = await this.skills.found(reader, write.skillId);
    return (await this.skills.toDtos(reader, slug, [skill]))[0]!;
  }

  private async titleTaken(workspaceId: string, place: { scope: SkillScope; teamId: string | null; projectId: string | null; userId: string | null }, title: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(
      `SELECT 1 FROM "skills" WHERE "workspace_id" = $1 AND "scope" = $2 AND lower("title") = lower($3::text)
         AND ("team_id" IS NOT DISTINCT FROM $4) AND ("project_id" IS NOT DISTINCT FROM $5) AND ("scope" <> 'personal' OR "user_id" = $6)`,
      [workspaceId, place.scope, title, place.teamId, place.projectId, place.userId],
    );
    return rows.length > 0;
  }
}
