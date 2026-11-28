import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace's link to GitHub (contracts/github.md, "Install"): the GitHub App's
 * installation, through the provider that made it. One per workspace, and an installation belongs
 * to one workspace.
 */
@Entity({ name: 'github_installations' })
export class GithubInstallation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', unique: true })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The provider that linked it (`direct`, `fake`, later `primaryapi`). */
  @Column({ type: 'text', default: 'direct' })
  provider: string;

  /** The provider's id for the link: GitHub's installation id for `direct` (text, so it never loses digits). */
  @Column({ type: 'text', unique: true })
  installationId: string;

  /** The account it is installed on: `{ login, type }` (`User` or `Organization`). */
  @Column({ type: 'text' })
  accountLogin: string;

  @Column({ type: 'text' })
  accountType: string;

  /** `all` or `selected`. */
  @Column({ type: 'text' })
  repositorySelection: string;

  @Column({ type: 'timestamptz', nullable: true })
  suspendedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  installedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'installed_by' })
  installer?: Relation<User> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
