import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { SECRETS_ON_SERVERS, type SecretsOnServers } from '../lib/server-secrets.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * Where a workspace's secrets may go beyond Otterflo's own sandboxes (contracts/run-locations.md,
 * "Secrets on a server"): `team` servers (the default), `all` servers, or `none`. Owners only. A
 * workspace without a row has the default.
 */
@Entity({ name: 'workspace_secret_settings' })
@Check(`"secrets_on_servers" IN (${list(SECRETS_ON_SERVERS)})`)
export class WorkspaceSecretSettings {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text', default: 'team' })
  secretsOnServers: SecretsOnServers;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;
}
