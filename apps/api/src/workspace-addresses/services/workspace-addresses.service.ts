import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { WorkspacesService } from '../../workspaces/services/workspaces.service.js';
import { SLUG_REGEX } from '../../workspaces/lib/slug.js';
import type { AddressCheckDto, AddressDto } from '../dto/workspace-addresses.dto.js';
import { type JoinRequestRow, toJoinRequestDto } from '../lib/join-request-rows.js';
import { AddressRateLimitService } from './address-rate-limit.service.js';

/** A workspace found by an address, its current one or an old one. */
export interface AddressedWorkspace {
  id: string;
  name: string;
  /** Its slug now. */
  slug: string;
}

/**
 * Workspace addresses (contracts/product-api.md, "Workspace addresses"): checking a slug as someone
 * types it, and resolving one for the web app's `/w/{slug}` pages. Both are for signed-in people,
 * within one budget. Resolving never opens anything: a non-member learns only that the address
 * exists and its current slug, and every request in the workspace checks membership as before.
 */
@Injectable()
export class WorkspaceAddressesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly workspaces: WorkspacesService,
    private readonly access: WorkspaceAccessService,
    private readonly limits: AddressRateLimitService,
  ) {}

  /** Whether a slug is free for a new workspace, or for `workspaceId` (one the caller is in). */
  async check(actor: Actor, slug: string, workspaceId?: string): Promise<AddressCheckDto> {
    if (actor.apiKey) throw forbidden('Checking addresses is for a signed-in person, not an API key.');
    await this.limits.take(actor.userId);
    if (workspaceId !== undefined) await this.access.membership(actor, workspaceId);
    const reason = await this.workspaces.slugProblemFor(slug, workspaceId?.toLowerCase() ?? null);
    return { slug, available: !reason, reason };
  }

  /** The workspace an address means: for a member, as `GET /v1/me` lists it; for anyone else, nothing but its current slug. */
  async resolve(actor: Actor, slug: string): Promise<AddressDto> {
    if (actor.apiKey) throw forbidden('Opening a workspace by its address is for a signed-in person, not an API key.');
    await this.limits.take(actor.userId);
    const found = await this.find(slug);
    if (!found) throw notFound('No workspace has this address.');
    const workspace = await this.workspaces.summaryFor(actor.userId, found.id);
    if (workspace) return { slug, currentSlug: found.slug, member: true, workspace, joinRequest: null };
    const [newest]: JoinRequestRow[] = await this.dataSource.query(
      `SELECT r."id", r."status", r."created_at", r."expires_at", r."answered_at" FROM "workspace_join_requests" r
       WHERE r."workspace_id" = $1 AND r."user_id" = $2 ORDER BY r."created_at" DESC, r."id" DESC LIMIT 1`,
      [found.id, actor.userId],
    );
    return { slug, currentSlug: found.slug, member: false, workspace: null, joinRequest: newest ? toJoinRequestDto(newest) : null };
  }

  /** The workspace that has or had `slug`, or null (also for a slug that isn't one). */
  async find(slug: string, tx: EntityManager | DataSource = this.dataSource): Promise<AddressedWorkspace | null> {
    if (!SLUG_REGEX.test(slug)) return null;
    const [row]: AddressedWorkspace[] = await tx.query(
      `SELECT w."id", w."name", w."slug" FROM "workspace_slugs" s JOIN "workspaces" w ON w."id" = s."workspace_id" WHERE s."slug" = $1`,
      [slug],
    );
    return row ?? null;
  }
}
