import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import type { FavoriteKind } from '../lib/favorites.js';

/** What a favorite looked like at its last good look, kept for when the storage service doesn't answer. */
export interface FavoriteSnapshot {
  name: string;
  node: { rootId: string; path: string; nodeKind: 'file' | 'folder'; mediaType: string | null } | null;
  teamspace: { teamId: string; name: string; color: string; icon: string } | null;
  private: boolean;
}

/**
 * Something a person starred in a workspace (contracts/side-panel.md, "Favorites"), in their own
 * order (`rank`, a fractional index compared with COLLATE "C"). The row hangs on their membership,
 * so it goes when they leave.
 */
@Entity({ name: 'favorites' })
@Index(['workspaceId', 'userId', 'kind', 'itemId'], { unique: true })
export class Favorite {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  @Column({ type: 'text' })
  kind: FavoriteKind;

  @Column({ type: 'uuid' })
  itemId: string;

  @Column({ type: 'text' })
  rank: string;

  @Column({ type: 'jsonb', nullable: true })
  snapshot: FavoriteSnapshot | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
