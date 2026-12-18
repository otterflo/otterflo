import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import type { FileViewed } from '@otterflo/diff';
import type { ChangeViewer } from '../lib/change-types.js';

/** A file of a diff, as far as Viewed needs it. */
export interface ViewedFile {
  path: string;
  status: string;
  oldSha: string | null;
  newSha: string | null;
}

/** The blob a Viewed mark is on: the file's new blob, or its old one when it was deleted. */
export function blobOf(file: ViewedFile): string | null {
  return file.status === 'deleted' ? file.oldSha : (file.newSha ?? file.oldSha);
}

/** Marks as a diff's files show them: viewed while the blob is the one marked, stale after it changed. */
export function viewedOf(files: readonly ViewedFile[], marks: ReadonlyMap<string, string>): Record<string, FileViewed> {
  const out: Record<string, FileViewed> = {};
  for (const file of files) {
    const marked = marks.get(file.path);
    if (marked === undefined) continue;
    // A blob the diff didn't know was marked as '': viewed while the diff still doesn't know it.
    out[file.path] = (blobOf(file) ?? '') === marked ? { viewed: true, stale: false } : { viewed: false, stale: true };
  }
  return out;
}

/**
 * Viewed and new to you (contracts/git-changes.md, "Viewed and new to you"): a person's Viewed
 * mark per file of a branch, at the blob they viewed, and the head they last saw each branch at.
 * The task's Code tab and the pull request page's Files tab share them.
 */
@Injectable()
export class GitViewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mounts: RepoMountsService,
  ) {}

  /** `PUT /v1/plugins/repos/:mountId/views`: who can read the mount's folder. */
  async setViewed(actor: Actor, mountId: string, input: { branch: string; path: string; viewed: boolean; blobSha: string | null }): Promise<{ path: string; viewed: FileViewed }> {
    await this.mounts.get(actor, mountId);
    await this.mark(actor.userId, mountId, input);
    return { path: input.path, viewed: { viewed: input.viewed, stale: false } };
  }

  /** The mark itself, for a caller that checked access (the pull request page's own route). */
  async mark(userId: string, mountId: string, input: { branch: string; path: string; viewed: boolean; blobSha: string | null }): Promise<void> {
    if (input.viewed) {
      await this.dataSource.query(
        `INSERT INTO "git_file_views" ("user_id", "mount_id", "branch", "path", "blob_sha", "viewed_at") VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT ("user_id", "mount_id", "branch", "path") DO UPDATE SET "blob_sha" = EXCLUDED."blob_sha", "viewed_at" = now()`,
        [userId, mountId, input.branch, input.path, input.blobSha ?? ''],
      );
    } else {
      await this.dataSource.query(`DELETE FROM "git_file_views" WHERE "user_id" = $1 AND "mount_id" = $2 AND "branch" = $3 AND "path" = $4`, [userId, mountId, input.branch, input.path]);
    }
  }

  /** `PUT /v1/plugins/repos/:mountId/seen`: the caller saw `branch` at `sha`. */
  async setSeen(actor: Actor, mountId: string, input: { branch: string; sha: string }): Promise<void> {
    await this.mounts.get(actor, mountId);
    await this.seen(actor.userId, mountId, input);
  }

  async seen(userId: string, mountId: string, input: { branch: string; sha: string }): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO "git_branch_seen" ("user_id", "mount_id", "branch", "sha", "seen_at") VALUES ($1, $2, $3, $4, now())
       ON CONFLICT ("user_id", "mount_id", "branch") DO UPDATE SET "sha" = EXCLUDED."sha", "seen_at" = now()`,
      [userId, mountId, input.branch, input.sha],
    );
  }

  /** The head the person last saw the branch at, or null. */
  async seenSha(userId: string, mountId: string, branch: string): Promise<string | null> {
    const rows: Array<{ sha: string }> = await this.dataSource.query(`SELECT "sha" FROM "git_branch_seen" WHERE "user_id" = $1 AND "mount_id" = $2 AND "branch" = $3`, [userId, mountId, branch]);
    return rows[0]?.sha ?? null;
  }

  /**
   * The caller's marks on a diff's files. `newToYou` is worked out by the caller (it needs a
   * mirror or GitHub): the files that differ between `seenSha` and the branch's head now.
   */
  async viewer(userId: string | null, mountId: string, branch: string, files: readonly ViewedFile[], newToYou: readonly string[] = []): Promise<ChangeViewer> {
    if (!userId) return { viewed: {}, newToYou: [], seenSha: null };
    const rows: Array<{ path: string; blob_sha: string }> = await this.dataSource.query(
      `SELECT "path", "blob_sha" FROM "git_file_views" WHERE "user_id" = $1 AND "mount_id" = $2 AND "branch" = $3`,
      [userId, mountId, branch],
    );
    const marks = new Map(rows.map((row) => [row.path, row.blob_sha]));
    const shown = new Set(files.map((file) => file.path));
    return { viewed: viewedOf(files, marks), newToYou: newToYou.filter((path) => shown.has(path)), seenSha: await this.seenSha(userId, mountId, branch) };
  }
}
