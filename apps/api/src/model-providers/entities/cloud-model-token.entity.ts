import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';

/**
 * A run's token for Otterflo Cloud's models (contracts/cloud-services.md, "How a run uses it"):
 * only its id at the cloud, so the API can revoke it when the run ends. Never the token itself,
 * which goes once to the runner, in the run's context.
 */
@Entity({ name: 'cloud_model_tokens' })
export class CloudModelToken {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @OneToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** The cloud's id for it (`mtk_…`): not secret. */
  @Column({ type: 'text' })
  tokenId: string;

  @Index('idx_cloud_model_tokens_expires_at')
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** When the cloud was told it ended; null while it lives. */
  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
