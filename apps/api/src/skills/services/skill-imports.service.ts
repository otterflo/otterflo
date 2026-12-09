import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { DocumentError } from '../../documents/lib/formats.js';
import { DocumentWorkers } from '../../documents/services/document-workers.service.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, type GithubReads, readsOf } from '../../github/lib/github-provider.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { SkillDto } from '../dto/skills.dto.js';
import { parseSkillFile } from '../lib/skill-file.js';
import { SKILL_LIMITS, type SkillScope } from '../lib/skill-types.js';
import { cleanUploadPath, type FormPart, skillsIn, UploadRefused, type UploadedFile, type UploadedSkill } from '../lib/skill-upload.js';
import { SkillAccessService } from './skill-access.service.js';
import { SkillsService } from './skills.service.js';
import { folderNameOf, SkillWriterService } from './skill-writer.service.js';

/** What an import makes and where (contracts/skills.md, "Imports"). */
interface Target {
  scope: SkillScope;
  teamId?: string | null;
  projectId?: string | null;
}

/** `text` without the `/`s at its start and its end. A scan, so a long run of them costs its length. */
function trimSlashes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === '/') start++;
  while (end > start && text[end - 1] === '/') end--;
  return text.slice(start, end);
}

/** `text` without the `/`s at its end. */
function trimEndSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end--;
  return text.slice(0, end);
}

/** GitHub's `owner/repo`, from that or a github.com address. */
export function repoName(given: string): string | null {
  const text = trimEndSlashes(given.trim().replace(/\.git$/i, ''));
  const match = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);
  return match ? `${match[1]}/${match[2]}` : null;
}

/** A plain line diff for Check for updates: what went and what came, line by line. */
export function lineDiff(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || !a.slice(i).includes(b[j]!))) {
      out.push(`+ ${b[j]}`);
      j++;
    } else {
      out.push(`- ${a[i]}`);
      i++;
    }
  }
  return out.join('\n');
}

/** How many folders an import walks at most looking for skills, and how deep. */
const WALK = { folders: 300, depth: 8 } as const;

/**
 * Imports (contracts/skills.md, "Imports"): skills copied in from a GitHub repository (public ones
 * directly, private ones through the workspace's GitHub App for a person who can read them) or
 * uploaded as a folder or a `.zip`, into the chosen place as the person, labeled with their
 * source and scanned with the import's stricter line (any finding holds them). Check for updates
 * compares a GitHub import with its branch or tag now.
 */
@Injectable()
export class SkillImportsService {
  private readonly logger = new Logger(SkillImportsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly moduleRef: ModuleRef,
    private readonly access: WorkspaceAccessService,
    private readonly reader: SkillAccessService,
    private readonly skills: SkillsService,
    private readonly writer: SkillWriterService,
    private readonly workers: DocumentWorkers,
  ) {}

  private peopleOnly(actor: Actor): void {
    if (actor.apiKey || actor.run) throw forbidden('Skills are imported signed in, in Otterflo: not with an API key.');
  }

  private async allowed(workspaceId: string, way: 'github' | 'upload'): Promise<void> {
    const settings = await this.skills.settingsOf(workspaceId);
    if (!settings.imports[way]) throw forbidden(way === 'github' ? 'Imports from GitHub are turned off here (Settings › Skills).' : 'Uploading skills is turned off here (Settings › Skills).');
  }

  private async start(actor: Actor, workspaceId: string, from: Record<string, unknown>, target: Target): Promise<string> {
    const rows: Array<{ id: string }> = await this.db.query(
      `INSERT INTO "skill_imports" ("workspace_id", "user_id", "from", "scope", "team_id", "project_id", "status") VALUES ($1, $2, $3, $4, $5, $6, 'running') RETURNING "id"`,
      [workspaceId, actor.userId, JSON.stringify(from), target.scope, target.teamId ?? null, target.projectId ?? null],
    );
    return rows[0]!.id;
  }

  private async finish(importId: string, made: string[], held: number, errors: string[], failed: boolean): Promise<void> {
    await this.db.query(`UPDATE "skill_imports" SET "status" = $2, "skills" = $3, "held" = $4, "errors" = $5, "finished_at" = now() WHERE "id" = $1`, [
      importId,
      failed ? 'failed' : 'done',
      made,
      held,
      JSON.stringify(errors.slice(0, 50)),
    ]);
  }

