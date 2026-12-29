import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type BranchWork, readBranchCommits, readBranchWork } from '../../chats/lib/branch-work.js';
import { aboutMount, type AboutThing, type AboutTold, type StoredAbout } from '../../chats/lib/message-about.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { type AboutItem, AboutKindsService, type AboutPerson, type AboutReader } from '../../chats/services/about-kinds.service.js';
import { isUuid } from '../../common/lib/ids.js';
import { idInLine, nameInQuotes, pathInLine } from '../../common/lib/quoted-text.js';
import { isHiddenPath } from '../../files-home/lib/changes.js';
import { type BranchOwner, branchOwner, changeTitle } from '../../files-home/lib/repo-changes.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { RepoMountsService } from './repo-mounts.service.js';

/** A branch's row, with the chat or the task it belongs to. */
interface BranchRow {
  id: string;
  chat_id: string | null;
  chat_title: string | null;
  chat_by: string | null;
  task_root_id: string | null;
  pushed: boolean;
}

/**
 * Messages about a repository or a branch (contracts/product-api.md, "What a message is about"):
 * for who can open the team folder the repo is in, in the one it was in when the message was sent
 * and in the one it is in now. A branch of someone else's chat or task counts by what reached
 * GitHub, and goes by a name that says nothing of the chat, as on Files Home ("Repo changes").
 */
@Injectable()
export class RepoAboutsService {
  constructor(
    kinds: AboutKindsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mounts: RepoMountsService,
    private readonly roots: ShareRootsService,
  ) {
    kinds.set('repo', {
      resolve: (id, person) => this.repo(id, person),
      visible: (items, reader) => this.visible(items, reader),
      tell: (items, person) => this.tell(items, person.workspaceId),
    });
    kinds.set('branch', {
      resolve: (id, person) => this.branch(id, person),
      visible: (items, reader) => this.visibleBranches(items, reader),
      tell: (items, person) => this.tellBranches(items, person),
    });
  }

  private readonly query = (sql: string, params: unknown[]): Promise<unknown> => this.dataSource.query(sql, params);

  /** A repo's folder, for someone who can open it, and what a message about anything in it is kept with. */
  async folder(mountId: string, { actor, workspaceId }: AboutPerson): Promise<{ mount: MountEntry; kept: Pick<AboutThing, 'rule' | 'uses'> } | null> {
    const { id } = await this.mounts.get(actor, mountId);
    const mount = (await this.mounts.forWorkspace(workspaceId)).find((entry) => entry.id === id);
    return mount ? { mount, kept: { rule: { mountId: id }, uses: { roots: [mount.rootId] } } } : null;
  }

  /** For each, whether the reader could open its repo's folder: the one it was in, and the one it is in now. */
  async visible(items: readonly AboutItem[], reader: AboutReader): Promise<boolean[]> {
    const mounts = await this.byId(reader.workspaceId);
    return items.map(({ about }) => {
      const mount = mounts.get(aboutMount(about) ?? '');
      return !!mount && reader.roots.canOpen(mount.rootId) && about.uses.roots.every((root) => reader.roots.canOpen(root));
    });
  }

  /** Their kept words, with the repo's folder as it is called now. */
  async tell(items: readonly StoredAbout[], workspaceId: string): Promise<Array<AboutTold | null>> {
    const mounts = await this.byId(workspaceId);
    return items.map((about) => {
      const mount = mounts.get(aboutMount(about) ?? '');
      return mount && about.said ? { thing: `${about.said}, ${pathInLine(mount.path)}`, roots: [mount.rootId] } : null;
    });
  }

  private async byId(workspaceId: string): Promise<Map<string, MountEntry>> {
    return new Map((await this.mounts.forWorkspace(workspaceId)).map((mount) => [mount.id, mount]));
  }

  private async repo(id: string, person: AboutPerson): Promise<AboutThing | null> {
    const found = await this.folder(id, person);
    return found && { id: found.mount.id, name: found.mount.repo, ...found.kept, said: `the repository ${idInLine(found.mount.repo)}` };
  }

  // --- branches --------------------------------------------------------------------------------

