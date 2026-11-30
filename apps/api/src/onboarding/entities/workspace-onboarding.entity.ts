import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { ConfirmedCompany, CurrentStep, OnboardingChoices, PageText, Steps } from '../lib/onboarding-types.js';
import { OnboardingLookup } from './onboarding-lookup.entity.js';

/**
 * A workspace's onboarding (contracts/onboarding.md, "Onboarding state"): made when its company is
 * confirmed, finished once, and kept after.
 */
@Entity({ name: 'workspace_onboarding' })
export class WorkspaceOnboarding {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid', nullable: true })
  startedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'started_by' })
  starter?: Relation<User>;

  @Column({ type: 'uuid', nullable: true })
  lookupId: string | null;
  @ManyToOne(() => OnboardingLookup, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'lookup_id' })
  lookup?: Relation<OnboardingLookup>;

  /** The step to show: a step, `first_result` or `finished`. */
  @Column({ type: 'text' })
  step: CurrentStep;

  @Column({ type: 'jsonb' })
  steps: Steps;

  @Column({ type: 'jsonb' })
  company: ConfirmedCompany;

  /** The pages' text, for the company knowledge run. Never returned. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  pages: PageText[];

  @Column({ type: 'jsonb', default: () => "'{}'" })
  choices: OnboardingChoices;

  @Column({ type: 'uuid', nullable: true })
  knowledgeRunId: string | null;
  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'knowledge_run_id' })
  knowledgeRun?: Relation<Run>;

  @Column({ type: 'uuid', nullable: true })
  knowledgeChatId: string | null;

  @Column({ type: 'uuid', nullable: true })
  firstRunId: string | null;
  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'first_run_id' })
  firstRun?: Relation<Run>;

  @Column({ type: 'uuid', nullable: true })
  firstChatId: string | null;

  /** Onboarding finished without a model, so the first result was skipped. */
  @Column({ type: 'boolean', default: false })
  firstResultSkipped: boolean;

  /** When the person's account was made: the "Email to first answer" timer starts here. */
  @Column({ type: 'timestamptz' })
  signedUpAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  firstAnswerAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
