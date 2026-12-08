import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Sharing a private item with people (contracts/person-shares.md): `person_shares`, one item of an
 * owner's My files and one member, hung on both memberships so a share goes when either person
 * leaves. Teamspace plugins (contracts/plugins.md, "Teamspace plugins"): `team_plugins`, how a team
 * uses each provider, `shared` or `each_person`, deleted with the team.
 */
export class PersonSharesTeamPlugins1796603000000 implements MigrationInterface {
    name = 'PersonSharesTeamPlugins1796603000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "person_shares" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "node_id" uuid NOT NULL, "root_id" uuid NOT NULL, "owner_user_id" uuid NOT NULL, "user_id" uuid NOT NULL, "level" text NOT NULL, "name" text NOT NULL, "kind" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_person_shares_node_id_user_id" UNIQUE ("node_id", "user_id"), CONSTRAINT "chk_person_shares_owner_user_id_user_id" CHECK ("owner_user_id" <> "user_id"), CONSTRAINT "chk_person_shares_kind_in_file_folder" CHECK ("kind" IN ('file', 'folder')), CONSTRAINT "chk_person_shares_level_in_view_edit" CHECK ("level" IN ('view', 'edit')), CONSTRAINT "pk_person_shares_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_person_shares_node_id" ON "person_shares"  ("node_id") `);
        await queryRunner.query(`CREATE INDEX "idx_person_shares_owner_user_id" ON "person_shares"  ("owner_user_id") `);
        await queryRunner.query(`CREATE INDEX "idx_person_shares_user_id" ON "person_shares"  ("user_id") `);
        await queryRunner.query(`CREATE TABLE "team_plugins" ("team_id" uuid NOT NULL, "provider" text NOT NULL, "workspace_id" uuid NOT NULL, "mode" text NOT NULL, "set_by" uuid, "set_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_team_plugins_mode_in_shared_each_person" CHECK ("mode" IN ('shared', 'each_person')), CONSTRAINT "pk_team_plugins_provider_team_id" PRIMARY KEY ("team_id", "provider"))`);
        await queryRunner.query(`CREATE INDEX "idx_team_plugins_workspace_id" ON "team_plugins"  ("workspace_id") `);
        await queryRunner.query(`ALTER TABLE "person_shares" ADD CONSTRAINT "fk_person_shares_owner_user_id_workspace_id" FOREIGN KEY ("workspace_id", "owner_user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "person_shares" ADD CONSTRAINT "fk_person_shares_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_plugins" ADD CONSTRAINT "fk_team_plugins_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_plugins" ADD CONSTRAINT "fk_team_plugins_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_plugins" ADD CONSTRAINT "fk_team_plugins_set_by" FOREIGN KEY ("set_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "team_plugins" DROP CONSTRAINT "fk_team_plugins_set_by"`);
        await queryRunner.query(`ALTER TABLE "team_plugins" DROP CONSTRAINT "fk_team_plugins_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "team_plugins" DROP CONSTRAINT "fk_team_plugins_team_id"`);
        await queryRunner.query(`ALTER TABLE "person_shares" DROP CONSTRAINT "fk_person_shares_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "person_shares" DROP CONSTRAINT "fk_person_shares_owner_user_id_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_team_plugins_workspace_id"`);
        await queryRunner.query(`DROP TABLE "team_plugins"`);
        await queryRunner.query(`DROP INDEX "public"."idx_person_shares_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_person_shares_owner_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_person_shares_node_id"`);
        await queryRunner.query(`DROP TABLE "person_shares"`);
    }

}
