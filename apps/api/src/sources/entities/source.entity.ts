import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Runner } from '../../runners/entities/runner.entity.js';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import {
  type Audience,
  ENFORCEMENTS,
  type Enforcement,
  NEW_COLUMN_POLICIES,
  type NewColumnPolicy,
  SOURCE_KINDS,
  SOURCE_STATUSES,
  type SourceCatalog,
  type SourceCheck,
  type SourceConnection,
  type SourceKind,
  type SourceRules,
  type SourceStatus,
} from '../lib/source-types.js';

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * A database a workspace connected, mounted in one team folder (contracts/data-sources.md). Its
 * password is sealed like model provider keys and is never returned or logged; it leaves the API
 * only sealed for the runner.
 */
@Entity({ name: 'sources' })
@Check(among('kind', SOURCE_KINDS))
@Check(among('enforcement', ENFORCEMENTS))
@Check(among('status', SOURCE_STATUSES))
@Check(among('new_columns', NEW_COLUMN_POLICIES))
// Names are unique in a workspace regardless of case (created in the migration).
@Index('uq_sources_workspace_id_lower_name', { synchronize: false })
export class Source {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The team folder it is mounted in. */
  @Index()
  @Column({ type: 'uuid' })
  teamId: string;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  @Column({ type: 'text' })
  kind: SourceKind;

  @Column({ type: 'text' })
  name: string;

  /**
   * Host, port, database, user and SSL mode. The password is in `passwordSealed`. Null for a source
   * a remote runner serves: its settings live only in that runner's own config.
   */
  @Column({ type: 'jsonb', nullable: true })
  connection: SourceConnection | null;

  /** The remote runner that serves it (contracts/remote-runners.md, "Sources on a runner"), or null. */
  @Column({ type: 'uuid', nullable: true })
  runnerId: string | null;
  @ManyToOne(() => Runner, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'runner_id' })
  runner?: Relation<Runner>;

  /** `v1.<iv>.<tag>.<ciphertext>`, sealed with the row's id as additional data. Null: no password. */
  @Column({ type: 'text', nullable: true })
  passwordSealed: string | null;

  /** The schemas it reads, in search order. */
  @Column({ type: 'jsonb', default: () => `'["public"]'` })
  schemas: string[];

  @Column({ type: 'text', default: 'checker' })
  enforcement: Enforcement;

  /** The default audience's database role, under `enforcement: "database"`. */
  @Column({ type: 'text', default: 'otterflo_default' })
  defaultDbRole: string;

  /** Most permissive first. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  audiences: Audience[];

  /** By schema, table and column. A column without a rule is hidden. */
  @Column({ type: 'jsonb', default: () => `'{}'` })
  rules: SourceRules;

  /** What the last introspection found. */
  @Column({ type: 'jsonb', nullable: true })
  catalog: SourceCatalog | null;

  /**
   * What columns that appear later get: the name rules, or no rule (hidden until reviewed).
   * Sources connected before 2026-11-28 have `hidden` (the migration).
   */
  @Column({ type: 'text', default: 'recommended' })
  newColumns: NewColumnPolicy;

  @Column({ type: 'text', default: 'untested' })
  status: SourceStatus;

  /** The last connection test, as returned by POST …/test. */
  @Column({ type: 'jsonb', nullable: true })
  lastCheck: SourceCheck | null;

  @Column({ type: 'timestamptz', nullable: true })
  checkedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
