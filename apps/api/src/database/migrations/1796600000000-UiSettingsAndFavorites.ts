import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Per-person UI settings and favorites in each workspace (contracts/side-panel.md): `ui_settings`
 * keeps the side panel's order and collapsed sections and the file + chat layout, only what differs
 * from the defaults; `favorites` the items a person starred, in their order (a fractional rank,
 * compared with COLLATE "C"), with what each looked like at its last good look. Both hang on the
 * person's membership, as `files_home_visits` does, so they go when the person leaves.
 */
export class UiSettingsAndFavorites1796600000000 implements MigrationInterface {
    name = 'UiSettingsAndFavorites1796600000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "ui_settings" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "settings" jsonb NOT NULL DEFAULT '{}', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_ui_settings_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "ui_settings" ADD CONSTRAINT "fk_ui_settings_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "favorites" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "kind" text NOT NULL, "item_id" uuid NOT NULL, "rank" text NOT NULL, "snapshot" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_favorites_kind" CHECK ("kind" IN ('node', 'chat', 'routine')), CONSTRAINT "pk_favorites_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_favorites_workspace_id_user_id_kind_item_id" ON "favorites" ("workspace_id", "user_id", "kind", "item_id")`);
        await queryRunner.query(`CREATE INDEX "ix_favorites_workspace_id_user_id_rank" ON "favorites" ("workspace_id", "user_id", "rank" COLLATE "C")`);
        await queryRunner.query(`ALTER TABLE "favorites" ADD CONSTRAINT "fk_favorites_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "favorites" DROP CONSTRAINT "fk_favorites_user_id_workspace_id"`);
        await queryRunner.query(`DROP INDEX "ix_favorites_workspace_id_user_id_rank"`);
        await queryRunner.query(`DROP INDEX "uq_favorites_workspace_id_user_id_kind_item_id"`);
        await queryRunner.query(`DROP TABLE "favorites"`);
        await queryRunner.query(`ALTER TABLE "ui_settings" DROP CONSTRAINT "fk_ui_settings_user_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "ui_settings"`);
    }

}
