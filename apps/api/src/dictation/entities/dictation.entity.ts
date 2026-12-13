import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * One dictated recording sent to a transcription model (contracts/spend.md, "Dictation"): who it
 * charged, what it held and cost, and how long it was, through the same ledger as search answers.
 * No audio and no text.
 */
@Entity({ name: 'dictations' })
export class Dictation {
  @PrimaryColumn({ type: 'uuid' })
  id: string;
  @Column({ type: 'uuid' })
  workspaceId: string;
  @Column({ type: 'uuid' })
  userId: string;
  @Column({ type: 'jsonb' })
  model: { provider: string; id: string };
  @Column({ type: 'text' })
  status: 'transcribing' | 'finished' | 'failed' | 'canceled';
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
  /** False for a model without a price: no budget may charge it. */
  @Column({ type: 'boolean' })
  priced: boolean;
  /** The audio's length, as the provider counted it (else as Otterflo knew it). */
  @Column({ type: 'numeric', precision: 10, scale: 2 })
  seconds: string;
  /** Always 0: transcription is priced by the audio's length. Kept so dictations settle as answers do. */
  @Column({ type: 'integer' })
  inputTokens: number;
  @Column({ type: 'integer' })
  outputTokens: number;
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;
}
