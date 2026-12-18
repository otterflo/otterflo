import { Check, Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

export const REWRITE_MODES = ['open', 'rewrite'] as const;
export type RewriteMode = (typeof REWRITE_MODES)[number];
export const REWRITE_STATUSES = ['rewriting', 'finished', 'failed', 'canceled'] as const;
export type RewriteStatus = (typeof REWRITE_STATUSES)[number];

/**
 * One AI-written pull request description (contracts/pull-request-review.md, "Rewrite with AI" and
 * "The title and description at open"): who it charged, the model, its tokens and cost and its
 * hold, as a search answer is kept (one of the ledger's held-call tables). Never its text. One
 * left unsettled 10 minutes is settled at its worst case by the next rewrite in the workspace.
 */
@Entity({ name: 'pull_request_rewrites' })
@Index(['workspaceId', 'month'])
@Check('chk_pull_request_rewrites_mode', `"mode" IN (${REWRITE_MODES.map((mode) => `'${mode}'`).join(', ')})`)
@Check('chk_pull_request_rewrites_status', `"status" IN (${REWRITE_STATUSES.map((status) => `'${status}'`).join(', ')})`)
export class PullRequestRewrite {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** Whom it charged. */
  @Column({ type: 'uuid' })
  userId: string;

  /** A task's pull request at open: its team, charged too. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  @Column({ type: 'text' })
  mode: RewriteMode;

  /** `open`: the run whose end opened it. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @Column({ type: 'uuid', nullable: true })
  mountId: string | null;

  @Column({ type: 'integer', nullable: true })
  prNumber: number | null;

  @Column({ type: 'jsonb' })
  model: { provider: string; id: string };

  @Column({ type: 'text', default: 'rewriting' })
  status: RewriteStatus;

  /** The month it counts in (its first day, UTC). */
  @Column({ type: 'date' })
  month: string;

  @Column({ type: 'boolean', default: false })
  included: boolean;

  /** On the included models: the day it counts in for the daily cap. */
  @Column({ type: 'date', nullable: true })
  includedDay: string | null;

  @Column({ type: 'boolean', default: true })
  priced: boolean;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  worstCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, nullable: true })
  costCents: string | null;

  @Column({ type: 'integer', default: 0 })
  inputTokens: number;

  @Column({ type: 'integer', default: 0 })
  outputTokens: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;
}
