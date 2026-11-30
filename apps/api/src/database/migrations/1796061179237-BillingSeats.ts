import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Billing stream B2 (contracts/plans-and-billing.md): a hosted workspace's plan and features as
 * Otterflo Cloud says (`workspace_plans`), the account's plan id and features beside its name on the
 * link (`cloud_links`), and the editors each workspace saw each UTC day (`editor_days`), sent as seat
 * records, with self-hosted servers' editor tags (`seat_tags`).
 */
export class BillingSeats1796061179237 implements MigrationInterface {
    name = 'BillingSeats1796061179237'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "workspace_plans" ("workspace_id" uuid NOT NULL, "plan_id" text NOT NULL, "plan_name" text NOT NULL, "features" jsonb NOT NULL DEFAULT '[]', "status" text, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_workspace_plans_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE TABLE "editor_days" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "day" date NOT NULL, "sent_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_editor_days_day_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id", "day"))`);
        await queryRunner.query(`CREATE INDEX "ix_editor_days_unsent" ON "editor_days"  ("day") WHERE "sent_at" IS NULL`);
        await queryRunner.query(`CREATE TABLE "seat_tags" ("user_id" uuid NOT NULL, "tag" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_seat_tags_user_id" PRIMARY KEY ("user_id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_seat_tags_tag" ON "seat_tags"  ("tag") `);
        await queryRunner.query(`ALTER TABLE "cloud_links" ADD "plan_id" text`);
        await queryRunner.query(`ALTER TABLE "cloud_links" ADD "plan_features" jsonb NOT NULL DEFAULT '[]'`);
        await queryRunner.query(`ALTER TABLE "workspace_plans" ADD CONSTRAINT "fk_workspace_plans_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "editor_days" ADD CONSTRAINT "fk_editor_days_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "editor_days" ADD CONSTRAINT "fk_editor_days_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "seat_tags" ADD CONSTRAINT "fk_seat_tags_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "seat_tags" DROP CONSTRAINT "fk_seat_tags_user_id"`);
        await queryRunner.query(`ALTER TABLE "editor_days" DROP CONSTRAINT "fk_editor_days_user_id"`);
        await queryRunner.query(`ALTER TABLE "editor_days" DROP CONSTRAINT "fk_editor_days_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_plans" DROP CONSTRAINT "fk_workspace_plans_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "cloud_links" DROP COLUMN "plan_features"`);
        await queryRunner.query(`ALTER TABLE "cloud_links" DROP COLUMN "plan_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_seat_tags_tag"`);
        await queryRunner.query(`DROP TABLE "seat_tags"`);
        await queryRunner.query(`DROP INDEX "public"."ix_editor_days_unsent"`);
        await queryRunner.query(`DROP TABLE "editor_days"`);
        await queryRunner.query(`DROP TABLE "workspace_plans"`);
    }

}
