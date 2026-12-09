import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { isSkillFileName, MAX_SKILL_MD_BYTES, parseSkillFile, SKILL_FILE } from '../lib/skill-file.js';
import { SKILL_LIMITS, WORKSPACE_SKILLS_FOLDER } from '../lib/skill-types.js';
import { SkillIndexService } from './skill-index.service.js';

export interface WorkspaceSkillAuthor {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
}

/** A file of a workspace skill at its newest version. */
export interface WorkspaceSkillFileNow {
  path: string;
  version: number;
  content: Buffer;
  createdAt: Date;
  createdBy: WorkspaceSkillAuthor | null;
}

/** A relative path inside a skill's folder: plain segments, at most 3 folders deep. */
export function cleanSkillPath(path: string): string | null {
  const segments = path.replace(/\\/g, '/').split('/').filter((segment) => segment !== '');
  if (!segments.length || segments.length > SKILL_LIMITS.depth + 1) return null;
  if (segments.some((segment) => segment === '.' || segment === '..' || segment.includes('\0') || segment.length > 255)) return null;
  return segments.join('/');
}

/**
 * The workspace's own skills (contracts/skills.md, "The workspace's skills"): stored by Otterflo
 * in `workspace_skill_files`, every save of a file a new version, shown as `/Skills/<Title>/`.
 * Their index rows are written in the same step as each save.
 */
