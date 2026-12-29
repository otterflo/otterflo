import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';
import type { FileWords } from '../lib/file-words.js';

export const BODY_SOURCES = ['opened', 'summary', 'agent', 'ai', 'person', 'github'] as const;
export type BodySource = (typeof BODY_SOURCES)[number];

/**
 * How a pull request's description was last written (contracts/pull-request-review.md, "What is
 * stored"): by AI when Otterflo opened it, from the run's summary, by an agent, rewritten with AI,
 * edited by a person, or on GitHub. A pull request opened before this was built has no row.
 */
@Entity({ name: 'github_pull_bodies' })
@Check('chk_github_pull_bodies_source', `"source" IN (${BODY_SOURCES.map((source) => `'${source}'`).join(', ')})`)
export class GithubPullBody {
  @PrimaryColumn({ type: 'uuid' })
  mountId: string;
  @ManyToOne(() => RepoMount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mount_id' })
  mount?: Relation<RepoMount>;

  @PrimaryColumn({ type: 'integer' })
  prNumber: number;

  @Column({ type: 'text' })
  source: BodySource;

  @Column({ type: 'uuid', nullable: true })
  byUserId: string | null;

  /** An agent's, or the run whose end opened it. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** The SHA-256 of the body as Otterflo wrote it: a webhook's other body was written on GitHub. */
  @Column({ name: 'body_sha256', type: 'text', nullable: true })
  bodySha256: string | null;

  @Column({ type: 'timestamptz' })
  at: Date;

  /** What changed in each file, in plain words, as last written with a description by AI (lib/file-words.ts). */
  @Column({ type: 'jsonb', nullable: true })
  files: FileWords[] | null;
}
