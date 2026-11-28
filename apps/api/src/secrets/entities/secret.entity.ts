import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { ScopeKind, SecretUse } from '../lib/secret-rules.js';

/**
 * A secret a workspace keeps for its runs (contracts/secrets.md): an environment variable a run
 * gets in its sandbox when its scope and `uses` cover the run. The value is sealed at rest
 * (AES-256-GCM, a key derived from BETTER_AUTH_SECRET) and never returned or logged.
 */
@Entity({ name: 'secrets' })
@Check(`"scope_kind" IN ('workspace', 'folder', 'repo')`)
// One per name and scope (created in the migration).
@Index('uq_secrets_workspace_id_name_scope_key', { synchronize: false })
export class Secret {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The environment variable, such as `STRIPE_SECRET_KEY`. */
  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text' })
  scopeKind: ScopeKind;

  /** A folder's team, or the team folder a repo was mounted in when the secret was set. Null for the whole workspace. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team> | null;

  /** A folder's path below its team folder (`""` for the team folder itself). Null for the others. */
  @Column({ type: 'text', nullable: true })
  subpath: string | null;

  /** A repo's mount. No foreign key: an unmounted repo leaves the secret, reaching no run. */
  @Column({ type: 'uuid', nullable: true })
  mountId: string | null;

  /** `owner/name` of the repo when it was set, for when it is unmounted. */
  @Column({ type: 'text', nullable: true })
  repo: string | null;

  /** `workspace`, `folder:<teamId>:<lower(subpath)>` or `repo:<mountId>`: unique with the name. */
  @Column({ type: 'text' })
  scopeKey: string;

  @Column({ type: 'jsonb' })
  uses: SecretUse[];

  /** The routines that may use it; null for every routine. */
  @Column({ type: 'jsonb', nullable: true })
  routineIds: string[] | null;

  /** `v1.<iv>.<tag>.<ciphertext>`, sealed with the row's id as additional data. */
  @Column({ type: 'text' })
  valueSealed: string;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User> | null;

  /** Who last saved its value. */
  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** When its value was last saved (not when its scope or uses changed). */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;
}
