import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * A person's Viewed mark on one file of a branch (contracts/git-changes.md, "Viewed and new to
 * you"): viewed while the file's blob is the one marked, stale once the branch changed it again.
 */
@Entity({ name: 'git_file_views' })
export class GitFileView {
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

  @PrimaryColumn({ type: 'text' })
  path: string;

  @Column({ type: 'text' })
  blobSha: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  viewedAt: Date;
}
