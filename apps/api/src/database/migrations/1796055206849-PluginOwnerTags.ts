import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Owner tags kept in the database (plugins/entities/plugin-owner-tag.entity.ts): random ids instead
 * of an HMAC under a key derived from BETTER_AUTH_SECRET. The API stores the tags already in use when
 * it starts (plugins/services/owner-tags.service.ts), and `cli.js keys reseal` does too.
 */
export class PluginOwnerTags1796055206849 implements MigrationInterface {
    name = 'PluginOwnerTags1796055206849'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "plugin_owner_tags" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "tag" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_plugin_owner_tags_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_owner_tags_tag" ON "plugin_owner_tags"  ("tag") `);
        await queryRunner.query(`ALTER TABLE "plugin_owner_tags" ADD CONSTRAINT "fk_plugin_owner_tags_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_owner_tags" ADD CONSTRAINT "fk_plugin_owner_tags_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_owner_tags" DROP CONSTRAINT "fk_plugin_owner_tags_user_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_owner_tags" DROP CONSTRAINT "fk_plugin_owner_tags_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_plugin_owner_tags_tag"`);
        await queryRunner.query(`DROP TABLE "plugin_owner_tags"`);
    }

}
