import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * One generate_image call (contracts/spend.md, "Images"): who it charged, what it held and cost,
 * and what it used, through the same ledger as search answers. A run's image also counts in its
 * run's own limit (`run_spend.plugin_held_cents` and `plugin_spent_cents`). No prompt, image or path.
 */
@Entity({ name: 'image_generations' })
export class ImageGeneration {
  @PrimaryColumn({ type: 'uuid' })
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'uuid' })
  userId: string;
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  /** The run that made it; null for a connected agent's or an API key's call outside a run. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;
  @Column({ type: 'jsonb' })
  model: { provider: string; id: string };
  /** `1K`, `2K` or `4K`. */
  @Column({ type: 'text' })
  size: string;
  @Column({ type: 'text' })
  status: 'generating' | 'finished' | 'failed' | 'canceled';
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
  @Column({ type: 'integer' })
  inputTokens: number;
  /** Text and thinking. */
  @Column({ type: 'integer' })
  outputTokens: number;
  @Column({ type: 'integer' })
  imageTokens: number;
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;
}
