import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { PROVIDER_KINDS, type ProviderKind } from '../lib/model-catalog.js';

/**
 * A model provider a workspace added, with its own key, or a speech provider (dictation only). The key is encrypted at rest
 * (AES-256-GCM, key derived from BETTER_AUTH_SECRET) and is never returned or logged.
 */
@Entity({ name: 'model_providers' })
@Check(`"provider" IN (${PROVIDER_KINDS.map((provider) => `'${provider}'`).join(', ')})`)
export class ModelProvider {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  provider: ProviderKind;

  @Column({ type: 'text' })
  label: string;

  /** For OpenAI-compatible endpoints (and OpenAI through a proxy). */
  @Column({ type: 'text', nullable: true })
  baseUrl: string | null;

  /** `v1.<iv>.<tag>.<ciphertext>`, sealed with the row's id as additional data. Null: no key. */
  @Column({ type: 'text', nullable: true })
  apiKeySealed: string | null;

  /** Models declared for an OpenAI-compatible endpoint. Known providers use the catalog. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  models: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Who added it. Null for providers added before this was recorded, or once that person is deleted. */
  @Column({ type: 'uuid', nullable: true })
  addedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'added_by' })
  adder?: Relation<User>;
}
