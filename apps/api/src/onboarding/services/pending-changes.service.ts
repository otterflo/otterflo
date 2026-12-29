import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, notFound } from '../../common/lib/errors.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { WorkspaceOnboarding } from '../entities/workspace-onboarding.entity.js';
import type { ConfirmedCompany, PendingChange, PendingFile } from '../lib/onboarding-types.js';
import { OnboardingFilesService, type PersonFiles } from './onboarding-files.service.js';

/** How long a change waits for the one before it. */
const WAIT_MS = 10_000;
const POLL_MS = 150;
/** Longer than the storage client waits for a file, so only a change whose process is gone loses its note. */
const HOLD_SECONDS = 120;
/** How much longer the note of a change stays when the storage service gave no answer: it may still finish that file. */
const LATE_SECONDS = 2;
/** When to try again what couldn't be put back, while this process lives. The last is past a note's time. */
const RETRY_MS = [2_000, 10_000, 60_000, 120_000];
/** More than any file setup writes. */
const FILE_BYTES = 2 * 1024 * 1024;

const FINISHED = 'Onboarding has finished for this workspace.';
const BUSY = 'Someone else is changing the company right now. Try again in a moment.';

/** A note in SQL: its id ($2), how long it holds ($3) and its files ($4; null keeps the ones noted). */
const NOTE = `jsonb_build_object('id', $2::text, 'until', now() + $3::int * interval '1 second',
  'files', COALESCE($4::jsonb, "company" #> '{pending,files}', '[]'::jsonb))`;

/** A change under way, and the company as it is until it lands. */
export interface OpenChange {
  id: string;
  workspaceId: string;
  company: ConfirmedCompany;
  /** The built-in agent has started on company.md, whatever became of its run. */
  agentStarted: boolean;
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The note of a file a change is about to write. */
export const pendingFile = (file: { path: string; nodeId: string | null; version: number; bytes: Buffer }): PendingFile => ({
  path: file.path,
  nodeId: file.nodeId,
  version: file.version,
  sha256: sha256(file.bytes),
});

/**
 * Changes of a setup's company, one at a time and whole (contracts/onboarding.md, "Company"). The
 * company is in the database's rows and in files, and the storage service writes one file at a time,
 * so no transaction covers both. A change is therefore noted on the setup's record, with the files it is
 * about to write, and the note goes in the transaction that writes the rows. While a note is there,
 * others wait. One that stays says its change broke off, and what it wrote goes back: at once, or as
 * soon as the storage service answers again, or, when whoever made it is gone, once someone looks at
 * the setup, changes the company or ends the setup.
 */
@Injectable()
export class PendingChangesService {
  private readonly logger = new Logger(PendingChangesService.name);
  /** Workspaces where what a broken change left is going back for someone who looked. */
  private readonly mending = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly files: OnboardingFilesService,
  ) {}

  /** The note of a company being confirmed: its files are written after its record is made. */
  confirming(): PendingChange {
    return { id: randomUUID(), until: new Date(Date.now() + HOLD_SECONDS * 1000).toISOString(), files: [] };
  }

  /** The company as confirmed, with the files written, in place of that note. */
  async confirmed(workspaceId: string, note: PendingChange, company: ConfirmedCompany): Promise<void> {
    await this.landing(this.dataSource.manager, { workspaceId, id: note.id }, company).execute();
  }

  /** Starts a change, after the one under way and once what a broken one left is back. 409 when the setup has finished. */
  async begin(actor: Actor, workspaceId: string): Promise<OpenChange> {
    const { change, finished } = await this.take(actor, workspaceId);
    if (finished) {
      await this.end(change);
      throw conflict(FINISHED);
    }
    return change;
  }

  /** Notes the files a change is about to write, and holds the note for longer. 409 when the setup has finished meanwhile. */
  async note(change: OpenChange, files: PendingFile[]): Promise<void> {
    const [, noted] = (await this.dataSource.query(
      `UPDATE "workspace_onboarding" SET "company" = jsonb_set("company", '{pending}', ${NOTE})
       WHERE "workspace_id" = $1 AND "company" #>> '{pending,id}' = $2 AND "finished_at" IS NULL`,
      [change.workspaceId, change.id, HOLD_SECONDS, JSON.stringify(files)],
    )) as [unknown[], number];
    if (!noted) throw await this.refusal(change);
  }

