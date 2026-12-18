import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import type { DiffAnchor } from '@otterflo/diff';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * A person's draft line comment on a pull request (contracts/pull-request-review.md, "What is
 * stored"), kept by Otterflo rather than as a GitHub pending review, so it works whether or not the
 * person connected GitHub. Deleted when posted, submitted, canceled, when the pull request is
 * merged or closed, or after 30 days unchanged.
 */
@Entity({ name: 'github_review_drafts' })
@Index(['userId', 'mountId', 'prNumber'])
export class GithubReviewDraft {
  /** The browser's UUID. */
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'uuid' })
  mountId: string;
  @ManyToOne(() => RepoMount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mount_id' })
  mount?: Relation<RepoMount>;

  @Column({ type: 'integer' })
  prNumber: number;

  @Column({ type: 'jsonb' })
  anchor: DiffAnchor;

  /** The head the person saw. */
  @Column({ type: 'text' })
  commitId: string;

  @Column({ type: 'text' })
  body: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
