import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import type { StoredUiSettings } from '../lib/ui-settings.js';

/**
 * A person's UI settings in a workspace (contracts/side-panel.md, "UI settings"): only what differs
 * from the defaults. No row means every default. The row hangs on their membership, so it goes when
 * they leave.
 */
@Entity({ name: 'ui_settings' })
export class UiSettingsRow {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  settings: StoredUiSettings;

  /**
   * The sections the person took out of their menu; null: all of them show. Beside `settings`, not in
   * it: a version that doesn't know it makes that document anew on each save, and leaves this alone.
   */
  @Column({ type: 'text', array: true, nullable: true })
  hiddenApps: string[] | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