  /**
   * Lands a change in the transaction that writes its other rows: the company, without the note.
   * 409, so that none of them is written, when the setup has finished meanwhile.
   */
  async land(tx: EntityManager, change: OpenChange, company: ConfirmedCompany): Promise<void> {
    const landed = await this.landing(tx, change, company).andWhere(`"finished_at" IS NULL`).execute();
    if (!landed.affected) throw await this.refusal(change, tx);
  }

  /** Writes the company over its former self and the note, while the note is this change's. */
  private landing(manager: EntityManager, { workspaceId, id }: Pick<OpenChange, 'workspaceId' | 'id'>, company: ConfirmedCompany) {
    return manager
      .getRepository(WorkspaceOnboarding)
      .createQueryBuilder()
      .update()
      .set({ company })
      .where(`"workspace_id" = :workspaceId AND "company" #>> '{pending,id}' = :id`, { workspaceId, id });
  }

  /** Ends a change that broke off with `reason`, the files it wrote put back. Never throws: the reason is the answer. */
  async drop(actor: Actor, change: OpenChange, files: PendingFile[], reason: unknown): Promise<void> {
    try {
      // Without its note it has landed, and only the database's answer got lost.
      if (!(await this.noted(change))) return;
      if (files.length) await this.putBack(await this.files.as(actor, change.workspaceId), files);
      if (!files.length || !(reason instanceof StorageError && reason.unavailable)) return await this.end(change);
      // A file may still land that the storage service didn't answer for in time: look once more, before anyone else changes it.
      await this.release(change, LATE_SECONDS);
    } catch (error) {
      this.logger.warn(`A change of the company of ${change.workspaceId} broke off, and its files aren't back yet: ${String(error)}`);
      await this.release(change).catch(() => undefined);
    }
    this.later(actor, change.workspaceId);
  }

  /** Waits for a change under way and puts back what a broken one left, later when that doesn't work out now. Never throws. */
  async settle(actor: Actor, workspaceId: string): Promise<void> {
    try {
      await this.end((await this.take(actor, workspaceId)).change);
    } catch (error) {
      this.logger.warn(`A change of the company of ${workspaceId} isn't settled yet: ${String(error)}`);
      this.later(actor, workspaceId);
    }
  }

  /**
   * Puts back what a change left whose process is gone, for someone who looks at the setup. Doesn't
   * keep them waiting, and never throws: the next look tries again. A company still being confirmed
   * has no files in its note, so it is never taken for a broken change.
   */
  mend(actor: Actor, { workspaceId, company: { pending } }: Pick<WorkspaceOnboarding, 'workspaceId' | 'company'>): void {
    if (!pending?.files.length || Date.parse(pending.until) > Date.now() || this.mending.has(workspaceId)) return;
    this.mending.add(workspaceId);
    this.take(actor, workspaceId)
      .then(({ change }) => this.end(change))
      .catch((error) => this.logger.warn(`What a broken change of the company of ${workspaceId} left isn't back yet: ${String(error)}`))
      .finally(() => this.mending.delete(workspaceId));
  }

  private later(actor: Actor, workspaceId: string, [wait, ...rest] = RETRY_MS): void {
    if (wait === undefined) return;
    setTimeout(() => {
      this.take(actor, workspaceId)
        .then(({ change }) => this.end(change))
        .catch(() => this.later(actor, workspaceId, rest));
    }, wait).unref();
  }

