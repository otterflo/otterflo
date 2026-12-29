import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type BranchWork, readBranchCommits, readBranchWork } from '../../chats/lib/branch-work.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import type { RunAgent } from '../../runs/lib/run-types.js';
import type { HomeRepoChangeDto } from '../dto/files-home.dto.js';
import { isHiddenPath, type Reader } from '../lib/changes.js';
import { type BranchChat, branchOwner, changeTitle } from '../lib/repo-changes.js';

/** Changed branches Home returns, at most: the newest. */
const MAX_REPO_CHANGES = 100;

interface RunRow {
  id: string;
  agent: RunAgent;
  started_by: string;
  person_name: string | null;
}

/**
 * The repos that got new work, for Files Home (contracts/product-api.md, "Files Home", "Repo
 * changes"): each branch a task or a chat worked on since the person's last visit, in the team
 * folders they can open. Someone else's chat counts by what reached GitHub, and goes by neither its
 * title nor its branch's name.
 */
@Injectable()
export class RepoChangesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The branches with work after `from`, newest work first. */
  async since(workspaceId: string, reader: Reader, from: Date): Promise<HomeRepoChangeDto[]> {
    const query = (sql: string, params: unknown[]) => this.dataSource.query(sql, params);
    const rootIds = [...reader.roots];
    const worked: Array<{ id: string; chat_id: string | null }> = await this.dataSource.query(
      `SELECT b."id", b."chat_id" FROM "github_task_branches" b JOIN "repo_mounts" m ON m."id" = b."mount_id" JOIN "teams" t ON t."id" = m."team_id"
       WHERE b."workspace_id" = $1 AND t."root_id" = ANY($2::uuid[])
         AND (b."pushed_at" > $3 OR EXISTS (SELECT 1 FROM "git_turn_changes" g WHERE g."branch_id" = b."id" AND g."created_at" > $3))`,
      [workspaceId, rootIds, from],
    );
    if (!worked.length) return [];
    const readable = await readableChats(query, workspaceId, reader.userId, worked.flatMap((row) => row.chat_id ?? []));
    const branches = (
      await readBranchWork(query, {
        workspaceId,
        rootIds,
        readableChatIds: [...readable],
        of: { branchIds: worked.map((row) => row.id) },
        newerThan: { at: from, limit: MAX_REPO_CHANGES },
      })
    ).filter((branch) => !isHiddenPath(branch.path));
    const [runs, chats, commits] = await Promise.all([this.runs(branches), this.chats(branches), readBranchCommits(query, branches)]);
    return branches.flatMap((branch) => {
      const newest = branch.newest;
      const run = newest && runs.get(newest.runId);
      if (!newest || !run) return [];
      const owner = branchOwner(branch, branch.chatId ? chats.get(branch.chatId) : undefined, reader.userId);
      const { count, subjects } = commits.get(branch.id) ?? { count: 0, subjects: [] };
      return [
        {
          id: branch.id,
          repo: branch.repo,
          name: branch.name,
          path: branch.path,
          nodeId: branch.nodeId,
          mountId: branch.mountId,
          teamId: branch.teamId,
          branch: owner.kind === 'theirs' ? null : branch.branch,
          title: changeTitle({ pullTitle: branch.pullRequest?.title ?? null, subjects, branch: branch.branch, repoName: branch.name, owner }),
          agent: { id: run.agent.id, name: run.agent.name },
          person: { userId: run.started_by, name: run.person_name ?? '' },
          chatId: owner.kind === 'own' ? branch.chatId : null,
          added: branch.counts?.added ?? null,
          removed: branch.counts?.removed ?? null,
          files: branch.counts?.files ?? null,
          commits: newest.reported ? count : null,
          pullRequest: branch.pullRequest,
          at: newest.at.toISOString(),
        },
      ];
    });
  }

  /** The runs that did each branch's newest work, with their people. */
  private async runs(branches: readonly BranchWork[]): Promise<Map<string, RunRow>> {
    const ids = [...new Set(branches.flatMap((branch) => branch.newest?.runId ?? []))];
    if (!ids.length) return new Map();
    const rows: RunRow[] = await this.dataSource.query(
      `SELECT r."id", r."agent", r."started_by", u."name" AS "person_name" FROM "runs" r LEFT JOIN "users" u ON u."id" = r."started_by" WHERE r."id" = ANY($1::uuid[])`,
      [ids],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The chats whose branches these are. */
  async chats(branches: ReadonlyArray<Pick<BranchWork, 'chatId'>>): Promise<Map<string, BranchChat>> {
    const ids = [...new Set(branches.flatMap((branch) => branch.chatId ?? []))];
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; title: string | null; created_by: string }> = await this.dataSource.query(`SELECT "id", "title", "created_by" FROM "chats" WHERE "id" = ANY($1::uuid[])`, [ids]);
    return new Map(rows.map((row) => [row.id, { title: row.title, createdBy: row.created_by }]));
  }
}
