import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { GithubTaskBranch } from '../../github/entities/github-task-branch.entity.js';
import type { KeptFile, MoreFiles } from '../lib/change-types.js';

/**
 * The whole branch as it stood at its latest turn's end (contracts/git-changes.md, "What is
 * stored"): what Whole branch shows before a push. Each new turn replaces it.
 */
@Entity({ name: 'git_branch_snapshots' })
export class GitBranchSnapshot {
  @PrimaryColumn({ type: 'uuid' })
  branchId: string;
  @OneToOne(() => GithubTaskBranch, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'branch_id' })
  branchRow?: Relation<GithubTaskBranch>;

  @Column({ type: 'uuid' })
  runId: string;

  @Column({ type: 'integer' })
  turn: number;

  @Column({ type: 'text' })
  mergeBase: string;

  @Column({ type: 'text' })
  headSha: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  files: KeptFile[];

  @Column({ type: 'jsonb', default: () => `'{"count": 0, "additions": 0, "deletions": 0}'` })
  moreFiles: MoreFiles;

  @Column({ type: 'integer', default: 0 })
  additions: number;

  @Column({ type: 'integer', default: 0 })
  deletions: number;

  /** Never logged. */
  @Column({ type: 'text', nullable: true, select: false })
  patch: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
