import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

export const TOOL_RULE_VALUES = ['allowed', 'ask', 'off'] as const;
export type ToolRuleValue = (typeof TOOL_RULE_VALUES)[number];

/**
 * Whether an agent may use a tool: Allowed runs it, Ask waits for an approval, Off never offers
 * it. A rule without `userId` is the workspace's; a rule with one is that person's own, which
 * `always_allow` writes and which wins over the workspace's.
 */
@Entity({ name: 'tool_rules' })
@Check(`"rule" IN (${TOOL_RULE_VALUES.map((value) => `'${value}'`).join(', ')})`)
// One workspace rule and one personal rule per tool (partial unique indexes, created in the migration).
@Index('uq_tool_rules_workspace_id_tool', { synchronize: false })
@Index('uq_tool_rules_workspace_id_user_id_tool', { synchronize: false })
export class ToolRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** A tool name (`write_file`), or `*` for every tool without a rule of its own. */
  @Column({ type: 'text' })
  tool: string;

  @Column({ type: 'text' })
  rule: ToolRuleValue;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Set for a person's own rule; null for the workspace's. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;
}
