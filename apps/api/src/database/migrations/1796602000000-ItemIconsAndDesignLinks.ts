import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Icons for anything and task design links (contracts/icons-and-design-links.md):
 * - `item_icons`: an icon by node id, for items without a file of their own to hold it, and a copy
 *   of each design's (from its design.json);
 * - `item_icon_uploads`: uploaded icon images, kept here and never as files;
 * - `task_design_links`: a task (by readable ID) linked to a design (by its folder's node id);
 * - `task_index.icon`, `project_index.icon`: the front matter's `icon`;
 * - `teams.custom_icon`: a teamspace's own icon.
 */
export class ItemIconsAndDesignLinks1796602000000 implements MigrationInterface {
    name = 'ItemIconsAndDesignLinks1796602000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "item_icons" ("workspace_id" uuid NOT NULL, "node_id" uuid NOT NULL, "root_id" uuid NOT NULL, "path" text NOT NULL, "icon" text NOT NULL, "source" text NOT NULL DEFAULT 'table', "updated_by" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_item_icons_source" CHECK ("source" IN ('table', 'design')), CONSTRAINT "PK_item_icons" PRIMARY KEY ("workspace_id", "node_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_item_icons_workspace_root" ON "item_icons" ("workspace_id", "root_id") `);
        await queryRunner.query(`ALTER TABLE "item_icons" ADD CONSTRAINT "FK_item_icons_workspace" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "item_icon_uploads" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "media_type" text NOT NULL, "bytes" bytea NOT NULL, "size" integer NOT NULL, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_item_icon_uploads_type" CHECK ("media_type" IN ('image/png', 'image/jpeg', 'image/gif')), CONSTRAINT "PK_item_icon_uploads" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_item_icon_uploads_workspace_created" ON "item_icon_uploads" ("workspace_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "item_icon_uploads" ADD CONSTRAINT "FK_item_icon_uploads_workspace" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "task_design_links" ("workspace_id" uuid NOT NULL, "task_id" text NOT NULL, "design_node_id" uuid NOT NULL, "design_root_id" uuid NOT NULL, "design_path" text NOT NULL, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_task_design_links" PRIMARY KEY ("workspace_id", "task_id", "design_node_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_task_design_links_design" ON "task_design_links" ("workspace_id", "design_node_id") `);
        await queryRunner.query(`ALTER TABLE "task_design_links" ADD CONSTRAINT "FK_task_design_links_workspace" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "task_index" ADD "icon" text`);
        await queryRunner.query(`ALTER TABLE "project_index" ADD "icon" text`);
        await queryRunner.query(`ALTER TABLE "teams" ADD "custom_icon" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "custom_icon"`);
        await queryRunner.query(`ALTER TABLE "project_index" DROP COLUMN "icon"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "icon"`);
        await queryRunner.query(`DROP TABLE "task_design_links"`);
        await queryRunner.query(`DROP TABLE "item_icon_uploads"`);
        await queryRunner.query(`DROP TABLE "item_icons"`);
    }
}
