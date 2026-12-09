import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { conflict } from '../../common/lib/errors.js';
import { CurrentLease } from '../../runners/decorators/current-runner.decorator.js';
import { RemoteEventsDto } from '../../runners/dto/runners.dto.js';
import { RunLeaseGuard } from '../../runners/guards/run-lease.guard.js';
import type { LeaseContext } from '../../runners/services/runners.service.js';
import { BorrowSpendDto, ReleaseSpendDto } from '../../spend/dto/spend.dto.js';
import { type BorrowResult, LedgerService, type ReleaseResult } from '../../spend/services/ledger.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { parseRemoteEvents, remoteEventData } from '../lib/remote-events.js';
import { type ExpiredApproval, type RunContext, RunsService } from '../services/runs.service.js';
import { type AppendedEvents, RemoteRunEventsService } from '../services/remote-run-events.service.js';
import { RunStorageService, type SharedWrites } from '../services/run-storage.service.js';
import { RemoteEventMasks } from '../services/remote-event-masks.js';

/**
 * The runner protocol for a remote runner (contracts/remote-runners.md, "A run on a remote
 * runner"): the server runners' internal calls (runs-internal.controller.ts) at public paths, with
 * the run's lease (`Bearer ofrl_…`) instead of AGENTS_SERVICE_TOKEN. A lease opens its own run only.
 */
@ApiExcludeController()
@Public()
@UseGuards(RunLeaseGuard)
@Controller('v1/runner/runs')
export class RunsRemoteController {
  constructor(
    private readonly runs: RunsService,
    private readonly remoteEvents: RemoteRunEventsService,
    private readonly ledger: LedgerService,
    private readonly tasks: TasksService,
    private readonly runStorage: RunStorageService,
    private readonly masks: RemoteEventMasks,
  ) {}

  /** The run's context, without any model key. */
  @Get(':runId/context')
  @Header('Cache-Control', 'no-store')
  async context(@CurrentLease() lease: LeaseContext): Promise<RunContext> {
    const context = await this.runs.context(lease.runId, { remote: true });
    // Its storage narrowing is worked out at its start, as a server runner's run's: a server with the view reads within it.
    await this.runStorage.atStart(lease.runId);
    return context;
  }

  /**
   * The runner's events for the run, in order, into the run's own stream: each once, by its number
   * in the run (`seq`). A repeat is taken and ignored; a clash is `409` with `reason: "seq"`.
   */
  @Post(':runId/events')
  @HttpCode(202)
  async events(@CurrentLease() lease: LeaseContext, @Body() body: RemoteEventsDto): Promise<AppendedEvents> {
    if (lease.ended) throw conflict('This run has ended, so it takes no more events.');
    const events = parseRemoteEvents(body.events);
    const final = events.some((event) => event.type === 'run.finished' || event.type === 'run.failed');
    // A task run's changed files must be inside its folder, as the task is now.
    const folder = final && lease.kind === 'task' && lease.taskId ? ((await this.tasks.folderOf(lease.workspaceId, lease.taskId))?.path ?? null) : null;
    // The values sent to a server's run are masked again: a remote runner isn't trusted to (contracts/run-locations.md, "Secrets on a server").
    const mask = await this.masks.for(lease.runId);
    return this.remoteEvents.append(lease.runId, events, (event) => {
      const data = remoteEventData(event.type, event.data, { kind: lease.kind, folder, mac: lease.mac });
      return mask ? mask(data) : data;
    });
  }

  @Post(':runId/storage-token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  storageToken(@CurrentLease() lease: LeaseContext): Promise<{ token: string; expiresAt: Date; sharedWrites?: SharedWrites }> {
    // A task run's folder's root only, unless its runner mounts the workspace view (contracts/run-locations.md, "The workspace's files there").
    // `sharedWrites` while it may not write there: the run used its person's own account (RunStorageService.sharedWritesOf).
    return this.runStorage.storageToken(lease.runId, { remote: true });
  }

  @Post(':runId/approvals/:approvalId/expire')
  @HttpCode(200)
  expireApproval(@CurrentLease() lease: LeaseContext, @Param('approvalId') approvalId: string): Promise<ExpiredApproval> {
    return this.runs.expireApproval(lease.runId, approvalId);
  }

  /** Slices of the run's money, as for server runners (contracts/spend.md, "Slices"). */
  @Post(':runId/spend/borrow')
  @HttpCode(200)
  borrow(@CurrentLease() lease: LeaseContext, @Body() body: BorrowSpendDto): Promise<BorrowResult> {
    return this.ledger.borrow(lease.runId, body);
  }

  /** What an idle run holds goes back, as for server runners (contracts/spend.md, "Giving back"). */
  @Post(':runId/spend/release')
  @HttpCode(200)
  release(@CurrentLease() lease: LeaseContext, @Body() body: ReleaseSpendDto): Promise<ReleaseResult> {
    return this.ledger.release(lease.runId, body);
  }
}
