import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor } from '../../auth/lib/actor.js';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { rateLimited, unavailable } from '../../common/lib/errors.js';
import { chatFilesRootName } from '../../chats/lib/chat-files.js';
import { ChatFilesService } from '../../chats/services/chat-files.service.js';
import { addDesignAsset } from '../../design/lib/design-tools.js';
import type { DesignToolContext } from '../../design/lib/design-toolset.js';
import { seesImages } from '../../model-providers/lib/model-catalog.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { WorkspaceFiles } from '../../mcp/lib/workspace-files.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { ActionDone } from '../../runs/lib/action-notices.js';
import { resolveEffort, type Effort } from '../../runs/lib/effort.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { createImageToolset, type ImageDesign, type ImageToolset, type ImageWriter } from '../lib/image-toolset.js';
import { ImageModelsService } from './image-models.service.js';

/** At most this many images a minute for one person, counted in Redis. */
export const IMAGES_PER_MINUTE = 10;

/** Who generate_image acts for: a run's person in its run, or a connected agent's or a key's owner. */
export interface ImageCaller {
  actor: Actor;
  workspaceId: string;
  /** The run, for a run token's calls: its effort, its folder, its own limit. Null outside a run. */
  run: (() => Promise<Run>) | null;
  /** The file tools' files for this caller: its access, and its run's scope for writes. */
  files: () => Promise<WorkspaceFiles>;
  /**
   * design_add_asset's context and its rule for adding to a design (`path`) in this call, through the
   * caller's per-call checks; null where the design tools aren't served.
   */
  design: { open: () => Promise<DesignToolContext>; rule: ImageDesign['rule'] } | null;
  /** Why saving in a run's own place would ask first (ImagePlaces.ownAsks); none outside a run. */
  ownAsks?: () => Promise<string | null>;
  /** A run's "Done · Undo" line. */
  notice?: (notice: ActionDone) => void;
  /** The agent hung up: a call in flight stops. */
  signal?: AbortSignal;
}

/** A writer over a WorkspaceFiles: where generate_image saves, as the caller. */
function writerOf(files: WorkspaceFiles): ImageWriter {
  return {
    nodeAt: async (path) => {
      const node = await files.nodeAt(path);
      return node ? { id: node.id, kind: node.kind, version: node.version ?? null } : null;
    },
    writeFile: async (input) => {
      const saved = await files.writeFile(input);
      return { path: saved.path, version: saved.version, size: saved.size ?? null, created: saved.created, ...(saved.url ? { url: saved.url } : {}) };
    },
    checkWrite: (path) => files.checkWrite(path),
  };
}

/**
 * At most IMAGES_PER_MINUTE images a minute for one person (contracts/model-routing.md, "Images").
 * It fails closed: while Redis can't count, images are refused.
 */
export async function limitImageRate(redis: { incr(key: string): Promise<number>; expire(key: string, seconds: number): Promise<unknown> }, userId: string, now = new Date()): Promise<void> {
  const minute = Math.floor(now.getTime() / 60_000);
  const key = `otterflo:images:rate:${userId}:${minute}`;
  let count: number;
  try {
    count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 120);
  } catch {
    throw unavailable('Making images is paused for a moment. Try again shortly.');
  }
  if (count > IMAGES_PER_MINUTE) throw rateLimited(`At most ${IMAGES_PER_MINUTE} images a minute. Wait a minute, then make the next one.`);
}

/**
 * generate_image's side of the server (contracts/model-routing.md, "Images"): each caller's
 * toolset, with the image model its workspace can use, its run's effort and folder, the budgets,
 * and the design tools' own asset work. Keys stay in the API: nothing reaches a runner, a sandbox
 * or an agent but the image.
 */
@Injectable()
export class ImageToolsService {
  private readonly logger = new Logger(ImageToolsService.name);

