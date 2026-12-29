import { setTimeout as after } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { AboutThing } from '../../chats/lib/message-about.js';
import { AboutKindsService, type AboutPerson } from '../../chats/services/about-kinds.service.js';
import { AppError } from '../../common/lib/errors.js';
import { idInLine, nameInQuotes } from '../../common/lib/quoted-text.js';
import { RepoAboutsService } from '../../github/services/repo-abouts.service.js';
import { PullReadsService } from './pull-reads.service.js';

/** How long a message waits for GitHub to say what its pull request is called. */
const GITHUB_WAIT_MS = 2_000;

/** What is known of a pull request: its title and its branch, or nothing yet. */
interface PullFacts {
  title: string | null;
  branch: string | null;
}

const NOTHING: PullFacts = { title: null, branch: null };

/**
 * Messages about a pull request (contracts/product-api.md, "What a message is about"): for who can
 * open its repo's folder. Its title is the one kept with a branch Otterflo opened it for, else
 * GitHub's. GitHub not answering never stops a message: the pull request goes by its number then.
 */
@Injectable()
export class PullAboutsService {
  constructor(
    kinds: AboutKindsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly repos: RepoAboutsService,
    private readonly reads: PullReadsService,
  ) {
    kinds.set('pull', {
      resolve: (id, person) => this.pull(id, person),
      visible: (items, reader) => this.repos.visible(items, reader),
      tell: (items, person) => this.repos.tell(items, person.workspaceId),
    });
  }

  private async pull(id: string, person: AboutPerson): Promise<AboutThing | null> {
    const [, mountId, digits] = /^([^/]+)\/([1-9]\d{0,9})$/.exec(id) ?? [];
    const found = mountId && digits ? await this.repos.folder(mountId, person) : null;
    if (!found) return null;
    const number = Number(digits);
    const facts = (await this.kept(found.mount.id, number)) ?? (await this.asked(person.actor, found.mount.id, number));
    if (!facts) return null;
    const title = facts.title?.trim();
    return {
      id: `${found.mount.id}/${number}`,
      name: title || `#${number}`,
      ...found.kept,
      said: `pull request #${number}${title ? ` ${nameInQuotes(title)}` : ''}${facts.branch ? `, its branch ${idInLine(facts.branch)}` : ''}`,
    };
  }

  private async kept(mountId: string, number: number): Promise<PullFacts | null> {
    const rows: Array<{ title: string | null; branch: string }> = await this.dataSource.query(
      `SELECT "pr_title" AS "title", "branch" FROM "github_task_branches" WHERE "mount_id" = $1 AND "pr_number" = $2 AND "pr_title" IS NOT NULL ORDER BY "updated_at" DESC LIMIT 1`,
      [mountId, number],
    );
    return rows[0] ?? null;
  }

  /** What GitHub says, when it says so soon; null when it has no such pull request. */
  private async asked(actor: Actor, mountId: string, number: number): Promise<PullFacts | null> {
    const wait = new AbortController();
    const read = this.reads.view(actor, mountId, number).then(
      ({ pull }): PullFacts => ({ title: pull.title, branch: pull.isCrossRepository ? null : pull.headRefName }),
      (error: unknown) => (error instanceof AppError && error.code === 'not_found' ? null : NOTHING),
    );
    try {
      return await Promise.race([read, after(GITHUB_WAIT_MS, NOTHING, { signal: wait.signal, ref: false })]);
    } finally {
      wait.abort();
    }
  }
}
