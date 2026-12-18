import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';

export const POSTED_KINDS = ['comment', 'line_comment', 'reply', 'review'] as const;
export type PostedKind = (typeof POSTED_KINDS)[number];

/**
 * Every comment, reply and review Otterflo posted on a pull request (contracts/pull-request-review.md,
 * "What is stored"): who pressed it, as whom it went, and the run for an agent's. The page names
 * such a comment from this record ("Alex Morgan via Otterflo", "Otterflo for Alex"), never from
 * its footer, which anyone could type. Kept while the mount lasts.
 */
@Entity({ name: 'github_posted_comments' })
@Index(['mountId', 'prNumber'])
@Index(['githubId'])
@Check('chk_github_posted_comments_kind', `"kind" IN (${POSTED_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
@Check('chk_github_posted_comments_acted_as', `"acted_as" IN ('app', 'person')`)
export class GithubPostedComment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  mountId: string;
  @ManyToOne(() => RepoMount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mount_id' })
  mount?: Relation<RepoMount>;

  /** `owner/name`. */
  @Column({ type: 'text' })
  repo: string;

  @Column({ type: 'integer' })
  prNumber: number;

  /** GitHub's numeric id of the comment or review. */
  @Column({ type: 'text' })
  githubId: string;

  /** GitHub's GraphQL id, when its answer had it. */
  @Column({ type: 'text', nullable: true })
  nodeId: string | null;

  @Column({ type: 'text' })
  kind: PostedKind;

  /** Who pressed it; null for an agent's. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  /** An agent's: its run. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @Column({ type: 'text' })
  actedAs: 'app' | 'person';

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
