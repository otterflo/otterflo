import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Feedback from the Help menu on hosted Otterflo (contracts/product-api.md, "Feedback (hosted)"): the kind, the
 * message, the person (deleting the account deletes it), the workspace (kept as null once it's deleted), the page, the
 * app version, an optional screenshot and console note, and when it was emailed. The per-person limit reads it by
 * person and time.
 */
export class Feedback1796513000000 implements MigrationInterface {
    name = 'Feedback1796513000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "feedback" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "kind" text NOT NULL, "user_id" uuid NOT NULL, "workspace_id" uuid, "message" text NOT NULL, "page" text, "app_version" text, "screenshot" bytea, "screenshot_type" text, "console_note" text, "emailed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_f_scr_typ_is_nul_or_scr_typ_in_ima_png_ima_jpe_ima_web" CHECK ("screenshot_type" IS NULL OR "screenshot_type" IN ('image/png', 'image/jpeg', 'image/webp')), CONSTRAINT "chk_feedback_kind_in_feedback_bug_support" CHECK ("kind" IN ('feedback', 'bug', 'support')), CONSTRAINT "pk_feedback_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_feedback_created_at_user_id" ON "feedback"  ("user_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "feedback" ADD CONSTRAINT "fk_feedback_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "feedback" ADD CONSTRAINT "fk_feedback_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "feedback" DROP CONSTRAINT "fk_feedback_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "feedback" DROP CONSTRAINT "fk_feedback_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_feedback_created_at_user_id"`);
        await queryRunner.query(`DROP TABLE "feedback"`);
    }

}
