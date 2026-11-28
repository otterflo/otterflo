import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/**
 * A server admin downloaded the storage key file (`exported`), or said they kept a copy outside
 * the server (`kept`): Settings › Otterflo Cloud's backup record. Never the key itself.
 */
@Entity({ name: 'storage_key_events' })
@Check('chk_storage_key_events_kind', `"kind" IN ('exported', 'kept')`)
export class StorageKeyEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  kind: 'exported' | 'kept';

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** Their name then, so the record outlives the account. */
  @Column({ type: 'text' })
  userName: string;

  @Column({ type: 'integer', nullable: true })
  keyVersion: number | null;

  @Index('idx_storage_key_events_created_at')
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