@Injectable()
export class WorkspaceSkillsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly index: SkillIndexService,
  ) {}

  /** A skill's files at their newest version (deleted ones left out). */
  async files(workspaceId: string, skillId: string, db: DataSource | EntityManager = this.db): Promise<WorkspaceSkillFileNow[]> {
    const rows: Array<{ path: string; version: number; content: Buffer; deleted: boolean; created_at: Date; created_by: WorkspaceSkillAuthor | null }> = await db.query(
      `SELECT DISTINCT ON ("path") "path", "version", "content", "deleted", "created_at", "created_by" FROM "workspace_skill_files"
       WHERE "workspace_id" = $1 AND "skill_id" = $2 ORDER BY "path", "version" DESC`,
      [workspaceId, skillId],
    );
    return rows.filter((row) => !row.deleted).map((row) => ({ path: row.path, version: row.version, content: row.content, createdAt: row.created_at, createdBy: row.created_by }));
  }

  /** A file's versions, newest first. */
  async versions(workspaceId: string, skillId: string, path = SKILL_FILE): Promise<Array<{ version: number; at: Date; by: WorkspaceSkillAuthor | null; reason: string | null; deleted: boolean }>> {
    const rows: Array<{ version: number; created_at: Date; created_by: WorkspaceSkillAuthor | null; reason: string | null; deleted: boolean }> = await this.db.query(
      `SELECT "version", "created_at", "created_by", "reason", "deleted" FROM "workspace_skill_files" WHERE "workspace_id" = $1 AND "skill_id" = $2 AND "path" = $3 ORDER BY "version" DESC`,
      [workspaceId, skillId, path],
    );
    return rows.map((row) => ({ version: row.version, at: row.created_at, by: row.created_by, reason: row.reason, deleted: row.deleted }));
  }

  /** One version of a file. */
  async read(workspaceId: string, skillId: string, path: string, version?: number): Promise<{ content: Buffer; version: number } | null> {
    const rows: Array<{ content: Buffer; version: number; deleted: boolean }> = await this.db.query(
      `SELECT "content", "version", "deleted" FROM "workspace_skill_files" WHERE "workspace_id" = $1 AND "skill_id" = $2 AND "path" = $3
       ${version ? 'AND "version" = $4' : ''} ORDER BY "version" DESC LIMIT 1`,
      version ? [workspaceId, skillId, path, version] : [workspaceId, skillId, path],
    );
    const row = rows[0];
    return row && !row.deleted ? { content: row.content, version: row.version } : null;
  }

  /** The titles the workspace's skills have now, in lower case. */
  private async titles(workspaceId: string, except?: string): Promise<Set<string>> {
    const rows: Array<{ title: string }> = await this.db.query(`SELECT "title" FROM "skills" WHERE "workspace_id" = $1 AND "scope" = 'workspace' AND "id" <> $2`, [workspaceId, except ?? randomUUID()]);
    return new Set(rows.map((row) => row.title.toLowerCase()));
  }

  /**
   * Saves files of a workspace skill (a new skill when `skillId` is null), each a new version, and
   * its index row. `baseVersion` is its SKILL.md's version the change was based on.
   */
  async save(input: {
    workspaceId: string;
    skillId: string | null;
    title: string;
    files: Array<{ path: string; content: Buffer | null }>;
    by: WorkspaceSkillAuthor;
    reason?: string | null;
    baseVersion?: number | null;
    restoredFrom?: number | null;
  }): Promise<{ skillId: string; version: number }> {
    const { workspaceId } = input;
    if (!input.skillId) {
      const count: Array<{ count: number }> = await this.db.query(`SELECT count(*)::int AS "count" FROM "skills" WHERE "workspace_id" = $1 AND "scope" = 'workspace'`, [workspaceId]);
      if ((count[0]?.count ?? 0) >= SKILL_LIMITS.perWorkspace) throw invalid(`The workspace has ${SKILL_LIMITS.perWorkspace} skills of its own, the most it can keep. Delete one first.`);
    }
    if ((await this.titles(workspaceId, input.skillId ?? undefined)).has(input.title.trim().toLowerCase())) throw conflict(`The workspace has a skill called ${input.title.trim()} already.`);
    const skillId = input.skillId ?? randomUUID();
    let version = 0;
    await this.db.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`workspace-skill:${skillId}`]);
      const before = await this.files(workspaceId, skillId, manager);
      const skillMd = before.find((file) => file.path === SKILL_FILE);
      if (input.baseVersion !== undefined && input.baseVersion !== null && skillMd && skillMd.version !== input.baseVersion) {
        throw conflict(`The skill changed since version ${input.baseVersion}: it is at version ${skillMd.version}. Read it again.`);
      }
      const after = new Map(before.map((file) => [file.path, file.content]));
      for (const file of input.files) {
        const path = cleanSkillPath(file.path);
        if (!path) throw invalid(`${file.path} isn't a path inside the skill's folder.`);
        if (file.content === null) after.delete(path);
        else after.set(isSkillFileName(path) ? SKILL_FILE : path, file.content);
      }
      if (!after.has(SKILL_FILE)) throw invalid('A skill needs its SKILL.md.');
      const total = [...after.values()].reduce((sum, content) => sum + content.length, 0);
      if (total > SKILL_LIMITS.workspaceSkillBytes) throw invalid(`A workspace skill holds at most ${SKILL_LIMITS.workspaceSkillBytes / 1024 / 1024} MiB.`);
      if (after.size - 1 > SKILL_LIMITS.files) throw invalid(`A skill holds at most ${SKILL_LIMITS.files} files besides SKILL.md.`);
      if ((after.get(SKILL_FILE)?.length ?? 0) > MAX_SKILL_MD_BYTES) throw invalid('SKILL.md holds at most 64 KiB.');
      for (const file of input.files) {
        const path = isSkillFileName(file.path) ? SKILL_FILE : cleanSkillPath(file.path)!;
        const last: Array<{ version: number }> = await manager.query(`SELECT max("version")::int AS "version" FROM "workspace_skill_files" WHERE "skill_id" = $1 AND "path" = $2`, [skillId, path]);
        const next = (last[0]?.version ?? 0) + 1;
        const old = before.find((existing) => existing.path === path);
        if (file.content !== null && old && old.content.equals(file.content) && path !== SKILL_FILE) continue;
        await manager.query(
          `INSERT INTO "workspace_skill_files" ("workspace_id", "skill_id", "path", "version", "content", "deleted", "reason", "restored_from", "created_by")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [workspaceId, skillId, path, next, file.content ?? Buffer.alloc(0), file.content === null, input.reason ?? null, path === SKILL_FILE ? (input.restoredFrom ?? null) : null, JSON.stringify(input.by)],
        );
        if (path === SKILL_FILE) version = next;
      }
      if (!version) version = skillMd?.version ?? 1;
      await this.writeRow(manager, workspaceId, skillId, input.title.trim(), input.by);
    });
    await this.index.notifyFor(workspaceId, { scope: 'workspace', rootId: null, userId: null });
    return { skillId, version };
  }

  /** The index row of a workspace skill, from its files now, with its scan. */
  async writeRow(manager: EntityManager, workspaceId: string, skillId: string, title: string, by: WorkspaceSkillAuthor | null): Promise<void> {
    const files = await this.files(workspaceId, skillId, manager);
    const skillMd = files.find((file) => file.path === SKILL_FILE);
    if (!skillMd) {
      await manager.query(`DELETE FROM "skills" WHERE "id" = $1`, [skillId]);
      return;
    }
    const text = new TextDecoder().decode(skillMd.content.subarray(0, MAX_SKILL_MD_BYTES));
    const parsed = parseSkillFile(text, title);
    const others = files.filter((file) => file.path !== SKILL_FILE);
    const texts = [{ path: SKILL_FILE, text }];
    for (const file of others) {
      const decoded = file.content.subarray(0, 8192).includes(0) ? null : new TextDecoder().decode(file.content);
      if (decoded !== null) texts.push({ path: file.path, text: decoded });
    }
    const sources: Array<{ kind: string }> = await manager.query(`SELECT "kind" FROM "skill_sources" WHERE "skill_id" = $1`, [skillId]);
    const scan = await this.index.scanTexts(workspaceId, texts, parsed.droppedKeys, !!sources[0] && sources[0].kind !== 'person');
    const key = createHash('sha256').update(files.map((file) => `${file.path}:${file.version}`).join(',')).digest('hex').slice(0, 32);
    await manager.query(
      `INSERT INTO "skills" ("id", "workspace_id", "skill_node_id", "root_id", "scope", "team_id", "project_id", "user_id", "path", "title", "name", "written_name",
         "description", "when_to_use", "listed", "front_matter", "dropped_keys", "files", "bytes", "version", "problem", "tsv", "updated_at", "updated_by", "indexed_at")
       VALUES ($1, $2, NULL, NULL, 'workspace', NULL, NULL, NULL, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
         to_tsvector('simple', $4 || ' ' || replace($5, '-', ' ') || ' ' || coalesce($7, '') || ' ' || coalesce($8, '')), $16, $17, now())
       ON CONFLICT ("id") DO UPDATE SET "path" = EXCLUDED."path", "title" = EXCLUDED."title", "name" = EXCLUDED."name", "written_name" = EXCLUDED."written_name",
         "description" = EXCLUDED."description", "when_to_use" = EXCLUDED."when_to_use", "listed" = EXCLUDED."listed", "front_matter" = EXCLUDED."front_matter",
         "dropped_keys" = EXCLUDED."dropped_keys", "files" = EXCLUDED."files", "bytes" = EXCLUDED."bytes", "version" = EXCLUDED."version", "problem" = EXCLUDED."problem",
         "tsv" = EXCLUDED."tsv", "updated_at" = EXCLUDED."updated_at", "updated_by" = EXCLUDED."updated_by", "indexed_at" = now()`,
      [
        skillId,
        workspaceId,
        `${WORKSPACE_SKILLS_FOLDER}/${title}`,
        title,
        parsed.name,
        parsed.writtenName,
        parsed.description,
        parsed.whenToUse,
        parsed.listed,
        JSON.stringify(parsed.frontMatter),
        parsed.droppedKeys,
        JSON.stringify(others.map((file) => ({ path: file.path, nodeId: null, version: file.version, size: file.content.length }))),
        files.reduce((sum, file) => sum + file.content.length, 0),
        skillMd.version,
        skillMd.content.length > MAX_SKILL_MD_BYTES ? 'SKILL.md is over 64 KiB: agents get its first 64 KiB.' : null,
        skillMd.createdAt,
        JSON.stringify(by ?? skillMd.createdBy),
      ],
    );
    await this.index.keepSource(manager, workspaceId, skillId, scan, skillMd.version, key, null);
  }

  /** Deletes a workspace skill: every file gets a deleted version, so Restore can bring it back. */
  async remove(workspaceId: string, skillId: string, by: WorkspaceSkillAuthor): Promise<void> {
    const files = await this.files(workspaceId, skillId);
    if (!files.length) throw notFound("That skill isn't there any more.");
    await this.db.transaction(async (manager) => {
      for (const file of files) {
        await manager.query(
          `INSERT INTO "workspace_skill_files" ("workspace_id", "skill_id", "path", "version", "content", "deleted", "created_by") VALUES ($1, $2, $3, $4, ''::bytea, true, $5)`,
          [workspaceId, skillId, file.path, file.version + 1, JSON.stringify(by)],
        );
      }
    });
    await this.index.removeSkill(workspaceId, skillId);
  }

  /** Brings a deleted workspace skill back: each file at its last version before the delete. */
  async undelete(workspaceId: string, skillId: string, title: string, by: WorkspaceSkillAuthor): Promise<void> {
    const rows: Array<{ path: string; version: number; content: Buffer }> = await this.db.query(
      `SELECT DISTINCT ON ("path") "path", "version", "content" FROM "workspace_skill_files"
       WHERE "workspace_id" = $1 AND "skill_id" = $2 AND NOT "deleted" ORDER BY "path", "version" DESC`,
      [workspaceId, skillId],
    );
    if (!rows.length) throw notFound("That skill can't be brought back.");
    await this.save({ workspaceId, skillId, title, files: rows.map((row) => ({ path: row.path, content: row.content })), by, reason: 'Restored' });
  }
}
