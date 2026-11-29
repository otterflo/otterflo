import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The Inbox at an Otterflo Cloud plan limit (contracts/cloud-services.md, "The Inbox at a plan
 * limit"): `cloud_limit_notices`, one per limit the cloud said this server reached (service, meter
 * and the period's end), and `cloud_limit_notice_done`, who marked one done.
 */
export class CloudLimitNotices1795414900200 implements MigrationInterface {
    name = 'CloudLimitNotices1795414900200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "cloud_limit_notices" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "service" text NOT NULL, "meter" text NOT NULL, "resets_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_cloud_limit_notices_service_meter_resets_at" UNIQUE ("service", "meter", "resets_at"), CONSTRAINT "pk_cloud_limit_notices_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_cloud_limit_notices_created_at" ON "cloud_limit_notices" ("created_at") `);
        await queryRunner.query(`CREATE TABLE "cloud_limit_notice_done" ("notice_id" uuid NOT NULL, "user_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_cloud_limit_notice_done_notice_id_user_id" PRIMARY KEY ("notice_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "cloud_limit_notice_done" ADD CONSTRAINT "fk_cloud_limit_notice_done_notice_id" FOREIGN KEY ("notice_id") REFERENCES "cloud_limit_notices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "cloud_limit_notice_done" ADD CONSTRAINT "fk_cloud_limit_notice_done_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "cloud_limit_notice_done" DROP CONSTRAINT "fk_cloud_limit_notice_done_user_id"`);
        await queryRunner.query(`ALTER TABLE "cloud_limit_notice_done" DROP CONSTRAINT "fk_cloud_limit_notice_done_notice_id"`);
        await queryRunner.query(`DROP TABLE "cloud_limit_notice_done"`);
        await queryRunner.query(`DROP INDEX "public"."idx_cloud_limit_notices_created_at"`);
        await queryRunner.query(`DROP TABLE "cloud_limit_notices"`);
    }

}
