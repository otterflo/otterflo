import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppError } from '../../common/lib/errors.js';
import { suspendedChangeMessage, suspendedMessage } from '../lib/suspensions.js';

/**
 * Whether a workspace is suspended (contracts/product-api.md, "Suspended workspaces"), for the
 * places that refuse while it is: every run start, routines' webhooks, invitations, cloud machines,
 * and every change (WorkspaceAccessService), plugin call and MCP tool call.
 * Read from the database each time, so a suspension the host's command made counts at once.
 */
@Injectable()
export class SuspensionGate {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** When each of these workspaces was suspended, for those that are. */
  async suspendedSince(workspaceIds: readonly string[]): Promise<Map<string, Date>> {
    if (!workspaceIds.length) return new Map();
    const rows: Array<{ workspace_id: string; suspended_at: Date }> = await this.dataSource.query(
      `SELECT "workspace_id", "suspended_at" FROM "workspace_suspensions" WHERE "workspace_id" = ANY($1::uuid[]) AND "lifted_at" IS NULL`,
      [workspaceIds],
    );
    return new Map(rows.map((row) => [row.workspace_id, row.suspended_at]));
  }

  async isSuspended(workspaceId: string): Promise<boolean> {
    return (await this.suspendedSince([workspaceId])).size > 0;
  }

  /** `403` `workspace_suspended` while the workspace is suspended. */
  async refuse(workspaceId: string): Promise<void> {
    const name = await this.suspendedName(workspaceId);
    if (name !== null) throw new AppError('workspace_suspended', suspendedMessage(name), 403);
  }

  /** The same for a change, a plugin call or a tool call, which says so. */
  async refuseChange(workspaceId: string): Promise<void> {
    const name = await this.suspendedName(workspaceId);
    if (name !== null) throw new AppError('workspace_suspended', suspendedChangeMessage(name), 403);
  }

  /** The workspace's name while it is suspended, else null. */
  private async suspendedName(workspaceId: string): Promise<string | null> {
    const rows: Array<{ name: string }> = await this.dataSource.query(
      `SELECT w."name" FROM "workspace_suspensions" s JOIN "workspaces" w ON w."id" = s."workspace_id" WHERE s."workspace_id" = $1 AND s."lifted_at" IS NULL`,
      [workspaceId],
    );
    return rows[0]?.name ?? null;
  }

  /** The same, to a member only: anyone else learns nothing here, and gets the caller's usual answer. */
  async refuseMember(userId: string, workspaceId: string): Promise<void> {
    const member: unknown[] = await this.dataSource.query(`SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    if (member.length) await this.refuse(workspaceId);
  }
}