  /** Writes the skills found, each as an import with its label; returns what it made and what went wrong. */
  private async write(actor: Actor, workspaceId: string, target: Target, found: UploadedSkill[], importedFrom: (skill: UploadedSkill) => Record<string, unknown>): Promise<{ made: string[]; held: number; errors: string[] }> {
    const reader = { workspaceId, userId: actor.userId };
    const place = await this.skills.placeFor(reader, target);
    const author = await this.skills.author(actor, workspaceId);
    const made: string[] = [];
    const errors: string[] = [];
    for (const skill of found) {
      const skillMd = skill.files.find((file) => file.path.toLowerCase() === 'skill.md');
      if (!skillMd) continue;
      const text = new TextDecoder().decode(skillMd.bytes);
      const parsed = parseSkillFile(text, skill.folder);
      let title = folderNameOf(skill.folder);
      // A folder of that name there already: the import's goes in "<name>-2", "-3"…
      for (let n = 2; await this.titleTaken(workspaceId, place, title); n++) title = `${folderNameOf(skill.folder)}-${n}`;
      try {
        const write = await this.writer.create(
          workspaceId,
          place,
          { title, description: parsed.description ?? '', instructions: '', skillMd: text, name: parsed.name, files: skill.files.filter((file) => file !== skillMd).map((file) => ({ path: file.path, content: Buffer.from(file.bytes) })) },
          author,
          { kind: 'import', importedFrom: importedFrom(skill) },
        );
        made.push(write.skillId);
        await this.db.query(
          `INSERT INTO "skill_changes" ("workspace_id", "skill_id", "kind", "status", "scope", "team_id", "project_id", "title", "name", "version", "reason", "by")
           VALUES ($1, $2, 'imported', 'saved', $3, $4, $5, $6, $7, $8, $9, $10)`,
          [workspaceId, write.skillId, place.scope, place.teamId, place.projectId, write.title, write.name, write.version, null, JSON.stringify(author.by)],
        );
      } catch (error) {
        errors.push(`${skill.folder}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const states: Array<{ count: number }> = made.length
      ? await this.db.query(`SELECT count(*)::int AS "count" FROM "skill_states" WHERE "skill_id" = ANY($1::uuid[]) AND "state" = 'held'`, [made])
      : [{ count: 0 }];
    return { made, held: states[0]?.count ?? 0, errors };
  }

  private async titleTaken(workspaceId: string, place: { scope: SkillScope; teamId: string | null; projectId: string | null; userId: string | null }, title: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(
      `SELECT 1 FROM "skills" WHERE "workspace_id" = $1 AND "scope" = $2 AND lower("title") = lower($3::text)
         AND ("team_id" IS NOT DISTINCT FROM $4) AND ("project_id" IS NOT DISTINCT FROM $5) AND ("scope" <> 'personal' OR "user_id" = $6)`,
      [workspaceId, place.scope, title, place.teamId, place.projectId, place.userId],
    );
    return rows.length > 0;
  }

  // --- uploads -------------------------------------------------------------------------------------

  /** An upload: a `.zip` (`file`) or a folder's files (`files[]`, each named with its relative path). Refused whole on any problem. */
  async upload(actor: Actor, workspaceId: string, parts: FormPart[]): Promise<{ importId: string }> {
    this.peopleOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    await this.allowed(workspace.id, 'upload');
    const field = (name: string) => parts.find((part) => part.name === name && part.filename === null)?.data.toString('utf8').trim() || undefined;
    const scope = field('scope') as SkillScope | undefined;
    if (!scope || !['workspace', 'team', 'project', 'personal'].includes(scope)) throw invalid('Say where the skills go: scope workspace, team, project or personal.');
    const target: Target = { scope, teamId: field('teamId') ?? null, projectId: field('projectId') ?? null };
    if ((target.teamId && !isUuid(target.teamId)) || (target.projectId && !isUuid(target.projectId))) throw invalid('teamId and projectId are ids.');
    await this.skills.placeFor({ workspaceId: workspace.id, userId: actor.userId }, target);
    const zip = parts.find((part) => part.name === 'file' && part.filename !== null);
    const files = parts.filter((part) => (part.name === 'files[]' || part.name === 'files') && part.filename !== null);
    let found: UploadedSkill[];
    let fileName: string;
    try {
      if (zip) {
        fileName = zip.filename!.split(/[\\/]/).at(-1) || 'skills.zip';
        let unpacked: UploadedFile[];
        try {
          unpacked = (await this.workers.unpackSkills(new Uint8Array(zip.data))).files;
        } catch (error) {
          if (error instanceof DocumentError) throw new UploadRefused(error.message);
          throw error;
        }
        found = skillsIn(unpacked, folderNameOf(fileName.replace(/\.zip$/i, '')));
      } else if (files.length) {
        const given = files.map((part) => ({ path: cleanUploadPath(part.filename!), bytes: new Uint8Array(part.data) }));
        if (given.reduce((sum, file) => sum + file.bytes.length, 0) > 32 * 1024 * 1024) throw new UploadRefused('An upload holds at most 32 MiB.');
        // A folder's files come with their paths in it; a lone SKILL.md is named by its own name.
        const top = given[0]!.path.includes('/') ? given[0]!.path.split('/')[0]! : null;
        const lone = given.find((file) => file.path.toLowerCase() === 'skill.md');
        const named = lone ? parseSkillFile(new TextDecoder().decode(lone.bytes), 'Uploaded skill').writtenName : null;
        fileName = top ?? named ?? 'Uploaded skill';
        found = skillsIn(given, folderNameOf(fileName));
      } else {
        throw new UploadRefused('Send a .zip as file, or a folder as files[].');
      }
    } catch (error) {
      if (error instanceof UploadRefused) throw invalid(error.message);
      throw error;
    }
    const importId = await this.start(actor, workspace.id, { upload: { fileName } }, target);
    const by = displayName(actor);
    void this.write(actor, workspace.id, target, found, () => ({ kind: 'upload', fileName, by }))
      .then(({ made, held, errors }) => this.finish(importId, made, held, errors, !made.length && errors.length > 0))
      .catch(async (error: unknown) => {
        this.logger.warn(`Skill upload ${importId}: ${error instanceof Error ? error.message : String(error)}`);
        await this.finish(importId, [], 0, [error instanceof AppError ? error.message : 'The upload could not be written.'], true);
      });
    return { importId };
  }

  // --- GitHub ----------------------------------------------------------------------------------------

  private github(): { installations: GithubInstallationsService; provider: GithubProvider; reads: GithubReads | null } {
    const installations = this.moduleRef.get(GithubInstallationsService, { strict: false });
    const provider = this.moduleRef.get<GithubProvider>(GITHUB_PROVIDER, { strict: false });
    return { installations, provider, reads: readsOf(provider) };
  }

  /**
   * The workspace's GitHub link for a repository the person may read: a public one, or a private
   * one mounted in a teamspace folder they can open. Fails without naming what is in it.
   */
  private async linkFor(actor: Actor, workspaceId: string, repo: string): Promise<{ link: GithubLink; reads: GithubReads; defaultBranch: string }> {
    const { installations, provider, reads } = this.github();
    const installation = await installations.forWorkspace(workspaceId);
    const refusal = () => new AppError('forbidden', `${repo} can't be read through the workspace's GitHub App by you. Check the name, or ask an owner to add it in Plugins.`, 403);
    if (!installation || !reads) throw refusal();
    const link = linkOf(installation);
    let info;
    try {
      info = await provider.repository(link, repo);
    } catch {
      throw refusal();
    }
    if (info.private) {
      const mounts: Array<{ root_id: string }> = await this.db.query(
        `SELECT t."root_id" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE m."workspace_id" = $1 AND lower(m."repo") = lower($2::text)`,
        [workspaceId, repo],
      );
      const reader = { workspaceId, userId: actor.userId };
      let readable = false;
      for (const mount of mounts) if (await this.reader.canEdit(reader, { scope: 'team', rootId: mount.root_id, userId: null })) readable = true;
      if (!readable) throw refusal();
    }
    return { link, reads, defaultBranch: info.defaultBranch };
  }

  /** The skill folders under `path` at a commit, each with its files (within the limits). */
  private async skillsAt(reads: GithubReads, link: GithubLink, repo: string, sha: string, path: string): Promise<Array<UploadedSkill & { path: string }>> {
    const found: Array<UploadedSkill & { path: string }> = [];
    const queue: Array<{ path: string; depth: number }> = [{ path, depth: 0 }];
    let walked = 0;
    while (queue.length && walked < WALK.folders) {
      const { path: dir, depth } = queue.shift()!;
      walked++;
      const entries = await reads.folder(link, repo, sha, dir);
      const skillMd = entries.find((entry) => entry.kind === 'file' && entry.name.toLowerCase() === 'skill.md');
      if (skillMd) {
        found.push({ ...(await this.folderFiles(reads, link, repo, sha, dir)), path: dir });
        continue;
      }
      if (depth < WALK.depth) for (const entry of entries) if (entry.kind === 'folder' && !entry.name.startsWith('.git')) queue.push({ path: entry.path, depth: depth + 1 });
    }
    return found;
  }

  private async folderFiles(reads: GithubReads, link: GithubLink, repo: string, sha: string, dir: string): Promise<UploadedSkill> {
    const files: UploadedFile[] = [];
    let bytes = 0;
    const queue: Array<{ path: string; depth: number }> = [{ path: dir, depth: 0 }];
    while (queue.length) {
      const { path, depth } = queue.shift()!;
      for (const entry of await reads.folder(link, repo, sha, path)) {
        if (entry.kind === 'folder') {
          if (depth < SKILL_LIMITS.depth) queue.push({ path: entry.path, depth: depth + 1 });
          continue;
        }
        const relative = dir ? entry.path.slice(dir.length + 1) : entry.path;
        if (files.length > SKILL_LIMITS.files || bytes + (entry.size ?? 0) > SKILL_LIMITS.bytes) throw new UploadRefused(`${dir || repo} holds more than ${SKILL_LIMITS.files} files or ${SKILL_LIMITS.bytes / 1024 / 1024} MiB.`);
        const read = await reads.file(link, repo, sha, entry.path, SKILL_LIMITS.bytes);
        bytes += read.bytes.length;
        files.push({ path: relative, bytes: new Uint8Array(read.bytes) });
      }
    }
    return { folder: dir.split('/').at(-1) || repo.split('/')[1]!, files };
  }

  async importGithub(actor: Actor, workspaceId: string, input: { repo: string; path?: string; ref?: string }, target: Target): Promise<{ importId: string }> {
    this.peopleOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    await this.allowed(workspace.id, 'github');
    const repo = repoName(input.repo);
    if (!repo) throw invalid('Name the repository as owner/repo, or its github.com address.');
    await this.skills.placeFor({ workspaceId: workspace.id, userId: actor.userId }, target);
    const { link, reads, defaultBranch } = await this.linkFor(actor, workspace.id, repo);
    const path = trimSlashes(input.path ?? '');
    const importId = await this.start(actor, workspace.id, { github: { repo, path, ref: input.ref ?? null } }, target);
    void (async () => {
      try {
        const sha = await reads.commitOf(link, repo, input.ref?.trim() || defaultBranch);
        const found = await this.skillsAt(reads, link, repo, sha, path);
        if (!found.length) {
          await this.finish(importId, [], 0, [`There is no SKILL.md in ${repo}${path ? `/${path}` : ''}.`], true);
          return;
        }
        const result = await this.write(actor, workspace.id, target, found, (skill) => ({
          kind: 'github',
          repo,
          path: (skill as UploadedSkill & { path: string }).path,
          ref: input.ref ?? null,
          sha,
          url: `https://github.com/${repo}/tree/${sha}/${(skill as UploadedSkill & { path: string }).path}`,
        }));
        await this.finish(importId, result.made, result.held, result.errors, !result.made.length && result.errors.length > 0);
      } catch (error) {
        this.logger.warn(`Skill import ${importId}: ${error instanceof Error ? error.message : String(error)}`);
        await this.finish(importId, [], 0, [error instanceof AppError || error instanceof UploadRefused ? error.message : `${repo} could not be read.`], true);
      }
    })();
    return { importId };
  }

  async status(actor: Actor, workspaceId: string, importId: string): Promise<{ status: string; skills: SkillDto[]; held: number; errors: string[] }> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    if (!isUuid(importId)) throw notFound("That import isn't there.");
    const rows: Array<{ status: string; skills: string[]; held: number; errors: string[]; user_id: string }> = await this.db.query(`SELECT * FROM "skill_imports" WHERE "id" = $1 AND "workspace_id" = $2`, [importId, workspace.id]);
    const row = rows[0];
    if (!row || row.user_id !== actor.userId) throw notFound("That import isn't there.");
    const reader = { workspaceId: workspace.id, userId: actor.userId };
    const skills = await this.reader.read(reader, { ids: row.skills });
    return { status: row.status, skills: await this.skills.toDtos(reader, workspace.slug, skills), held: row.held, errors: row.errors };
  }

  // --- Check for updates ---------------------------------------------------------------------------

  private async githubSource(actor: Actor, workspaceId: string, skillId: string) {
    const skill = await this.reader.one({ workspaceId, userId: actor.userId }, skillId);
    if (!skill) throw notFound("That skill isn't there, or you can't open its folder.");
    if (!(await this.reader.canEdit({ workspaceId, userId: actor.userId }, skill))) throw forbidden(`You can't change ${skill.path}.`);
    const rows: Array<{ imported_from: { kind: string; repo: string; path: string; ref: string | null; sha: string } | null }> = await this.db.query(`SELECT "imported_from" FROM "skill_sources" WHERE "skill_id" = $1`, [skillId]);
    const from = rows[0]?.imported_from;
    if (!from || from.kind !== 'github') throw invalid('Only skills imported from GitHub check for updates. Upload a new version of an uploaded one.');
    return { skill, from };
  }

  async checkUpdate(actor: Actor, workspaceId: string, skillId: string): Promise<{ upToDate: true } | { upToDate: false; diff: string; version: string }> {
    this.peopleOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    const { skill, from } = await this.githubSource(actor, workspace.id, skillId);
    const { link, reads, defaultBranch } = await this.linkFor(actor, workspace.id, from.repo);
    const sha = await reads.commitOf(link, from.repo, from.ref || defaultBranch);
    if (sha === from.sha) return { upToDate: true };
    const newer = await this.folderFiles(reads, link, from.repo, sha, from.path);
    const newMd = newer.files.find((file) => file.path.toLowerCase() === 'skill.md');
    const now = await this.writer.skillText(workspace.id, skill);
    return { upToDate: false, diff: lineDiff(now.text, newMd ? new TextDecoder().decode(newMd.bytes) : ''), version: sha };
  }

  /** Imports the newer commit Check for updates offered, as a new version of each file (scanned again). */
  async update(actor: Actor, workspaceId: string, skillId: string, version: string) {
    this.peopleOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    const { skill, from } = await this.githubSource(actor, workspace.id, skillId);
    const { link, reads } = await this.linkFor(actor, workspace.id, from.repo);
    const newer = await this.folderFiles(reads, link, from.repo, version, from.path);
    const author = await this.skills.author(actor, workspace.id);
    const newMd = newer.files.find((file) => file.path.toLowerCase() === 'skill.md');
    const write = await this.writer.edit(
      workspace.id,
      skill,
      { files: newer.files.filter((file) => file !== newMd).map((file) => ({ path: file.path, content: Buffer.from(file.bytes) })), reason: `Updated from ${from.repo} · ${version.slice(0, 7)}` },
      author,
    );
    if (newMd) await this.writer.replaceSkillFile(workspace.id, skill, new TextDecoder().decode(newMd.bytes), author);
    await this.db.query(`UPDATE "skill_sources" SET "imported_from" = jsonb_set("imported_from", '{sha}', to_jsonb($2::text)), "imported_at" = now() WHERE "skill_id" = $1`, [skill.id, version]);
    await this.db.query(
      `INSERT INTO "skill_changes" ("workspace_id", "skill_id", "kind", "status", "scope", "team_id", "project_id", "title", "name", "previous_version", "version", "reason", "by")
       VALUES ($1, $2, 'imported', 'saved', $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [workspace.id, skill.id, skill.scope, skill.teamId, skill.projectId, skill.title, skill.name, write.previousVersion, write.version, `Updated from ${from.repo}`, JSON.stringify(author.by)],
    );
    // Its source is an import's: the stricter scan reads it again.
    await this.writer.reindexFolder(workspace.id, { id: skill.id, rootId: skill.rootId ?? '' }).catch(() => null);
    const reader = { workspaceId: workspace.id, userId: actor.userId };
    return (await this.skills.toDtos(reader, workspace.slug, [(await this.reader.one(reader, skill.id))!]))[0]!;
  }
}
