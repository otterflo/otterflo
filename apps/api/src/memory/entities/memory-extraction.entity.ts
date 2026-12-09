import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * One extraction model call (contracts/memory.md, "Cost"): what it held and cost, through the same
 * ledger as search answers. No transcript, candidate or memory text.
 */
@Entity({ name: 'memory_extractions' })
export class MemoryExtraction {
  @PrimaryColumn({ type: 'uuid' })
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'uuid' })
  userId: string;
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @Column({ type: 'text', nullable: true })
  taskId: string | null;
  @Column({ type: 'jsonb' })
  model: { provider: string; id: string };
  @Column({ type: 'text' })
  status: 'answering' | 'finished' | 'failed' | 'canceled';
  @Column({ type: 'date' })
  month: string;
  @Column({ type: 'boolean' })
  included: boolean;
  @Column({ type: 'date', nullable: true })
  includedDay: string | null;
  @Column({ type: 'numeric', precision: 16, scale: 4 })
  worstCents: string;
  @Column({ type: 'numeric', precision: 16, scale: 4 })
  heldCents: string;
  @Column({ type: 'numeric', precision: 16, scale: 4 })
  spentCents: string;
  @Column({ type: 'numeric', precision: 16, scale: 4, nullable: true })
  costCents: string | null;
  @Column({ type: 'boolean' })
  priced: boolean;
  @Column({ type: 'integer' })
  inputTokens: number;
  @Column({ type: 'integer' })
  outputTokens: number;
  @Column({ type: 'jsonb' })
  counts: Record<string, number>;
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;
}
