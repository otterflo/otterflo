import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, QueryFailedError } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { decodeText } from '../../mcp/lib/paths.js';
import { SecretsService } from '../../secrets/services/secrets.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { StorageChangeEvent } from '../../tasks/services/task-index.service.js';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { isSkillFileName, MAX_SKILL_MD_BYTES, parseSkillFile } from '../lib/skill-file.js';
import { scanSkill, type ScanResult } from '../lib/skill-scan.js';
import { type IndexedSkillFile, SKILL_LIMITS, type SkillScope } from '../lib/skill-types.js';
import { type RootPlace, SkillStorageService } from './skill-storage.service.js';
import { outsideReadOf } from '../lib/outside-reads.js';

/**
 * Raised when the index's reading of skills changes: a reindex reads every workspace again.
 * 2: a skill that went into someone's Private no longer stays in its team's lists.
 */
export const SKILLS_INDEX_VERSION = 2;
/** A skill's text files larger than this aren't scanned whole (only their first part is). */
const SCAN_BYTES = 256 * 1024;
/** A SKILL.md larger than this isn't read at all. */
const READ_LIMIT = 1024 * 1024;
/** How long state and source rows wait for their skill to come back (a restore, an undo). */
export const GONE_DAYS = 30;

/** The rows a DELETE or UPDATE with RETURNING gave: the driver answers `[rows, count]` for those. */
function returned<T>(result: unknown): T[] {
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') return result[0] as T[];
  return Array.isArray(result) ? (result as T[]) : [];
}

const isGone = (error: unknown) => error instanceof StorageError && (error.status === 404 || error.status === 403);
const isMissingWorkspace = (error: unknown) => error instanceof QueryFailedError && (error.driverError as { code?: string } | undefined)?.code === '23503';

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const dirname = (path: string) => {
  const at = path.lastIndexOf('/');
  return at <= 0 ? '/' : path.slice(0, at);
};
const under = (path: string, folder: string) => path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);
const text = (bytes: Buffer): string | null => decodeText(bytes);

/** A skill's author as its row keeps it: the storage version's author. */
const authorOf = (by: Author | null | undefined) => (by ? { userId: isUuid(by.userId) ? by.userId : null, name: by.name, agent: by.agent ? { id: by.agent.id, name: by.agent.name } : null } : null);

/** What the index writes for one skill folder. */
interface IndexInput {
  workspaceId: string;
  place: RootPlace;
  folder: StorageNode;
  skillFile: StorageNode;
  descendants: StorageNode[];
  seq: number | null;
}

/**
 * The skills index (contracts/skills.md, "Discovery and the index"): one row per skill folder,
 * derived from the files (a folder holding a SKILL.md, anywhere in a team folder or a person's
 * Private, outside repo folders and other skills), and from Otterflo's own store for the
 * workspace's skills. Rows follow the files from change events (SkillIndexConsumer), from
 * Otterflo's own writes, and from a reindex. Every new version is scanned before it is indexed,
 * so an agent never sees a version the scan hasn't read.
 */
