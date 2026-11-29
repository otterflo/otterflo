import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { OrderPlace, OtterfloStarts, PlaceAllow } from '../lib/places.js';

/**
 * What an admin bounds (contracts/run-locations.md, "What an admin can restrict"): which personal
 * places people may use, whether fallbacks may land on the workspace's keys, where runs Otterflo
 * starts go with `auto`, and the order of people who haven't set one. No row: the defaults.
 */
@Entity({ name: 'workspace_run_locations' })
@Check('chk_workspace_run_locations_keys_fallback', `"keys_fallback" IN ('within_budget', 'never')`)
export class WorkspaceRunLocations {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** `{ mac, server, machine }`, each true unless turned off. */
  @Column({ type: 'jsonb', default: () => `'{}'` })
  allow: Partial<PlaceAllow>;

  @Column({ type: 'text', default: 'within_budget' })
  keysFallback: string;

  /** `{ where: "cloud" | "runner:<id>", then: "cloud" | null }`. */
  @Column({ type: 'jsonb', default: () => `'{}'` })
  otterfloStarts: Partial<OtterfloStarts>;

  /** Null: `[cloud]`. */
  @Column({ type: 'jsonb', nullable: true })
  defaultOrder: OrderPlace[] | null;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