  private async rows(workspaceId: string, branchIds: readonly string[]): Promise<Map<string, BranchRow>> {
    const ids = [...new Set(branchIds.filter(isUuid))];
    if (!ids.length) return new Map();
    const rows: BranchRow[] = await this.dataSource.query(
      `SELECT b."id", b."chat_id", c."title" AS "chat_title", c."created_by" AS "chat_by", i."root_id" AS "task_root_id", b."pushed_at" IS NOT NULL AS "pushed"
       FROM "github_task_branches" b
       LEFT JOIN "chats" c ON c."id" = b."chat_id"
       LEFT JOIN "task_ids" i ON i."workspace_id" = b."workspace_id" AND i."task_id" = upper(b."task_id")
       WHERE b."id" = ANY($1::uuid[]) AND b."workspace_id" = $2`,
      [ids, workspaceId],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Of these branches, the ones a person sees: work in a conversation they can read, else what reached GitHub. */
  private async seen(workspaceId: string, userId: string, rows: ReadonlyMap<string, BranchRow>): Promise<Map<string, BranchWork>> {
    if (!rows.size) return new Map();
    const [rootIds, readable] = await Promise.all([
      this.roots.rootsOf(workspaceId, userId),
      readableChats(this.query, workspaceId, userId, [...rows.values()].flatMap((row) => row.chat_id ?? [])),
    ]);
    const work = await readBranchWork(this.query, { workspaceId, rootIds, readableChatIds: [...readable], of: { branchIds: [...rows.keys()] } });
    return new Map(work.filter((branch) => !isHiddenPath(branch.path) && (branch.readable || branch.newest)).map((branch) => [branch.id, branch]));
  }

  private async branch(id: string, person: AboutPerson): Promise<AboutThing | null> {
    const { actor, workspaceId } = person;
    const rows = await this.rows(workspaceId, [id]);
    const row = rows.get(id.toLowerCase());
    const work = row && (await this.seen(workspaceId, actor.userId, rows)).get(row.id);
    const found = work && (await this.folder(work.mountId, person));
    if (!row || !work || !found) return null;
    const name = await this.titleOf(work, { kind: 'theirs', chatTitle: row.chat_title });
    const ownName = await this.titleOf(work, ownerFor(row, work, actor.userId));
    const roots = found.kept.uses?.roots ?? [];
    return {
      id: work.id,
      name,
      ...(ownName === name ? {} : { ownName }),
      rule: found.kept.rule,
      // Work that isn't on GitHub is only its conversation's, and its name holds that one's words.
      uses: row.pushed ? { roots } : { roots: [...new Set([...roots, ...(row.task_root_id ? [row.task_root_id] : [])])], chats: row.chat_id ? [row.chat_id] : [] },
      said: `the branch ${nameInQuotes(name)}`,
    };
  }

  /** What a branch's work is called, for the one its words are for. */
  private async titleOf(work: BranchWork, owner: BranchOwner): Promise<string> {
    const commits = await readBranchCommits(this.query, [{ id: work.id, readable: owner.kind !== 'theirs' }]);
    return changeTitle({ pullTitle: work.pullRequest?.title ?? null, subjects: commits.get(work.id)?.subjects ?? [], branch: work.branch, repoName: work.name, owner });
  }

  private async visibleBranches(items: readonly AboutItem[], reader: AboutReader): Promise<boolean[]> {
    const ids = items.map(({ about }) => about.id);
    const [folders, seen] = await Promise.all([this.visible(items, reader), this.rows(reader.workspaceId, ids).then((rows) => this.seen(reader.workspaceId, reader.userId, rows))]);
    return items.map(({ about }, at) => folders[at] === true && seen.has(about.id));
  }

  /** A branch by its own name for who is shown it (their chat's, or a task's they can open), else by the name everyone gets. */
  private async tellBranches(items: readonly StoredAbout[], { workspaceId, userId }: { workspaceId: string; userId: string }): Promise<Array<AboutTold | null>> {
    const rows = await this.rows(workspaceId, items.map((about) => about.id));
    const [seen, mounts] = await Promise.all([this.seen(workspaceId, userId, rows), this.byId(workspaceId)]);
    return items.map((about) => {
      const row = rows.get(about.id);
      const work = seen.get(about.id);
      const mount = work && mounts.get(work.mountId);
      if (!row || !work || !mount) return null;
      const named = ownerFor(row, work, userId).kind === 'theirs' ? about.said : `the branch ${idInLine(work.branch)}`;
      const pull = work.pullRequest ? `, pull request #${work.pullRequest.number}` : '';
      return { thing: `${named}${pull}, ${pathInLine(work.path)}`, roots: [mount.rootId] };
    });
  }
}

const ownerFor = (row: BranchRow, work: BranchWork, userId: string): BranchOwner =>
  branchOwner(work, row.chat_by ? { title: row.chat_title, createdBy: row.chat_by } : undefined, userId);