  /** Puts this change's note on the record, waiting for another's. */
  private async take(actor: Actor, workspaceId: string): Promise<{ change: OpenChange; finished: boolean }> {
    const id = randomUUID();
    for (const deadline = Date.now() + WAIT_MS; ; await sleep(POLL_MS)) {
      // A note past its time is taken over with its files, which are put back below.
      const [rows] = (await this.dataSource.query(
        `UPDATE "workspace_onboarding" SET "company" = jsonb_set("company", '{pending}', ${NOTE})
         WHERE "workspace_id" = $1 AND COALESCE(("company" #>> '{pending,until}')::timestamptz <= now(), true)
         RETURNING "company", "finished_at" IS NOT NULL AS "finished", ("knowledge_run_id" IS NOT NULL OR "knowledge_chat_id" IS NOT NULL) AS "agentStarted"`,
        [workspaceId, id, HOLD_SECONDS, null],
      )) as [Array<{ company: ConfirmedCompany; finished: boolean; agentStarted: boolean }>, number];
      const row = rows[0];
      if (row) {
        const { pending, ...company } = row.company;
        const change: OpenChange = { id, workspaceId, company, agentStarted: row.agentStarted };
        if (pending!.files.length) {
          try {
            await this.putBack(await this.files.as(actor, workspaceId), pending!.files);
          } catch (error) {
            await this.release(change).catch(() => undefined);
            throw error;
          }
        }
        return { change, finished: row.finished };
      }
      const found = await this.dataSource.getRepository(WorkspaceOnboarding).existsBy({ workspaceId });
      if (!found) throw notFound('This workspace has no onboarding.');
      if (Date.now() >= deadline) throw conflict(BUSY);
    }
  }

  /**
   * Undoes a change's files, the last first: a new file is deleted, another gets its former text as
   * a new version. Only what the change itself wrote, and only while nobody has written after it.
   */
  private async putBack(files: PersonFiles, written: PendingFile[]): Promise<void> {
    for (const file of [...written].reverse()) {
      const node = file.nodeId ? await files.node(file.nodeId) : await files.resolve(file.path);
      if (!node || node.kind !== 'file' || node.version !== file.version + 1) continue;
      if (sha256((await files.read(node.id, FILE_BYTES)).bytes) !== file.sha256) continue;
      if (!file.nodeId) {
        await files.remove(node.id);
        continue;
      }
      const before = await files.read(node.id, FILE_BYTES, file.version);
      await files.save(node.id, node.version, before.bytes, before.mediaType ?? 'application/octet-stream').catch((error: unknown) => {
        // Someone saved just now: theirs stays.
        if (!(error instanceof StorageError && error.status === 409)) throw error;
      });
    }
  }

  /** Whether the change's note is on the record. */
  private async noted(change: OpenChange): Promise<boolean> {
    const rows = (await this.dataSource.query(`SELECT 1 FROM "workspace_onboarding" WHERE "workspace_id" = $1 AND "company" #>> '{pending,id}' = $2`, [
      change.workspaceId,
      change.id,
    ])) as unknown[];
    return rows.length > 0;
  }

  /** Takes the change's note off the record. */
  private async end(change: OpenChange): Promise<void> {
    await this.dataSource.query(
      `UPDATE "workspace_onboarding" SET "company" = "company" - 'pending' WHERE "workspace_id" = $1 AND "company" #>> '{pending,id}' = $2`,
      [change.workspaceId, change.id],
    );
  }

  /** Lets the next change take over the note, with the files still to put back: now, or in some seconds. */
  private async release(change: OpenChange, seconds = 0): Promise<void> {
    await this.dataSource.query(
      `UPDATE "workspace_onboarding" SET "company" = jsonb_set("company", '{pending,until}', to_jsonb(now() + $3::int * interval '1 second'))
       WHERE "workspace_id" = $1 AND "company" #>> '{pending,id}' = $2`,
      [change.workspaceId, change.id, seconds],
    );
  }

  /** Why a change can't go on: the setup has finished, or it took so long that another has begun. */
  private async refusal(change: OpenChange, manager = this.dataSource.manager): Promise<Error> {
    const record = await manager.getRepository(WorkspaceOnboarding).findOneBy({ workspaceId: change.workspaceId });
    if (!record) return notFound('This workspace has no onboarding.');
    return conflict(record.finishedAt ? FINISHED : BUSY);
  }
}
