import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique, UpdateDateColumn } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { SHARE_LEVELS, type ShareLevel } from '../lib/person-shares.js';

/**
 * One private item shared with one person (contracts/person-shares.md, "Shares"): a node of its
 * owner's My files (`root_id`, as it was when shared) and a member, to view or to edit. It hangs
 * on both people's memberships, so it goes when either leaves or is removed. `name` and `kind` are
 * the item as last seen, for answers while the storage service is out of reach.
 */
@Entity({ name: 'person_shares' })
@Unique('uq_person_shares_node_id_user_id', ['nodeId', 'userId'])
@Check(`"level" IN (${SHARE_LEVELS.map((level) => `'${level}'`).join(', ')})`)
@Check(`"kind" IN ('file', 'folder')`)
@Check(`"owner_user_id" <> "user_id"`)
export class PersonShare {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Index()
  @Column({ type: 'uuid' })
  nodeId: string;

  /** The owner's My files when it was shared: the storage service reaches the item only while it is still there. */
  @Column({ type: 'uuid' })
  rootId: string;

  @Index()
  @Column({ type: 'uuid' })
  ownerUserId: string;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'owner_user_id', referencedColumnName: 'userId' },
  ])
  ownerMembership?: Relation<Member>;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  @Column({ type: 'text' })
  level: ShareLevel;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text' })
  kind: 'file' | 'folder';

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
