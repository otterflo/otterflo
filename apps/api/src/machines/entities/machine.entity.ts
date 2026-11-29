import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import {
  MACHINE_END_REASONS,
  MACHINE_OFF_REASONS,
  MACHINE_SIGN_INS,
  MACHINE_STATES,
  type MachineAccount,
  type MachineEndReason,
  type MachineOffReason,
  type MachineState,
} from '../lib/machine-types.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine"), one per person
 * per workspace while it lasts. The E2B sandbox's id and tokens stay with the runner: never here.
 */
@Entity({ name: 'machines' })
// One machine per person and workspace that isn't gone (created by the migration: a partial unique index).
@Index('uq_machines_person_live', { synchronize: false })
@Check(`"state" IN (${list(MACHINE_STATES)})`)
@Check(`"sign_in" IN (${list(MACHINE_SIGN_INS)})`)
@Check(`"end_reason" IS NULL OR "end_reason" IN (${list(MACHINE_END_REASONS)})`)
@Check(`"off_reason" IS NULL OR "off_reason" IN (${list(MACHINE_OFF_REASONS)})`)
export class Machine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Whose machine it is: only they see it. */
  @Index()
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'text', default: 'creating' })
  state: MachineState;

  /** From the last account probe. */
  @Column({ type: 'text', default: 'signed_out' })
  signIn: 'signed_out' | 'signed_in';

  /** `{ method, email, plan, loginExpiresAt }` while signed in; never a token. */
  @Column({ type: 'jsonb', nullable: true })
  account: MachineAccount | null;

  @Column({ type: 'text', nullable: true })
  claudeCodeVersion: string | null;

  /** When a run or a sign-in last started or ended in it. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastUsedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  /** Since when it is off (the server or the workspace turned machines off), or null while on. */
  @Column({ type: 'timestamptz', nullable: true })
  offSince: Date | null;

  @Column({ type: 'text', nullable: true })
  offReason: MachineOffReason | null;

  @Column({ type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  endReason: MachineEndReason | null;
}
