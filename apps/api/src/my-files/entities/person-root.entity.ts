import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A person's My files in a workspace (contracts/product-api.md, "My files and From chats"): their
 * own private share root, made the first time their signed-in session asks for a storage token.
 */
@Entity({ name: 'person_roots' })
export class PersonRoot {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The private root (a version-8 UUID: contracts/access-token.md, "Private roots"). */
  @Index({ unique: true })
  @Column({ type: 'uuid' })
  rootId: string;

  /** When the root was named "Private": made so, or renamed from "My files" once (null until then). */
  @Column({ type: 'timestamptz', nullable: true })
  namedPrivateAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
