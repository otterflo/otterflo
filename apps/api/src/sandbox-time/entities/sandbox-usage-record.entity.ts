import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { SandboxMeter, SandboxRecordDimensions } from '../lib/sandbox-time.js';

/**
 * A usage record of Otterflo's sandbox time (contracts/run-locations.md, "Usage records"): one per
 * sandbox, minute and meter, written once (`ref` `<sandboxId>:<minute>` with its meter is unique,
 * so a retry is stored once). Hosted Otterflo's runners send them; billing reads them.
 */
@Entity({ name: 'sandbox_usage_records' })
@Index('uq_sandbox_usage_records_meter_ref', ['meter', 'ref'], { unique: true })
@Index('idx_sandbox_usage_records_workspace_id_at', ['workspaceId', 'at'])
@Index('idx_sandbox_usage_records_unsent', ['at'], { where: '"sent_at" IS NULL' })
@Index(['runId'])
export class SandboxUsageRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** Always `sandboxes`. */
  @Column({ type: 'text', default: 'sandboxes' })
  service: string;

  @Column({ type: 'text' })
  meter: SandboxMeter;

  /** Seconds of a standard sandbox (2 vCPUs, 2 GiB), raw vCPU or GiB seconds, or GiB hours for the paused gauge. */
  @Column({ type: 'numeric' })
  quantity: string;

  @Column({ type: 'text' })
  unit: 'seconds' | 'hours';

  @Column({ type: 'jsonb', default: () => `'{}'` })
  dimensions: SandboxRecordDimensions;

  /** The run that was working, when one was: run usage's `sandboxSeconds`. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** The minute (or, for the paused gauge, the day) it counts in. */
  @Column({ type: 'timestamptz' })
  at: Date;

  @Column({ type: 'text' })
  ref: string;

  /** When Otterflo Cloud took it (`POST /v1/instance/usage/sandboxes`, SandboxTimeReporter), or null while it waits. */
  @Column({ type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