  constructor(
    private readonly models: ImageModelsService,
    private readonly ledger: LedgerService,
    private readonly redis: RedisService,
    private readonly tasks: TasksService,
    private readonly chatFiles: ChatFilesService,
    private readonly storage: StoragePublicClient,
    private readonly settings: AgentSettingsService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  /** Whether generate_image is listed now, for a run on `runModel` or (null) a caller outside a run. */
  listed(workspaceId: string, runModel: RunModel | null): Promise<boolean> {
    return this.models.listed(workspaceId, runModel);
  }

  /** The tool for one caller. */
  async for(caller: ImageCaller): Promise<ImageToolset> {
    const run = caller.run ? await caller.run() : null;
    let effort: Promise<Effort> | null = null;
    const effortOf = () => (effort ??= run ? Promise.resolve(run.effort ?? 'medium') : this.personEffort(caller.workspaceId, caller.actor.userId));
    return createImageToolset({
      // Served the way the run's model is (else the workspace's default): the same key, checks and payer.
      route: async () => this.models.route(caller.workspaceId, caller.actor.userId, await effortOf(), run?.model ?? null),
      effort: effortOf,
      places: {
        read: async (path, maxBytes) => {
          const read = await (await caller.files()).readBytes({ path, maxBytes });
          return { path: read.meta.path, bytes: read.bytes };
        },
        named: {
          nodeAt: async (path) => writerOf(await caller.files()).nodeAt(path),
          writeFile: async (input) => writerOf(await caller.files()).writeFile(input),
          checkWrite: async (path) => (await caller.files()).checkWrite(path),
        },
        own: run ? () => this.ownPlace(caller, run) : null,
        ...(run && caller.ownAsks ? { ownAsks: caller.ownAsks } : {}),
      },
      spend: {
        hold: async (call) => {
          await this.ledger.settleStaleImages(caller.workspaceId).catch((error: unknown) => this.logger.warn(`Stale images in ${caller.workspaceId}: ${String(error)}`));
          await this.ledger.holdImage({
            imageId: call.id,
            workspaceId: caller.workspaceId,
            userId: caller.actor.userId,
            runId: run?.id ?? null,
            model: call.model,
            size: call.size,
            included: call.included,
            worstCents: call.worstCents,
          });
          return {
            settle: async (outcome) => {
              await this.ledger.settleImage(call.id, {
                status: outcome.status,
                chargeCents: outcome.chargeCents,
                costCents: outcome.costCents,
                inputTokens: outcome.usage?.inputTokens ?? 0,
                outputTokens: outcome.usage?.textTokens ?? 0,
                imageTokens: outcome.usage?.imageTokens ?? 0,
                model: outcome.model,
              });
            },
          };
        },
      },
      design: caller.design ? this.designFor(caller.design) : null,
      limitRate: () => limitImageRate(this.redis.client, caller.actor.userId),
      ...(caller.notice ? { notice: caller.notice } : {}),
      // A run whose model can't see images gets the image's details only, as read_file answers it.
      seesImages: run ? seesImages(run.model) : true,
      ...(caller.signal ? { signal: caller.signal } : {}),
      newId: randomUUID,
      onProblem: (message) => this.logger.warn(message),
    });
  }

  /**
   * Where a run's image goes when the agent names no place: a task run's folder (its project's or
   * team's), with the run's own files and scope; a chat run's own files (a private root every reader
   * of the chat opens), written as the run's person.
   */
  private async ownPlace(caller: ImageCaller, run: Run): Promise<{ folder: string; writer: ImageWriter; chatFiles: boolean }> {
    // A run kept to one folder (onboarding's) or one file (a fix) saves there only, through its own scoped files.
    if (run.writeScope) {
      if (run.writeScope.file) throw new ToolError(`This run changes ${run.writeScope.path} only, so it makes no images.`);
      return { folder: run.writeScope.path.replace(/\/+$/, ''), writer: writerOf(await caller.files()), chatFiles: false };
    }
    if (run.kind === 'task' && run.taskId) {
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
      if (!folder) throw new ToolError(`${run.taskId}'s file was not found, so this run has no folder to save in. Give saveTo.`);
      return { folder: folder.path, writer: writerOf(await caller.files()), chatFiles: false };
    }
    if (run.kind === 'chat' && run.chatId) {
      // The chat's files token as the run's person: made the first time, with write for a member who can reply.
      const token = await this.chatFiles.token(caller.actor, run.chatId).catch(() => {
        throw new ToolError("This chat's files can't be written here, so give saveTo: a .png path in a folder you can write.");
      });
      return { folder: `/${chatFilesRootName(run.chatId)}`, writer: writerOf(new WorkspaceFiles(this.storage.withToken(token.token))), chatFiles: true };
    }
    throw new ToolError('Give saveTo: a .png path in a folder you can write, such as /Marketing/hero.png.');
  }

  /** design_add_asset's own work and rule, for an image added to a design. */
  private designFor(design: { open: () => Promise<DesignToolContext>; rule: ImageDesign['rule'] }) {
    return {
      pathOf: async (designId: string) => {
        const context = await design.open();
        try {
          return (await context.files.resolve(designId)).path;
        } catch (error) {
          throw new ToolError(error instanceof Error ? error.message : 'Design not found.');
        }
      },
      rule: design.rule,
      addAsset: async (input: { path: string; name: string; from: string }) => {
        const result = await addDesignAsset(design.open, input);
        const text = result.content.find((part) => part.type === 'text') as { text?: string } | undefined;
        if (result.isError) throw new Error(text?.text ?? 'The design refused the asset.');
        const added = JSON.parse(text?.text ?? '{}') as { src?: unknown; name?: unknown };
        if (typeof added.src !== 'string' || typeof added.name !== 'string') throw new Error("The design's answer had no src.");
        return { src: added.src, name: added.name };
      },
    };
  }

  /** Outside a run: the person's own default effort, else the workspace's, else medium. */
  private async personEffort(workspaceId: string, userId: string): Promise<Effort> {
    const [rows, settings] = await Promise.all([
      this.db.query(`SELECT "default_effort" FROM "user_settings" WHERE "user_id" = $1`, [userId]) as Promise<Array<{ default_effort: string | null }>>,
      this.settings.resolved(workspaceId).catch(() => null),
    ]);
    return resolveEffort(rows[0]?.default_effort, settings?.defaultEffort ?? null);
  }
}