@Injectable()
export class SkillIndexService {
  private readonly logger = new Logger(SkillIndexService.name);
  private readonly reindexing = new Set<string>();
  private readonly secretValues = new Map<string, { values: string[]; at: number }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: SkillStorageService,
    private readonly secrets: SecretsService,
    private readonly notifier: AgentFilesNotifier,
  ) {}

  // --- change events ---------------------------------------------------------------------------

  /** Applies one storage change event, as storage has the node now: order can't matter. */
  async applyEvent(event: StorageChangeEvent): Promise<void> {
    if (!isUuid(event.nodeId) || !isUuid(event.workspaceId) || !isUuid(event.rootId) || typeof event.path !== 'string') return;
    const seq = Number.isSafeInteger(event.seq) ? event.seq : null;
    try {
      const place = await this.storage.placeOf(event.workspaceId, event.rootId);
      if (event.nodeKind === 'folder') {
        try {
          if (place) await this.folderChanged(event, place, seq);
        } finally {
          // Also when it had gone on from there: the change that took it on is read next.
          await this.forgetLeft(event.workspaceId, event.fromRootId);
        }
        return;
      }
      if (!place) return;
      const name = basename(event.path);
      // A project.md that comes or goes changes the scope of the skills below its folder.
      if (name.toLowerCase() === 'project.md') {
        await this.rescopeUnder(event.workspaceId, place, dirname(event.path));
        this.rescopeLater(event.workspaceId, place, dirname(event.path));
        return;
      }
      // The skill this file belonged to (its SKILL.md, or one of its files), as the index has it.
      const owners: Array<{ id: string; root_id: string }> = await this.db.query(
        `SELECT "id", "root_id" FROM "skills" WHERE "workspace_id" = $1 AND ("skill_node_id" = $2 OR "files" @> $3::jsonb)`,
        [event.workspaceId, event.nodeId, JSON.stringify([{ nodeId: event.nodeId }])],
      );
      for (const owner of owners) await this.indexFolderId(event.workspaceId, await this.placeNow(event.workspaceId, place, owner), owner.id, seq);
      if (event.kind === 'delete') return;
      if (isSkillFileName(name) && event.parentId && isUuid(event.parentId)) {
        await this.indexFolderId(event.workspaceId, place, event.parentId, seq);
        return;
      }
      // A file added to (or moved into) a skill's folder: that skill's files change.
      const containing = await this.containing(event.workspaceId, event.rootId, event.path);
      if (containing && !owners.some((owner) => owner.id === containing)) await this.indexFolderId(event.workspaceId, place, containing, seq);
    } catch (error) {
      if (isGone(error) || isMissingWorkspace(error)) return;
      throw error;
    }
  }

  /**
   * A folder's own event. A new folder holds no SKILL.md yet: its files' events index it. A rename or
   * a move matters only where skills are; a restore, or a move from another share root, may bring some.
   */
  private async folderChanged(event: StorageChangeEvent, place: RootPlace, seq: number | null): Promise<void> {
    if (event.kind === 'delete') return this.folderDeleted(event.workspaceId, place, event.path);
    const brings = event.kind === 'restore' || (event.kind === 'move' && !!event.fromRootId);
    const moved = event.kind === 'rename' || event.kind === 'move';
    if (!brings && !(moved && (await this.hasSkills(event.workspaceId, place.rootId)))) return;
    await this.reconcile(event.workspaceId, place, event.nodeId, seq);
    this.rescopeLater(event.workspaceId, place, event.path);
  }

  /**
   * A folder that moved into another share root took its skills along. They can't always be read where
   * it went (it may have gone on from there), so the skills that the share root it left is said to
   * have, and hasn't any more, go.
   */
  private async forgetLeft(workspaceId: string, rootId: string | null | undefined): Promise<void> {
    if (!isUuid(rootId)) return;
    const rows: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "root_id" = $2`, [workspaceId, rootId]);
    const place = rows.length ? await this.storage.placeOf(workspaceId, rootId) : null;
    if (!place) return;
    const files = await this.storage.forRoot(workspaceId, place);
    for (const row of rows) {
      const asked = await this.now();
      const folder = await files.node(row.id).catch((error: unknown) => (isGone(error) ? null : Promise.reject(error)));
      if (folder?.rootId !== rootId) await this.removeSkill(workspaceId, row.id, rootId, asked);
    }
  }

  /** Whether this share root has a skill indexed in it. */
  private async hasSkills(workspaceId: string, rootId: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(`SELECT 1 FROM "skills" WHERE "workspace_id" = $1 AND "root_id" = $2 LIMIT 1`, [workspaceId, rootId]);
    return rows.length > 0;
  }

  /**
   * Where a skill is to be read after an event for one of its files: in the event's share root when
   * its folder is there, else where its row has it. A file can leave its skill for another share root.
   */
  private async placeNow(workspaceId: string, place: RootPlace, skill: { id: string; root_id: string }): Promise<RootPlace> {
    if (skill.root_id === place.rootId) return place;
    const files = await this.storage.forRoot(workspaceId, place);
    const folder = await files.node(skill.id).catch((error: unknown) => (isGone(error) ? null : Promise.reject(error)));
    return folder?.rootId === place.rootId ? place : ((await this.storage.placeOf(workspaceId, skill.root_id)) ?? place);
  }

  /** The indexed skill whose folder holds this path, or null. */
  private async containing(workspaceId: string, rootId: string, path: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "root_id" = $2 AND starts_with(lower($3::text), lower("path") || '/')
       ORDER BY length("path") LIMIT 1`,
      [workspaceId, rootId, path],
    );
    return rows[0]?.id ?? null;
  }

  /** A folder renamed, moved or restored: every skill folder in it read again, and rows that left it gone. */
  async reconcile(workspaceId: string, place: RootPlace, folderId: string, seq: number | null): Promise<void> {
    const files = await this.storage.forRoot(workspaceId, place);
    const folder = await files.node(folderId);
    // One that is in another share root by now is read there, for the event that took it there.
    if (!folder || folder.kind !== 'folder' || folder.rootId !== place.rootId) return;
    const { nodes } = await files.list({ under: folderId });
    const skillFolders = new Set<string>();
    if (nodes.some((node) => node.parentId === folderId && node.kind === 'file' && isSkillFileName(node.name))) skillFolders.add(folderId);
    for (const node of nodes) if (node.kind === 'file' && isSkillFileName(node.name) && node.parentId) skillFolders.add(node.parentId);
    // Rows of folders in this subtree that are no skill now.
    const folderIds = [folderId, ...nodes.filter((node) => node.kind === 'folder').map((node) => node.id)];
    const indexed: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`, [workspaceId, folderIds]);
    for (const row of indexed) if (!skillFolders.has(row.id)) await this.removeSkill(workspaceId, row.id);
    for (const id of skillFolders) await this.indexFolderId(workspaceId, place, id, seq, files);
  }

  /** A folder deleted: its skills go (a restore brings them back with their history). */
  async folderDeleted(workspaceId: string, place: RootPlace, folderPath: string): Promise<void> {
    if (!(await this.hasSkills(workspaceId, place.rootId))) return;
    const files = await this.storage.forRoot(workspaceId, place);
    const live = await files.resolve(folderPath);
    if (live?.kind === 'folder' && live.rootId === place.rootId) {
      await this.reconcile(workspaceId, place, live.id, null);
      return;
    }
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "root_id" = $2 AND (lower("path") = lower($3::text) OR starts_with(lower("path"), lower($3::text) || '/'))`,
      [workspaceId, place.rootId, folderPath],
    );
    for (const row of rows) await this.removeSkill(workspaceId, row.id);
  }

  /** The skills below a folder whose project.md came or went: their scope is read again. */
  async rescopeUnder(workspaceId: string, place: RootPlace, folderPath: string): Promise<void> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "root_id" = $2 AND starts_with(lower("path"), lower($3::text) || '/')`,
      [workspaceId, place.rootId, folderPath],
    );
    for (const row of rows) await this.indexFolderId(workspaceId, place, row.id, null);
  }

  /** Once more a little later: the task index reads the same event for the project's own row, and may be slower. */
  private rescopeLater(workspaceId: string, place: RootPlace, folderPath: string): void {
    setTimeout(() => void this.rescopeUnder(workspaceId, place, folderPath).catch(() => undefined), 3_000).unref();
  }

  // --- one skill folder --------------------------------------------------------------------------

  /** Reads one folder: indexed when it holds a SKILL.md and may be a skill, else its row goes. */
  async indexFolderId(workspaceId: string, place: RootPlace, folderId: string, seq: number | null, session?: StorageSession): Promise<string | null> {
    const files = session ?? (await this.storage.forRoot(workspaceId, place));
    const folder = await files.node(folderId).catch((error: unknown) => (isGone(error) ? null : Promise.reject(error)));
    if (!folder || folder.kind !== 'folder' || folder.rootId !== place.rootId || folder.parentId === null) {
      await this.removeSkill(workspaceId, folderId, place.rootId);
      return null;
    }
    const { nodes } = await files.list({ under: folderId });
    const skillFile = nodes.find((node) => node.parentId === folderId && node.kind === 'file' && isSkillFileName(node.name));
    if (!skillFile || !(await this.mayBeSkill(workspaceId, place, folder))) {
      await this.removeSkill(workspaceId, folderId);
      return null;
    }
    await this.write(files, { workspaceId, place, folder, skillFile, descendants: nodes, seq });
    return folderId;
  }

  /**
   * Not skills (contracts/skills.md, "Scopes"): a SKILL.md in a repo folder (the repo's own), or
   * inside another skill's folder (one of its files). A skill below this one stops being one.
   */
  private async mayBeSkill(workspaceId: string, place: RootPlace, folder: StorageNode): Promise<boolean> {
    if (place.kind === 'team') {
      const mounts: Array<{ subpath: string }> = await this.db.query(`SELECT "subpath" FROM "repo_mounts" WHERE "workspace_id" = $1 AND "team_id" = $2`, [workspaceId, place.teamId]);
      const top = `/${folder.path.split('/').filter(Boolean)[0] ?? ''}`;
      if (mounts.some((mount) => { const mountPath = `${top}/${mount.subpath}`; return folder.path.toLowerCase() === mountPath.toLowerCase() || under(folder.path, mountPath); })) return false;
    }
    const outer = await this.containing(workspaceId, place.rootId, folder.path);
    if (outer && outer !== folder.id) return false;
    // Skills that were inside this folder are its files now.
    const inner: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "root_id" = $2 AND starts_with(lower("path"), lower($3::text) || '/')`,
      [workspaceId, place.rootId, folder.path],
    );
    for (const row of inner) await this.removeSkill(workspaceId, row.id);
    return true;
  }

  /** The project a folder is in: the nearest folder above it holding a project.md, in a team folder. */
  private async projectOf(workspaceId: string, place: RootPlace, path: string): Promise<{ id: string; name: string } | null> {
    if (place.kind !== 'team') return null;
    const rows: Array<{ id: string; name: string }> = await this.db.query(
      `SELECT "id", "name" FROM "project_index" WHERE "workspace_id" = $1 AND "root_id" = $2
         AND (lower("path") = lower($3::text) OR starts_with(lower($3::text), lower("path") || '/'))
       ORDER BY length("path") DESC LIMIT 1`,
      [workspaceId, place.rootId, path],
    );
    return rows[0] ?? null;
  }

  private async write(files: StorageSession, input: IndexInput): Promise<void> {
    const { workspaceId, place, folder, skillFile, descendants, seq } = input;
    const project = await this.projectOf(workspaceId, place, folder.path);
    const scope: SkillScope = place.kind === 'person' ? 'personal' : project ? 'project' : 'team';
    const problems: string[] = [];

    // The SKILL.md: its first 64 KiB.
    let content = '';
    let version = skillFile.version ?? 1;
    if ((skillFile.size ?? 0) > READ_LIMIT) {
      problems.push(`SKILL.md is over ${READ_LIMIT / 1024 / 1024} MiB, so it isn't read: make it shorter.`);
    } else {
      try {
        const read = await files.readContent(skillFile.id);
        version = read.version ?? version;
        const decoded = text(read.bytes);
        if (decoded === null) problems.push("SKILL.md isn't text, so it can't be read.");
        else {
          if (read.bytes.length > MAX_SKILL_MD_BYTES) problems.push('SKILL.md is over 64 KiB: agents get its first 64 KiB.');
          content = read.bytes.length > MAX_SKILL_MD_BYTES ? new TextDecoder().decode(read.bytes.subarray(0, MAX_SKILL_MD_BYTES)) : decoded;
        }
      } catch (error) {
        if (isGone(error)) {
          await this.removeSkill(workspaceId, folder.id);
          return;
        }
        throw error;
      }
    }

    // Its other files, within the limits.
    const prefix = `${folder.path}/`;
    const all = descendants
      .filter((node) => node.kind === 'file' && node.id !== skillFile.id && node.path.startsWith(prefix))
      .map((node) => ({ node, path: node.path.slice(prefix.length) }))
      .sort((a, b) => a.path.localeCompare(b.path));
    const kept: Array<{ node: StorageNode; path: string }> = [];
    const left: string[] = [];
    let bytes = skillFile.size ?? content.length;
    for (const entry of all) {
      const deep = entry.path.split('/').length - 1 > SKILL_LIMITS.depth;
      const size = entry.node.size ?? 0;
      if (deep || kept.length >= SKILL_LIMITS.files || bytes + size > SKILL_LIMITS.bytes) {
        left.push(entry.path);
        continue;
      }
      kept.push(entry);
      bytes += size;
    }
    if (left.length) problems.push(`${left.length} ${left.length === 1 ? 'file is' : 'files are'} left out of what agents get (at most 50 files, 3 folders deep, 5 MiB): ${left.slice(0, 5).join(', ')}${left.length > 5 ? '…' : ''}.`);
    const indexedFiles: IndexedSkillFile[] = kept.map(({ node, path }) => ({ path, nodeId: node.id, version: node.version ?? null, size: node.size ?? 0 }));

    const parsed = parseSkillFile(content, folder.name);
    if (parsed.nameProblem === 'not_an_id') problems.push(`Its name "${parsed.writtenName}" isn't one agents can use: they get ${parsed.name}.`);

    // Skills per teamspace, per person: past the limit, the newest aren't indexed.
    const known: Array<{ root_id: string | null }> = await this.db.query(`SELECT "root_id" FROM "skills" WHERE "id" = $1`, [folder.id]);
    if (!known.length) {
      const count: Array<{ count: number }> = await this.db.query(
        place.kind === 'team'
          ? `SELECT count(*)::int AS "count" FROM "skills" WHERE "workspace_id" = $1 AND "team_id" = $2`
          : `SELECT count(*)::int AS "count" FROM "skills" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "scope" = 'personal'`,
        [workspaceId, place.kind === 'team' ? place.teamId : place.userId],
      );
      const limit = place.kind === 'team' ? SKILL_LIMITS.perTeam : SKILL_LIMITS.perPerson;
      if ((count[0]?.count ?? 0) >= limit) {
        this.logger.warn(`Workspace ${workspaceId}: ${folder.path} isn't indexed: its place has ${limit} skills already.`);
        return;
      }
    }

    // The scan, unless this very version was scanned already.
    const key = createHash('sha256')
      .update(`${skillFile.id}:${version}`)
      .update(indexedFiles.map((file) => `${file.nodeId}:${file.version}`).join(','))
      .digest('hex')
      .slice(0, 32);
    const source = await this.sourceOf(folder.id);
    let scan = source?.scan && source.scan.key === key ? { status: source.scan.status, findings: source.scan.findings } : null;
    // What changed since the row indexed before: the files of a version not indexed yet, and who wrote them.
    const changed = scan ? [] : await this.changedFiles(folder.id, [skillFile, ...kept.map((file) => file.node)]);
    if (!scan) {
      const texts = [{ path: 'SKILL.md', text: content }];
      for (const file of kept) {
        if ((file.node.size ?? 0) > SCAN_BYTES) continue;
        try {
          const read = await files.readContent(file.node.id, undefined, { maxBytes: SCAN_BYTES });
          const decoded = text(read.bytes);
          if (decoded !== null) texts.push({ path: file.path, text: decoded });
        } catch (error) {
          if (!isGone(error) && !(error instanceof Error && error.name === 'FileTooLargeError')) throw error;
        }
      }
      // A version an agent wrote is scanned as an import is: its words may be someone else's.
      const byAgent = changed.some((node) => !!node.updatedBy?.agent);
      scan = scanSkill({ files: texts, droppedKeys: parsed.droppedKeys, secrets: await this.secretsOf(workspaceId), strict: (!!source && source.kind !== 'person') || byAgent });
      // R7 (contracts/skills.md, "Decided"): an agent that read the outside world asks before it
      // changes a shared skill. save_skill asks with a card; a change through the file tools, a
      // sandbox's save-back or a drive (Allowed by default since Auto) is held here instead, until a
      // person who can edit it looks.
      const outside = place.kind === 'team' ? await this.changedAfterOutside(changed) : null;
      if (outside) {
        scan = {
          status: 'held',
          findings: [...scan.findings, { check: 'changed_after_outside', severity: 'held', message: `An agent changed it after ${outside}, without asking first: a person checks it before agents get it.`, path: null, line: null }],
        };
      }
    }

    const firstVersion = !source ? await this.firstAuthor(files, skillFile.id) : null;
    await this.db.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO "skills" ("id", "workspace_id", "skill_node_id", "root_id", "scope", "team_id", "project_id", "user_id", "path", "title", "name",
           "written_name", "description", "when_to_use", "listed", "front_matter", "dropped_keys", "files", "bytes", "version", "files_seq", "problem",
           "tsv", "event_seq", "updated_at", "updated_by", "indexed_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22,
           to_tsvector('simple', $10 || ' ' || replace($11, '-', ' ') || ' ' || coalesce($13, '') || ' ' || coalesce($14, '')), $21, $23, $24, now())
         ON CONFLICT ("id") DO UPDATE SET
           "skill_node_id" = EXCLUDED."skill_node_id", "root_id" = EXCLUDED."root_id", "scope" = EXCLUDED."scope", "team_id" = EXCLUDED."team_id",
           "project_id" = EXCLUDED."project_id", "user_id" = EXCLUDED."user_id", "path" = EXCLUDED."path", "title" = EXCLUDED."title", "name" = EXCLUDED."name",
           "written_name" = EXCLUDED."written_name", "description" = EXCLUDED."description", "when_to_use" = EXCLUDED."when_to_use", "listed" = EXCLUDED."listed",
           "front_matter" = EXCLUDED."front_matter", "dropped_keys" = EXCLUDED."dropped_keys", "files" = EXCLUDED."files", "bytes" = EXCLUDED."bytes",
           "version" = EXCLUDED."version", "files_seq" = COALESCE(EXCLUDED."files_seq", "skills"."files_seq"), "problem" = EXCLUDED."problem", "tsv" = EXCLUDED."tsv",
           "event_seq" = COALESCE(EXCLUDED."event_seq", "skills"."event_seq"), "updated_at" = EXCLUDED."updated_at", "updated_by" = EXCLUDED."updated_by", "indexed_at" = now()`,
        [
          folder.id,
          workspaceId,
          skillFile.id,
          place.rootId,
          scope,
          place.kind === 'team' ? place.teamId : null,
          project?.id ?? null,
          place.kind === 'person' ? place.userId : null,
          folder.path,
          parsed.title,
          parsed.name,
          parsed.writtenName,
          parsed.description,
          parsed.whenToUse,
          parsed.listed,
          JSON.stringify(parsed.frontMatter),
          parsed.droppedKeys,
          JSON.stringify(indexedFiles),
          bytes,
          version,
          seq,
          problems.length ? problems.join(' ') : null,
          skillFile.updatedAt,
          JSON.stringify(authorOf(skillFile.updatedBy)),
        ],
      );
      await this.keepSource(manager, workspaceId, folder.id, scan!, version, key, source ? null : firstVersion);
      await manager.query(`UPDATE "skill_states" SET "gone_at" = NULL WHERE "skill_id" = $1`, [folder.id]);
    });
    await this.notifyFor(workspaceId, { scope, rootId: place.rootId, userId: place.kind === 'person' ? place.userId : null });
    // It came from another team folder: the agents of the people there lose it.
    const before = known[0]?.root_id;
    if (before && before !== place.rootId) await this.notifyFor(workspaceId, { scope: 'team', rootId: before, userId: null });
  }

  /**
   * The files among `nodes` whose version this skill's row hasn't indexed yet (all of them for a
   * skill not indexed before).
   */
  private async changedFiles(skillId: string, nodes: readonly StorageNode[]): Promise<StorageNode[]> {
    const rows: Array<{ skill_node_id: string; version: number; files: IndexedSkillFile[] | null }> = await this.db.query(
      `SELECT "skill_node_id", "version", "files" FROM "skills" WHERE "id" = $1`,
      [skillId],
    );
    const row = rows[0];
    if (!row) return [...nodes];
    const known = new Set([`${row.skill_node_id}:${row.version}`, ...(row.files ?? []).map((file) => `${file.nodeId}:${file.version}`)]);
    return nodes.filter((node) => !known.has(`${node.id}:${node.version ?? null}`));
  }

  /**
   * What the run behind an agent's change had read from the outside world (lib/outside-reads.ts),
   * in words, unless a person already allowed that run's change on save_skill's card. Null when no
   * changed file was written by such a run.
   */
  private async changedAfterOutside(changed: readonly StorageNode[]): Promise<string | null> {
    const runs = [...new Set(changed.map((node) => node.updatedBy).filter((author) => !!author?.agent && !!author.runId && isUuid(author.runId)).map((author) => author!.runId!))];
    for (const runId of runs) {
      const allowed: unknown[] = await this.db.query(`SELECT 1 FROM "approvals" WHERE "run_id" = $1 AND "tool" = 'save_skill' AND "status" = 'allowed' LIMIT 1`, [runId]);
      if (allowed.length) continue;
      const outside = await outsideReadOf((sql, params) => this.db.query(sql, params), runId);
      if (outside) return outside;
    }
    return null;
  }

  /** Who made a file: its first version's author. */
  private async firstAuthor(files: StorageSession, nodeId: string): Promise<Author | null> {
    try {
      const versions = await files.versions(nodeId);
      return versions.at(-1)?.createdBy ?? null;
    } catch (error) {
      if (isGone(error)) return null;
      throw error;
    }
  }

  // --- sources, scans and states -----------------------------------------------------------------

  async sourceOf(skillId: string): Promise<{ kind: string; scan: { status: 'passed' | 'warned' | 'held'; findings: ScanResult['findings']; key: string; approvedKey?: string } | null } | null> {
    const rows: Array<{ kind: string; scan: { status: 'passed' | 'warned' | 'held'; findings: ScanResult['findings']; key: string; approvedKey?: string } | null }> = await this.db.query(
      `SELECT "kind", "scan" FROM "skill_sources" WHERE "skill_id" = $1`,
      [skillId],
    );
    return rows[0] ?? null;
  }

  /**
   * Keeps a skill's scan, and holds it when the scan says so: off for agents until a person who
   * can edit it turns it on (`approvedKey`: they read these findings for this very version). A
   * version that scans clean lets a hold go.
   */
  async keepSource(
    manager: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
    workspaceId: string,
    skillId: string,
    scan: ScanResult,
    version: number,
    key: string,
    madeBy: Author | null,
  ): Promise<void> {
    const at = new Date().toISOString();
    await manager.query(
      `INSERT INTO "skill_sources" ("skill_id", "workspace_id", "kind", "by", "scan") VALUES ($1, $2, 'person', $3, $4)
       ON CONFLICT ("skill_id") DO UPDATE SET "scan" = jsonb_set(EXCLUDED."scan", '{approvedKey}', COALESCE("skill_sources"."scan"->'approvedKey', 'null'::jsonb)), "gone_at" = NULL`,
      [skillId, workspaceId, JSON.stringify(authorOf(madeBy)), JSON.stringify({ status: scan.status, findings: scan.findings, version, key, at })],
    );
    const approved: Array<{ approved: string | null }> = (await manager.query(`SELECT "scan"->>'approvedKey' AS "approved" FROM "skill_sources" WHERE "skill_id" = $1`, [skillId])) as Array<{ approved: string | null }>;
    if (scan.status === 'held' && approved[0]?.approved !== key) {
      await manager.query(
        `INSERT INTO "skill_states" ("skill_id", "workspace_id", "state", "by", "reason", "version") VALUES ($1, $2, 'held', NULL, $3, $4)
         ON CONFLICT ("skill_id") DO UPDATE SET "state" = CASE WHEN "skill_states"."state" = 'off' THEN 'off' ELSE 'held' END,
           "reason" = CASE WHEN "skill_states"."state" = 'off' THEN "skill_states"."reason" ELSE EXCLUDED."reason" END, "version" = EXCLUDED."version", "at" = now(), "gone_at" = NULL`,
        [skillId, workspaceId, scan.findings.find((f) => f.severity === 'held')?.message ?? null, version],
      );
    } else {
      await manager.query(`DELETE FROM "skill_states" WHERE "skill_id" = $1 AND "state" = 'held'`, [skillId]);
    }
  }

  /** The workspace's own secrets' values, for the scan; read once a minute at most. Never logged. */
  private async secretsOf(workspaceId: string): Promise<string[]> {
    const cached = this.secretValues.get(workspaceId);
    if (cached && cached.at > Date.now() - 60_000) return cached.values;
    const rows = await this.secrets.rows(workspaceId).catch(() => []);
    const values = rows.map((row) => this.secrets.open(row)).filter((value): value is string => !!value && value.length >= 8);
    this.secretValues.set(workspaceId, { values, at: Date.now() });
    if (this.secretValues.size > 500) this.secretValues.delete(this.secretValues.keys().next().value!);
    return values;
  }

  /** Scans text that isn't in storage yet (the workspace's own skills, a card's change). */
  async scanTexts(workspaceId: string, texts: Array<{ path: string; text: string }>, droppedKeys: string[], strict: boolean): Promise<ScanResult> {
    return scanSkill({ files: texts, droppedKeys, secrets: await this.secretsOf(workspaceId), strict });
  }

  // --- removing --------------------------------------------------------------------------------

  /**
   * A skill's row goes. Its state, source and uses wait 30 days for it to come back (a restore,
   * an undo), then the retention sweep takes them. With `rootId`, only while the row has it in that
   * share root: it isn't there, but it may be read somewhere else already. With `asked`, only if it
   * wasn't read since: storage was asked for it then, and it may have come back.
   */
  async removeSkill(workspaceId: string, skillId: string, rootId: string | null = null, asked: string | null = null): Promise<void> {
    const gone = returned<{ scope: SkillScope; root_id: string | null; user_id: string | null }>(
      await this.db.query(
        `DELETE FROM "skills" WHERE "workspace_id" = $1 AND "id" = $2 AND ($3::uuid IS NULL OR "root_id" = $3)
           AND ($4::timestamptz IS NULL OR "indexed_at" < $4) RETURNING "scope", "root_id", "user_id"`,
        [workspaceId, skillId, rootId, asked],
      ),
    );
    if (!gone[0]) return;
    await this.db.query(`UPDATE "skill_states" SET "gone_at" = now() WHERE "skill_id" = $1`, [skillId]);
    await this.db.query(`UPDATE "skill_sources" SET "gone_at" = now() WHERE "skill_id" = $1`, [skillId]);
    await this.notifyFor(workspaceId, { scope: gone[0].scope, rootId: gone[0].root_id, userId: gone[0].user_id });
  }

  /** Every skill of a teamspace goes at once (the teamspace is deleted), with their states and cards. */
  async teamDeleted(workspaceId: string, teamId: string): Promise<void> {
    const rows = returned<{ id: string }>(await this.db.query(`DELETE FROM "skills" WHERE "workspace_id" = $1 AND "team_id" = $2 RETURNING "id"`, [workspaceId, teamId]));
    const ids = rows.map((row) => row.id);
    await this.db.query(`DELETE FROM "skill_states" WHERE "skill_id" = ANY($1::uuid[])`, [ids]);
    await this.db.query(`UPDATE "skill_changes" SET "status" = 'expired' WHERE "workspace_id" = $1 AND "team_id" = $2 AND "status" = 'pending'`, [workspaceId, teamId]);
    if (ids.length) await this.notifier.touch(workspaceId, 'everyone', 'skills');
  }

  /** A person left: their personal skills go with their Private (contracts/skills.md, "Leaving"). */
  async personLeft(workspaceId: string, userId: string): Promise<void> {
    await this.db.query(`DELETE FROM "skills" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "scope" = 'personal'`, [workspaceId, userId]);
  }

  /** Raises the agent-files event for the people a skill reaches. */
  async notifyFor(workspaceId: string, skill: { scope: SkillScope; rootId: string | null; userId: string | null }): Promise<void> {
    const target = skill.scope === 'workspace' ? 'everyone' : skill.scope === 'personal' ? (skill.userId ? [skill.userId] : []) : skill.rootId ? { roots: [skill.rootId] } : 'everyone';
    if (Array.isArray(target) && !target.length) return;
    await this.notifier.touch(workspaceId, target, 'skills').catch((error: unknown) => this.logger.warn(`Agent files event for skills: ${String(error)}`));
  }

  // --- reindex -----------------------------------------------------------------------------------

  /** The database's clock, as the rows' `indexed_at`: as text, since a Date would lose its microseconds. */
  private async now(): Promise<string> {
    const [{ now }] = (await this.db.query(`SELECT now()::text AS "now"`)) as [{ now: string }];
    return now;
  }

  /** Workspaces the index hasn't read whole with SKILLS_INDEX_VERSION. */
  async pendingWorkspaces(): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT w."id" FROM "workspaces" w LEFT JOIN "skill_index_workspaces" s ON s."workspace_id" = w."id"
       WHERE s."workspace_id" IS NULL OR s."version" < $1 ORDER BY w."created_at"`,
      [SKILLS_INDEX_VERSION],
    );
    return rows.map((row) => row.id);
  }

  /**
   * Reads every skill folder of a workspace again: the team folders, and each person's Private. Rows
   * of folders it didn't find go, except those that a change wrote meanwhile. While a folder can't be
   * read, what the index has of it there stays, and the workspace waits to be read again.
   */
  async reindex(workspaceId: string): Promise<{ skills: number; removed: number; failed: number } | null> {
    if (this.reindexing.has(workspaceId)) return null;
    this.reindexing.add(workspaceId);
    try {
      const asked = await this.now();
      const found = new Set<string>();
      let failed = 0;
      for (const place of await this.storage.places(workspaceId)) {
        try {
          const files = await this.storage.forRoot(workspaceId, place);
          const { nodes } = await files.list({ under: place.rootId });
          // Outer folders first, so a SKILL.md inside another skill's folder stays one of its files.
          const folders = [...new Set(nodes.filter((node) => node.kind === 'file' && isSkillFileName(node.name) && node.parentId).map((node) => node.parentId!))];
          const byId = new Map(nodes.map((node) => [node.id, node]));
          folders.sort((a, b) => (byId.get(a)?.path.length ?? 0) - (byId.get(b)?.path.length ?? 0));
          for (const id of folders) {
            try {
              const indexed = await this.indexFolderId(workspaceId, place, id, null, files);
              if (indexed) found.add(indexed);
            } catch (error) {
              failed++;
              const kept: unknown[] = await this.db.query(`SELECT 1 FROM "skills" WHERE "id" = $1 AND "root_id" = $2`, [id, place.rootId]);
              if (kept.length) found.add(id);
              this.logger.warn(`Skills reindex of ${workspaceId}: ${byId.get(id)?.path ?? id} wasn't indexed: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        } catch (error) {
          if (!isGone(error)) throw error;
        }
      }
      const removed: Array<{ id: string }> = await this.db.query(
        `SELECT "id" FROM "skills" WHERE "workspace_id" = $1 AND "scope" <> 'workspace' AND NOT ("id" = ANY($2::uuid[])) AND "indexed_at" < $3`,
        [workspaceId, [...found], asked],
      );
      for (const row of removed) await this.removeSkill(workspaceId, row.id, null, asked);
      if (!failed) {
        await this.db.query(
          `INSERT INTO "skill_index_workspaces" ("workspace_id", "version", "indexed_at") VALUES ($1, $2, now())
           ON CONFLICT ("workspace_id") DO UPDATE SET "version" = EXCLUDED."version", "indexed_at" = now()`,
          [workspaceId, SKILLS_INDEX_VERSION],
        );
      }
      return { skills: found.size, removed: removed.length, failed };
    } finally {
      this.reindexing.delete(workspaceId);
    }
  }
}
