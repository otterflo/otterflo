import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { WorkspaceSlug } from '../entities/workspace-slug.entity.js';
import { listReaches, splitEntries } from '../lib/operator-lists.js';

/** How long a list's slugs stay resolved: a slug a workspace takes later counts within a minute. */
const RESOLVE_EVERY_MS = 60_000;

type ListName = 'MACHINES_WORKSPACES' | 'SANDBOX_EGRESS_WORKSPACES';

/**
 * The operator's workspace lists (docs/development.md, "Environment variables"): which workspaces
 * get cloud machines (MACHINES_WORKSPACES, under MACHINES) and the internet in this server's own
 * sandboxes (SANDBOX_EGRESS_WORKSPACES, under the runner's SANDBOX_EGRESS). Slugs are looked up in
 * `workspace_slugs`, so a slug a workspace had keeps naming it; an id never changes, so prefer ids.
 * Hosted Otterflo (OTTERFLO_CLOUD_SERVICE_TOKEN set) takes ids only: anyone can sign up there and
 * take a slug the operator meant for someone else, so its lists' slugs are ignored.
 */
@Injectable()
export class OperatorListsService {
  private readonly logger = new Logger(OperatorListsService.name);
  private readonly resolved = new Map<ListName, { at: number; ids: Promise<Set<string>> }>();
  private readonly warned = new Set<ListName>();

  constructor(
    @InjectRepository(WorkspaceSlug) private readonly slugs: Repository<WorkspaceSlug>,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** Cloud machines for this workspace: MACHINES on, and the workspace on MACHINES_WORKSPACES (or the list empty). */
  async machinesFor(workspaceId: string): Promise<boolean> {
    return this.env.MACHINES && (await this.reaches('MACHINES_WORKSPACES', workspaceId));
  }

  /** Whether this workspace's runs on this server's own runners may have the internet (the runner's SANDBOX_EGRESS still decides). */
  egressFor(workspaceId: string): Promise<boolean> {
    return this.reaches('SANDBOX_EGRESS_WORKSPACES', workspaceId);
  }

  private async reaches(name: ListName, workspaceId: string): Promise<boolean> {
    if (!this.env[name].length) return true;
    return listReaches(await this.idsOf(name), workspaceId);
  }

  private idsOf(name: ListName): Promise<Set<string>> {
    const kept = this.resolved.get(name);
    if (kept && Date.now() - kept.at < RESOLVE_EVERY_MS) return kept.ids;
    const { ids, slugs: listed } = splitEntries(this.env[name]);
    const hosted = !!this.env.OTTERFLO_CLOUD_SERVICE_TOKEN;
    if (hosted && listed.length && !this.warned.has(name)) {
      this.warned.add(name);
      this.logger.warn(`${name} names workspaces by slug (${listed.join(', ')}): hosted Otterflo takes ids only, so those entries reach nothing.`);
    }
    const slugs = hosted ? [] : listed;
    const resolving = (async () => {
      const found = slugs.length ? await this.slugs.find({ where: { slug: In(slugs) }, select: { workspaceId: true } }) : [];
      return new Set([...ids, ...found.map((row) => row.workspaceId.toLowerCase())]);
    })();
    // A failed lookup is tried again at the next call, not kept.
    resolving.catch(() => this.resolved.delete(name));
    this.resolved.set(name, { at: Date.now(), ids: resolving });
    return resolving;
  }
}
