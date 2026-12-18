import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';
import { User } from '../../users/entities/user.entity.js';

/** The last head a person saw a branch at (contracts/git-changes.md, "Viewed and new to you"). */
@Entity({ name: 'git_branch_seen' })
export class GitBranchSeen {
  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @PrimaryColumn({ type: 'uuid' })
  mountId: string;
  @ManyToOne(() => RepoMount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mount_id' })
  mount?: Relation<RepoMount>;

  @PrimaryColumn({ type: 'text' })
  branch: string;

  @Column({ type: 'text' })
  sha: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  seenAt: Date;
}
