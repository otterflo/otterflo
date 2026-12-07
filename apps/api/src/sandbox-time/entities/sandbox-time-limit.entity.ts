import { Check, Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * What billing last said about a payer's sandbox time (contracts/run-locations.md, "Included time
 * and overage"): `usage.limit` for `sandboxes` at 80% and 100%. `scope` is the workspace's id
 * (hosted: each workspace's plan pays), `instance` (a linked server's account pays), or
 * `person:<userId>`: a person's own time across their workspaces, in the alpha
 * (contracts/plans-and-billing.md, "The alpha's spend guard").
 */
@Entity({ name: 'sandbox_time_limits' })
@Check('chk_sandbox_time_limits_state', `"state" IN ('warning', 'reached')`)
export class SandboxTimeLimit {
  @PrimaryColumn({ type: 'text' })
  scope: string;

  @Column({ type: 'text' })
  state: 'warning' | 'reached';

  /** Extra time is on: past the included time, runs go on as overage, up to the owner's cap. */
  @Column({ type: 'boolean', default: false })
  overage: boolean;

  /** The overage cap is reached too: no more time this period. */
  @Column({ type: 'boolean', default: false })
  capReached: boolean;

  /** The plan's included seconds this period, when billing says. */
  @Column({ type: 'numeric', nullable: true })
  includedSeconds: string | null;

  @Column({ type: 'timestamptz' })
  resetsAt: Date;

  /** The plan the cloud said it is on (`billing`, `alpha`, `development`), which picks the words at the door; null when it said none. */
  @Column({ type: 'text', nullable: true })
  mode: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
