import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Every slug a workspace has had, its current one included (contracts/product-api.md, "Workspace
 * addresses"). A slug is never freed: no other workspace can take it, so an old link keeps
 * opening the workspace it meant. Written by the `workspaces_slug_history` trigger (migration
 * 1795390000100) whenever a workspace gets a slug, by any path; there is deliberately no foreign
 * key, so not even a deleted workspace frees its slugs.
 */
@Entity({ name: 'workspace_slugs' })
@Index(['workspaceId'])
export class WorkspaceSlug {
  @PrimaryColumn({ type: 'text' })
  slug: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
