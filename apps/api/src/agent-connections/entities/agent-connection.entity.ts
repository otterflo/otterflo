import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { RUN_MODES, type RunMode } from '../../runs/lib/run-types.js';
import { CLIENT_KINDS, type ClientKind } from '../lib/connection-types.js';
import { OAuthClient } from './oauth-client.entity.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * A connection (contracts/agents-anywhere.md, "Connected agents"): one sign-in of one agent for
 * one person in one workspace. Better Auth keeps the grant's consent and tokens under its id
 * (their `reference_id`), so deleting it ends them; it goes with the person's membership and
 * with its client.
 */
@Entity({ name: 'agent_connections' })
@Unique(['userId', 'workspaceId', 'clientId'])
@Check(`"mode" IN (${list(RUN_MODES)})`)
@Check(`"client_kind" IN (${list(CLIENT_KINDS)})`)
export class AgentConnection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  /** Its membership: leaving or being removed from the workspace deletes the connection. */
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  member?: Relation<Member>;

  @Index()
  @Column({ type: 'text' })
  clientId: string;
  @ManyToOne(() => OAuthClient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'client_id', referencedColumnName: 'clientId' })
  client?: Relation<OAuthClient>;

  /** The agent registry's id (`claude-code`), or null for an agent the registry doesn't know. */
  @Column({ type: 'text', nullable: true })
  agent: string | null;

  /** What the connection is called before the device: the registry's name, else the client's own. */
  @Column({ type: 'text' })
  agentName: string;

  /** "Alex's Mac": the app's client's device, or what the person typed on the consent page. */
  @Column({ type: 'text', nullable: true })
  device: string | null;

  @Column({ type: 'text' })
  clientKind: ClientKind;

  /** Where a client the app didn't make comes from: its metadata document's host, or its redirect's. */
  @Column({ type: 'text', nullable: true })
  clientHost: string | null;

  @Column({ type: 'text', default: 'ask_before_changes' })
  mode: RunMode;

  /**
   * The Better Auth session whose consent this connection is waiting for, until `pendingUntil`:
   * the consent page sets it, and `postLogin.consentReferenceId` reads it.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  pendingSessionId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  pendingUntil: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** Its last MCP request (the MCP server writes it, at most once a minute). */
  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;
}
