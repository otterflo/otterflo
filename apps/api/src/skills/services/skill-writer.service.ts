import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { decodeText } from '../../mcp/lib/paths.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { nameForFirstTitle, nameFrom, uniqueName } from '../lib/names.js';
import { editSkillFile, isReservedSkillFile, newSkillFile, parseSkillFile, patchInstructions, SKILL_FILE } from '../lib/skill-file.js';
import { SKILL_LIMITS, type SkillRow, type SkillScope } from '../lib/skill-types.js';
import { SkillIndexService } from './skill-index.service.js';
import { SkillStorageService } from './skill-storage.service.js';
import { cleanSkillPath, type WorkspaceSkillAuthor, WorkspaceSkillsService } from './workspace-skills.service.js';

/** The conventional folder new skills go in (a suggestion: the marker counts anywhere). */
export const SKILLS_FOLDER = 'Skills';

/** Where a new skill goes. */
export interface SkillPlace {
  scope: SkillScope;
  teamId?: string | null;
  projectId?: string | null;
  /** For `personal`: whose. */
  userId?: string | null;
}

/** Who makes a change, and with which access: a person's own, or an agent's for them (a run's token). */
export interface SkillAuthor {
  by: WorkspaceSkillAuthor;
  /** The storage session the change is made with (folder permissions decide). */
  files: StorageSession;
}

export interface SkillContent {
  title: string;
  description: string;
  instructions: string;
  files?: Array<{ path: string; content: string | Buffer }>;
  /** A name to keep (imports keep theirs): else made from the title. */
  name?: string | null;
  /** A SKILL.md as it came (imports): written as it is. */
  skillMd?: string | null;
}

/** What a change did: the skill, its SKILL.md's version before and after, and the other files' versions before. */
export interface SkillWrite {
  skillId: string;
  previousVersion: number | null;
  version: number;
  files: Array<{ path: string; nodeId: string | null; before: number | null }>;
  title: string;
  name: string;
}

