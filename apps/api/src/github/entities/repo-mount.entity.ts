import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A GitHub repo mounted at a path in a team folder (contracts/github.md, "Repo mounts"). Who can
 * read the folder can use the repo. Inside its folder git owns the files.
 */
@Entity({ name: 'repo_mounts' })
// A repo is mounted once per workspace, and a path once per team folder, regardless of case
// (both created in the migration).
@Index('uq_repo_mounts_workspace_id_lower_repo', { synchronize: false })
@Index('uq_repo_mounts_team_id_lower_subpath', { synchronize: false })
export class RepoMount {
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

  /** The path below the team folder, `projects/acme/app`. */
  @Column({ type: 'text' })
  subpath: string;

  /** `owner/name`, as GitHub spells it. */
  @Column({ type: 'text' })
  repo: string;

  /** GitHub's id of the repository. */
  @Column({ type: 'text' })
  repoId: string;

  @Column({ type: 'text' })
  defaultBranch: string;

  /** GitHub's id of the installation that serves it. */
  @Column({ type: 'text' })
  installationId: string;

  @Column({ type: 'boolean', default: true })
  private: boolean;

  /** The storage folder at its path, which storage refuses writes inside. Null for mounts from before storage knew. */
  @Column({ type: 'uuid', nullable: true })
  nodeId: string | null;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
