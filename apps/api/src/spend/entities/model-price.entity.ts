import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace's price for one of its OpenAI-compatible models, in US dollars per million tokens
 * (contracts/spend.md, "Model prices"). The runner's table prices every other model.
 */
@Entity({ name: 'model_prices' })
@Check(`"provider" IN ('openai-compatible')`)
@Unique(['workspaceId', 'provider', 'model'])
export class ModelPrice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'text' })
  model: string;

  @Column({ type: 'numeric', precision: 12, scale: 6 })
  inputUsdPerMTok: string;

  @Column({ type: 'numeric', precision: 12, scale: 6 })
  outputUsdPerMTok: string;

  /** Null: cached input costs the input price. */
  @Column({ type: 'numeric', precision: 12, scale: 6, nullable: true })
  cachedInputUsdPerMTok: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;
}