/** A folder or file name from a title: no slashes or control characters, at most 120 characters. */
export function folderNameOf(title: string): string {
  const name = title
    .replace(/[\u0000-\u001f\u007f/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .trim();
  if (!name || name === '.' || name === '..') throw invalid('Give the skill a title.');
  return name;
}

const storageProblem = (error: unknown, what: string): unknown => {
  if (!(error instanceof StorageError)) return error;
  if (error.status === 403) return forbidden(`You can't change ${what}.`);
  if (error.status === 404) return notFound(`${what} isn't there any more.`);
  if (error.status === 409) return conflict(`${what}: ${error.message}`);
  return error;
};

/**
 * Writes skills (contracts/skills.md, "Making and improving skills"): a new skill folder with its
 * SKILL.md (`name` and `description`, then the instructions), changes to one in place (only
 * `name` and `description` in the front matter, every other key and the body's bytes kept),
 * files beside it, restores and deletes. Folder permissions decide, through the author's storage
 * session; the workspace's own skills go to Otterflo's store. The index is updated at once.
 */
@Injectable()
export class SkillWriterService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: SkillStorageService,
    private readonly index: SkillIndexService,
    private readonly workspaceSkills: WorkspaceSkillsService,
  ) {}

  /** The names skills have in a place: a teamspace with its projects, the workspace's, a person's own. */
  private async takenNames(workspaceId: string, place: SkillPlace, except?: string): Promise<Set<string>> {
    const params: unknown[] = [workspaceId, except ?? '00000000-0000-0000-0000-000000000000'];
    let where = `"scope" = 'workspace'`;
    if (place.scope === 'team' || place.scope === 'project') {
      params.push(place.teamId);
      where = `"team_id" = $3`;
    } else if (place.scope === 'personal') {
      params.push(place.userId);
      where = `"scope" = 'personal' AND "user_id" = $3`;
    }
    const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "skills" WHERE "workspace_id" = $1 AND "id" <> $2 AND ${where}`, params);
    return new Set(rows.map((row) => row.name));
  }

  /** The folder new skills of a place go in: `/<Team>/Skills`, `<project>/Skills`, `/Private/Skills`, made when missing. */
  private async skillsFolder(workspaceId: string, files: StorageSession, place: SkillPlace): Promise<StorageNode> {
    let parent: StorageNode | null = null;
    if (place.scope === 'team') {
      const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "teams" WHERE "workspace_id" = $1 AND "id" = $2`, [workspaceId, place.teamId]);
      if (!rows[0]) throw notFound("That team folder isn't there.");
      parent = await files.node(rows[0].root_id);
    } else if (place.scope === 'project') {
      const rows: Array<{ folder_node_id: string | null; path: string; root_id: string }> = await this.db.query(
        `SELECT "folder_node_id", "path", "root_id" FROM "project_index" WHERE "workspace_id" = $1 AND "id" = $2`,
        [workspaceId, place.projectId],
      );
      if (!rows[0]) throw notFound("That project isn't there.");
      parent = rows[0].folder_node_id ? await files.node(rows[0].folder_node_id) : await files.resolve(rows[0].path);
    } else if (place.scope === 'personal') {
      const root = place.userId ? await this.storage.personRoot(workspaceId, place.userId) : null;
      if (!root) throw notFound('Your Private folder isn\'t there yet: open Files once, then try again.');
      parent = await files.node(root);
    }
    if (!parent) throw forbidden("You can't write there.");
    const path = `${parent.path === '/' ? '' : parent.path}/${SKILLS_FOLDER}`;
    const existing = await files.resolve(path);
    if (existing?.kind === 'folder') return existing;
    if (existing) throw conflict(`${path} is a file, so new skills have no folder to go in.`);
    try {
      return await files.createFolder(parent.id, SKILLS_FOLDER);
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        const raced = await files.resolve(path);
        if (raced?.kind === 'folder') return raced;
      }
      throw storageProblem(error, path);
    }
  }

  /** Makes a skill. `409` when a folder of that title is there. */
  async create(workspaceId: string, place: SkillPlace, content: SkillContent, author: SkillAuthor, source: { kind: 'person' | 'agent' | 'import'; importedFrom?: unknown; runId?: string | null }): Promise<SkillWrite> {
    const title = folderNameOf(content.title);
    const name = content.name ? content.name : uniqueName(nameFrom(title), await this.takenNames(workspaceId, place));
    const skillMd =
      content.skillMd ?? newSkillFile({ name, description: content.description, instructions: content.instructions, title: title === content.title.trim() ? null : content.title.trim() });
    if (Buffer.byteLength(skillMd) > 64 * 1024) throw invalid('SKILL.md holds at most 64 KiB.');
    const extra = (content.files ?? []).map((file) => {
      const path = cleanSkillPath(file.path);
      if (!path || isReservedSkillFile(path)) throw invalid(`${file.path} isn't a file a skill can hold.`);
      return { path, content: typeof file.content === 'string' ? Buffer.from(file.content) : file.content };
    });
    if (extra.length > SKILL_LIMITS.files) throw invalid(`A skill holds at most ${SKILL_LIMITS.files} files besides SKILL.md.`);
    if (extra.reduce((sum, file) => sum + file.content.length, Buffer.byteLength(skillMd)) > SKILL_LIMITS.bytes) throw invalid('A skill holds at most 5 MiB.');

    if (place.scope === 'workspace') {
      const saved = await this.workspaceSkills.save({ workspaceId, skillId: null, title, files: [{ path: SKILL_FILE, content: Buffer.from(skillMd) }, ...extra], by: author.by, reason: null });
      await this.recordSource(workspaceId, saved.skillId, source, author.by);
      // Indexed in the save, before its source said who made it: the scan reads it again with the right line.
      await this.reindexWorkspaceSkill(workspaceId, saved.skillId, title, author.by);
      return { skillId: saved.skillId, previousVersion: null, version: saved.version, files: [], title, name };
    }

    const parent = await this.skillsFolder(workspaceId, author.files, place);
    const folderPath = `${parent.path}/${title}`;
    if (await author.files.resolve(folderPath)) throw conflict(`There's a skill called ${title} there already.`);
    let folder: StorageNode;
    try {
      folder = await author.files.createFolder(parent.id, title);
    } catch (error) {
      throw storageProblem(error, folderPath);
    }
    // Its source first, so the index scans it with the right line (an agent's or an import's: stricter).
    await this.recordSource(workspaceId, folder.id, source, author.by);
    try {
      for (const file of extra) await this.putFile(author.files, folder, file.path, file.content);
      await author.files.createFile(folder.id, SKILL_FILE, Buffer.from(skillMd), 'text/markdown');
    } catch (error) {
      await author.files.remove(folder.id).catch(() => undefined);
      throw storageProblem(error, folderPath);
    }
    const indexed = await this.reindexFolder(workspaceId, folder);
    return { skillId: folder.id, previousVersion: null, version: indexed?.version ?? 1, files: [], title, name };
  }

  /** Writes a file at a path inside a skill's folder, making its folders; returns its version before (null: new). */
  private async putFile(files: StorageSession, folder: StorageNode, path: string, content: Buffer): Promise<{ nodeId: string; before: number | null }> {
    const segments = path.split('/');
    let parent = folder;
    for (const segment of segments.slice(0, -1)) {
      const at = `${parent.path}/${segment}`;
      const existing = await files.resolve(at);
      parent = existing?.kind === 'folder' ? existing : await files.createFolder(parent.id, segment);
    }
    const name = segments.at(-1)!;
    const existing = await files.resolve(`${parent.path}/${name}`);
    const mediaType = /\.(md|markdown)$/i.test(name) ? 'text/markdown' : decodeText(content) !== null ? 'text/plain' : 'application/octet-stream';
    if (existing?.kind === 'file') {
      const saved = await files.saveContent(existing.id, existing.version ?? 1, content, mediaType);
      return { nodeId: saved.node.id, before: existing.version ?? null };
    }
    const made = await files.createFile(parent.id, name, content, mediaType);
    return { nodeId: made.node.id, before: null };
  }

  /** Who made a skill and how (contracts/skills.md, `skill_sources`). */
  async recordSource(workspaceId: string, skillId: string, source: { kind: 'person' | 'agent' | 'import'; importedFrom?: unknown; runId?: string | null }, by: WorkspaceSkillAuthor): Promise<void> {
    await this.db.query(
      `INSERT INTO "skill_sources" ("skill_id", "workspace_id", "kind", "by", "imported_from", "imported_at") VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT ("skill_id") DO UPDATE SET "kind" = EXCLUDED."kind", "by" = EXCLUDED."by", "imported_from" = EXCLUDED."imported_from", "imported_at" = EXCLUDED."imported_at", "gone_at" = NULL`,
      [
        skillId,
        workspaceId,
        source.kind,
        JSON.stringify({ ...by, runId: source.runId ?? null }),
        source.importedFrom ? JSON.stringify(source.importedFrom) : null,
        source.kind === 'import' ? new Date() : null,
      ],
    );
  }

  /** Reads a skill folder into the index now, as Otterflo's own write. */
  async reindexFolder(workspaceId: string, folder: Pick<StorageNode, 'id' | 'rootId'>): Promise<{ version: number } | null> {
    const place = await this.storage.placeOf(workspaceId, folder.rootId);
    if (!place) return null;
    await this.index.indexFolderId(workspaceId, place, folder.id, null);
    const rows: Array<{ version: number }> = await this.db.query(`SELECT "version" FROM "skills" WHERE "id" = $1`, [folder.id]);
    return rows[0] ?? null;
  }

  private async reindexWorkspaceSkill(workspaceId: string, skillId: string, title: string, by: WorkspaceSkillAuthor): Promise<void> {
    await this.db.transaction((manager) => this.workspaceSkills.writeRow(manager, workspaceId, skillId, title, by));
  }

  /** A skill's SKILL.md now, with its version. */
  async skillText(workspaceId: string, skill: Pick<SkillRow, 'id' | 'scope' | 'skillNodeId' | 'rootId'>, version?: number): Promise<{ text: string; version: number }> {
    if (skill.scope === 'workspace') {
      const read = await this.workspaceSkills.read(workspaceId, skill.id, SKILL_FILE, version);
      if (!read) throw notFound("That skill's SKILL.md isn't there.");
      return { text: new TextDecoder().decode(read.content), version: read.version };
    }
    const place = skill.rootId ? await this.storage.placeOf(workspaceId, skill.rootId) : null;
    if (!place || !skill.skillNodeId) throw notFound("That skill's SKILL.md isn't there.");
    const files = await this.storage.forRoot(workspaceId, place);
    const read = await files.readContent(skill.skillNodeId, version);
    return { text: new TextDecoder().decode(read.bytes), version: read.version ?? version ?? 1 };
  }

  /**
   * Changes a skill: its title (the folder's name, or the `title` key when it has one, never the
   * name), description and instructions in its SKILL.md, a patch to the instructions, and files
   * added or replaced. A stale `baseVersion` is a conflict.
   */
  async edit(
    workspaceId: string,
    skill: SkillRow,
    change: { title?: string; description?: string; instructions?: string; patch?: Array<{ find: string; replace: string }>; files?: Array<{ path: string; content: string | Buffer }>; baseVersion?: number | null; reason?: string | null },
    author: SkillAuthor,
  ): Promise<SkillWrite> {
    const current = await this.skillText(workspaceId, skill);
    if (change.baseVersion !== undefined && change.baseVersion !== null && change.baseVersion !== current.version) {
      throw conflict(`The skill changed since version ${change.baseVersion}: it is at version ${current.version}. Read it again.`);
    }
    // A new skill made untitled takes its name from its first title (lib/names.ts).
    const name =
      change.title !== undefined && skill.writtenName !== null ? nameForFirstTitle(skill.name, folderNameOf(change.title), await this.takenNames(workspaceId, skill, skill.id)) : null;
    const next = this.edited(current.text, skill, change, name);
    const extra = (change.files ?? []).map((file) => {
      const path = cleanSkillPath(file.path);
      if (!path || isReservedSkillFile(path)) throw invalid(`${file.path} isn't a file a skill can hold.`);
      return { path, content: typeof file.content === 'string' ? Buffer.from(file.content) : file.content };
    });
    const renamed = change.title !== undefined && folderNameOf(change.title) !== skill.title && skill.frontMatter.title === undefined ? folderNameOf(change.title) : null;

    if (skill.scope === 'workspace') {
      const saved = await this.workspaceSkills.save({
        workspaceId,
        skillId: skill.id,
        title: renamed ?? skill.title,
        files: [...(next !== current.text ? [{ path: SKILL_FILE, content: Buffer.from(next) }] : []), ...extra],
        by: author.by,
        reason: change.reason ?? null,
        baseVersion: current.version,
      });
      return { skillId: skill.id, previousVersion: current.version, version: saved.version, files: extra.map((file) => ({ path: file.path, nodeId: null, before: null })), title: renamed ?? skill.title, name: name ?? skill.name };
    }

    const folder = await author.files.node(skill.id);
    if (!folder) throw notFound("That skill's folder isn't there any more.");
    const before: SkillWrite['files'] = [];
    try {
      for (const file of extra) {
        const put = await this.putFile(author.files, folder, file.path, file.content);
        before.push({ path: file.path, nodeId: put.nodeId, before: put.before });
      }
      let version = current.version;
      if (next !== current.text) {
        const saved = await author.files.saveContent(skill.skillNodeId!, current.version, Buffer.from(next), 'text/markdown');
        version = saved.version.version;
      }
      if (renamed) await author.files.rename(skill.id, renamed);
      await this.reindexFolder(workspaceId, folder);
      return { skillId: skill.id, previousVersion: current.version, version, files: before, title: renamed ?? skill.title, name: name ?? skill.name };
    } catch (error) {
      throw storageProblem(error, skill.path);
    }
  }

  /** The SKILL.md a change makes (what a card shows as its diff). */
  edited(text: string, skill: Pick<SkillRow, 'title' | 'frontMatter'>, change: { title?: string; description?: string; instructions?: string; patch?: Array<{ find: string; replace: string }> }, name: string | null = null): string {
    let body: string | undefined = change.instructions;
    if (change.patch?.length) {
      const parsed = parseSkillFile(text, skill.title);
      const patched = patchInstructions(body ?? parsed.instructions, change.patch);
      if ('error' in patched) throw invalid(patched.error);
      body = patched.body;
    }
    const keepsTitleKey = skill.frontMatter.title !== undefined && change.title !== undefined;
    return editSkillFile(text, { description: change.description, instructions: body, ...(keepsTitleKey ? { title: change.title!.trim() } : {}), ...(name ? { name } : {}) });
  }

  /** A skill's SKILL.md back at an earlier version (a new version; Undo is this, with the version before). */
  async restore(workspaceId: string, skill: SkillRow, version: number, author: SkillAuthor, reason?: string | null): Promise<SkillWrite> {
    if (skill.scope === 'workspace') {
      const old = await this.workspaceSkills.read(workspaceId, skill.id, SKILL_FILE, version);
      if (!old) throw notFound(`The skill has no version ${version}.`);
      const saved = await this.workspaceSkills.save({ workspaceId, skillId: skill.id, title: skill.title, files: [{ path: SKILL_FILE, content: old.content }], by: author.by, reason: reason ?? `Restored version ${version}`, restoredFrom: version });
      return { skillId: skill.id, previousVersion: skill.version, version: saved.version, files: [], title: skill.title, name: skill.name };
    }
    try {
      const restored = await author.files.restore(skill.skillNodeId!, version);
      await this.reindexFolder(workspaceId, { id: skill.id, rootId: skill.rootId! });
      return { skillId: skill.id, previousVersion: skill.version, version: restored.version.version, files: [], title: skill.title, name: skill.name };
    } catch (error) {
      throw storageProblem(error, skill.path);
    }
  }

  /** Writes a skill's SKILL.md whole, as given (an update from where it was imported). */
  async replaceSkillFile(workspaceId: string, skill: SkillRow, text: string, author: SkillAuthor): Promise<number> {
    if (skill.scope === 'workspace') {
      return (await this.workspaceSkills.save({ workspaceId, skillId: skill.id, title: skill.title, files: [{ path: SKILL_FILE, content: Buffer.from(text) }], by: author.by })).version;
    }
    const current = await this.skillText(workspaceId, skill);
    if (current.text === text) return current.version;
    try {
      const saved = await author.files.saveContent(skill.skillNodeId!, current.version, Buffer.from(text), 'text/markdown');
      await this.reindexFolder(workspaceId, { id: skill.id, rootId: skill.rootId! });
      return saved.version.version;
    } catch (error) {
      throw storageProblem(error, skill.path);
    }
  }

  /** Puts files a change replaced back at their versions before (Undo of an agent's change). */
  async restoreFiles(author: SkillAuthor, files: ReadonlyArray<{ nodeId: string | null; before: number | null }>): Promise<void> {
    for (const file of files) {
      if (!file.nodeId) continue;
      if (file.before === null) await author.files.remove(file.nodeId).catch(() => undefined);
      else await author.files.restore(file.nodeId, file.before).catch(() => undefined);
    }
  }

  /** Moves a skill's folder to Files' trash (the workspace's own: a deleted version of each file). */
  async remove(workspaceId: string, skill: SkillRow, author: SkillAuthor): Promise<void> {
    if (skill.scope === 'workspace') {
      await this.workspaceSkills.remove(workspaceId, skill.id, author.by);
      return;
    }
    try {
      await author.files.remove(skill.id);
    } catch (error) {
      throw storageProblem(error, skill.path);
    }
    await this.index.removeSkill(workspaceId, skill.id);
  }
}
