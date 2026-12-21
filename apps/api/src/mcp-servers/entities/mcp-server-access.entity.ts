import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { McpServer } from './mcp-server.entity.js';

/** Who uses a shared or each-person custom plugin: a team folder whole (`subpath` null) or one folder in it. */
@Entity({ name: 'mcp_server_access' })
@Index('uq_mcp_server_access_entry', { synchronize: false })
export class McpServerAccess {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  serverId: string;
  @ManyToOne(() => McpServer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'server_id' })
  server?: Relation<McpServer>;

  @Index()
  @Column({ type: 'uuid' })
  teamId: string;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  @Column({ type: 'text', nullable: true })
  subpath: string | null;
}
