import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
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
@Check('chk_repo_mounts_summary_source', `"summary_source" IS NULL OR "summary_source" IN ('auto', 'manual')`)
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

  // --- what GitHub says about the repo (contracts/github.md, "Repo info") -------------------------

  /** One or two sentences about the repo, or null. */
  @Column({ type: 'text', nullable: true })
  summary: string | null;

  /** `auto` (filled from GitHub, again at each refresh) or `manual` (set by someone; refreshes leave it). */
  @Column({ type: 'text', nullable: true })
  summarySource: 'auto' | 'manual' | null;

  /** The repo's description on GitHub. */
  @Column({ type: 'text', nullable: true })
  description: string | null;

  /** Its main languages, by size, at most 5. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  languages: string[];

  /** The first lines of its README on the default branch: `{ file, lines }`. */
  @Column({ type: 'jsonb', nullable: true })
  readme: { file: string; lines: string[] } | null;

  /** When the above was last read from GitHub. */
  @Column({ type: 'timestamptz', nullable: true })
  infoAt: Date | null;

  /**
   * When the repo was removed from the App's repositories on GitHub, or null (contracts/github.md,
   * "Repos removed from the App"): until it is shared again the mount is disconnected.
   */
  @Column({ type: 'timestamptz', nullable: true })
  removedFromAppAt: Date | null;
}
