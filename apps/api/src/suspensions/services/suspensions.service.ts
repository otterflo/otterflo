import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { MachinesService } from '../../machines/services/machines.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { SessionsService } from '../../sessions/services/sessions.service.js';
import {
  activeSuspension,
  findWorkspace,
  insertSuspension,
  liftSuspension,
  listSuspensions,
  type Query,
  type SuspensionView,
  suspensionLogLine,
} from '../../workspaces/lib/suspensions.js';
import type { SuspensionDto } from '../dto/suspensions.dto.js';

/** What applying a suspension did. */
export interface Applied {
  runs: number;
  sessions: number;
  machines: number;
}

/**
 * The kill switch for one workspace (contracts/product-api.md, "Suspended workspaces"): server
 * admins suspend it and lift it; suspending stops its runs, ends its sessions and turns its cloud
 * machines off, and SuspensionGate refuses its starts, webhooks and invitations while it lasts.
 * Every suspension is kept; each suspend and lift logs one JSON line. The host's command
 * (src/cli.ts) writes the same rows; SuspensionSweepService applies them here within 30 seconds.
 */
@Injectable()
export class SuspensionsService {
  private readonly logger = new Logger(SuspensionsService.name);
  private readonly query: Query;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cloud: CloudService,
    private readonly runs: RunsService,
    private readonly sessions: SessionsService,
    private readonly machines: MachinesService,
  ) {
    this.query = (sql, params) => this.dataSource.query(sql, params);
  }

  async list(actor: Actor, status: 'active' | 'all' = 'active'): Promise<SuspensionDto[]> {
    await this.admin(actor, 'See suspended workspaces');
    return (await listSuspensions(this.query, status === 'all')).map(dtoOf);
  }

  async suspend(actor: Actor, workspaceKey: string, reason: string): Promise<SuspensionDto> {
    await this.admin(actor, 'Suspend a workspace');
    const workspace = await this.workspace(workspaceKey);
    const view = await insertSuspension(this.query, { workspaceId: workspace.id, reason: reason.trim(), by: { userId: actor.userId, name: displayName(actor) }, source: 'web' });
    if (!view) throw conflict(`${workspace.name} is suspended already.`);
    this.logger.log(suspensionLogLine('workspace.suspended', view));
    await this.apply(view).catch((error: unknown) => this.logger.warn(`${workspace.slug} is suspended; the sweep finishes stopping it: ${String(error)}`));
    return dtoOf(view);
  }

  async resume(actor: Actor, workspaceKey: string): Promise<SuspensionDto> {
    await this.admin(actor, 'Resume a workspace');
    const workspace = await this.workspace(workspaceKey);
    const view = await liftSuspension(this.query, workspace.id, { userId: actor.userId, name: displayName(actor) }, 'web');
    if (!view) throw notFound(`${workspace.name} isn't suspended.`);
    this.logger.log(suspensionLogLine('workspace.resumed', view));
    // Its machines turn back on at once; nothing stopped starts again.
    await this.machines.sweep(new Date(), workspace.id).catch((error: unknown) => this.logger.warn(`${workspace.slug}: its machines turn on at the next sweep: ${String(error)}`));
    return dtoOf(view);
  }

  /**
   * Stops what a suspended workspace still has going: its runs, its sessions, its machines. Safe to
   * repeat: runs already asked to stop and sessions already ended are left alone.
   */
  async apply(view: Pick<SuspensionView, 'workspace'>): Promise<Applied> {
    const runs = await this.runs.stopSuspended(view.workspace.id, view.workspace.name);
    const sessions = await this.sessions.endWorkspace(view.workspace.id);
    const machines = (await this.machines.sweep(new Date(), view.workspace.id)).turnedOff;
    return { runs, sessions, machines };
  }

  /** Every suspended workspace, applied again: the sweep's work. */
  async applyAll(): Promise<Applied> {
    const total: Applied = { runs: 0, sessions: 0, machines: 0 };
    for (const view of await listSuspensions(this.query, false)) {
      try {
        const applied = await this.apply(view);
        total.runs += applied.runs;
        total.sessions += applied.sessions;
        total.machines += applied.machines;
        if (applied.runs || applied.sessions || applied.machines) {
          this.logger.log(JSON.stringify({ event: 'workspace.suspension_applied', workspaceId: view.workspace.id, slug: view.workspace.slug, ...applied }));
        }
      } catch (error) {
        this.logger.warn(`Suspended ${view.workspace.slug}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return total;
  }

  /** Whether a workspace is suspended, for the sweep's tests. */
  isSuspended(workspaceId: string): Promise<boolean> {
    return activeSuspension(this.query, workspaceId).then((view) => view !== null);
  }

  private async workspace(key: string): Promise<{ id: string; name: string; slug: string }> {
    const workspace = await findWorkspace(this.query, key);
    if (!workspace) throw notFound('Workspace not found.');
    return workspace;
  }

  /** A server admin (SERVER_ADMIN_EMAILS, else the oldest workspace's owners), signed in in a browser. */
  private async admin(actor: Actor, what: string): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden(`${what} needs a server admin signed in, in a browser: not an API key.`);
    if (!(await this.cloud.isServerAdmin(actor))) throw forbidden(`Only server admins can ${what.charAt(0).toLowerCase()}${what.slice(1)}.`);
  }
}

function dtoOf(view: SuspensionView): SuspensionDto {
  return {
    id: view.id,
    workspace: view.workspace,
    reason: view.reason,
    suspendedAt: view.suspendedAt,
    suspendedBy: view.suspendedBy,
    source: view.source,
    liftedAt: view.liftedAt,
    liftedBy: view.liftedBy,
  };
}
