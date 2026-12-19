import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Discover's Connected tab (contracts/lookups.md, "The Connected tab"): Remind nudges each member
 * whose own account of a provider needs signing in again, once a day at most per provider. Also
 * the feedback kind `app_request`, Discover's Request an app.
 */
export class PluginReminders1797640000200 implements MigrationInterface {
    name = 'PluginReminders1797640000200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "plugin_reminders" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "provider" text NOT NULL, "user_id" uuid NOT NULL, "reminded_by" uuid, "reminded_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_plugin_reminders_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_reminders_provider_reminded_at_workspace_id" ON "plugin_reminders" ("workspace_id", "provider", "reminded_at") `);
        await queryRunner.query(`CREATE INDEX "idx_plugin_reminders_reminded_at_user_id_workspace_id" ON "plugin_reminders" ("workspace_id", "user_id", "reminded_at") `);
        await queryRunner.query(`ALTER TABLE "plugin_reminders" ADD CONSTRAINT "fk_plugin_reminders_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_reminders" ADD CONSTRAINT "fk_plugin_reminders_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_reminders" ADD CONSTRAINT "fk_plugin_reminders_reminded_by" FOREIGN KEY ("reminded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "feedback" DROP CONSTRAINT "chk_feedback_kind_in_feedback_bug_support"`);
        await queryRunner.query(`ALTER TABLE "feedback" ADD CONSTRAINT "chk_feedback_kind_in_feedback_bug_support_app_request" CHECK ("kind" IN ('feedback', 'bug', 'support', 'app_request'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // App requests have no kind before this migration: they go.
        await queryRunner.query(`DELETE FROM "feedback" WHERE "kind" = 'app_request'`);
        await queryRunner.query(`ALTER TABLE "feedback" DROP CONSTRAINT "chk_feedback_kind_in_feedback_bug_support_app_request"`);
        await queryRunner.query(`ALTER TABLE "feedback" ADD CONSTRAINT "chk_feedback_kind_in_feedback_bug_support" CHECK ("kind" IN ('feedback', 'bug', 'support'))`);

        await queryRunner.query(`ALTER TABLE "plugin_reminders" DROP CONSTRAINT "fk_plugin_reminders_reminded_by"`);
        await queryRunner.query(`ALTER TABLE "plugin_reminders" DROP CONSTRAINT "fk_plugin_reminders_user_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_reminders" DROP CONSTRAINT "fk_plugin_reminders_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_plugin_reminders_reminded_at_user_id_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_plugin_reminders_provider_reminded_at_workspace_id"`);
        await queryRunner.query(`DROP TABLE "plugin_reminders"`);
    }

}
