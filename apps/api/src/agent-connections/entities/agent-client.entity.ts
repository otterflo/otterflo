import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { OAuthClient } from './oauth-client.entity.js';

/**
 * A client the Otterflo app made for one person, workspace, agent and device
 * (contracts/agents-anywhere.md, "Registering a client", `POST /v1/workspaces/:id/agent-clients`).
 * Deleting it, or its OAuth client, ends its connections; it goes with the person's membership.
 */
@Entity({ name: 'agent_clients' })
@Unique(['userId', 'workspaceId', 'agent', 'device'])
export class AgentClient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  member?: Relation<Member>;

  @Column({ type: 'text', unique: true })
  clientId: string;
  @ManyToOne(() => OAuthClient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id', referencedColumnName: 'clientId' })
  client?: Relation<OAuthClient>;

  /** The agent registry's id: `claude-code`. */
  @Column({ type: 'text' })
  agent: string;

  /** The desktop session's device: "Alex's Mac". */
  @Column({ type: 'text' })
  device: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
