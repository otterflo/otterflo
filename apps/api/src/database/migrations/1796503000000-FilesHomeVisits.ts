import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Files Home's visits (contracts/product-api.md, "Files Home", "Visits"): per person and workspace,
 * when they last saw Home and when their visit before ended, each with the activity log's newest
 * `seq` then. Each row hangs on the person's membership, as `chat_marks` does, so it goes when
 * they leave.
 */
export class FilesHomeVisits1796503000000 implements MigrationInterface {
    name = 'FilesHomeVisits1796503000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "files_home_visits" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "last_seen_at" TIMESTAMP WITH TIME ZONE NOT NULL, "last_seen_seq" bigint NOT NULL DEFAULT '0', "previous_seen_at" TIMESTAMP WITH TIME ZONE, "previous_seen_seq" bigint, CONSTRAINT "pk_files_home_visits_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "files_home_visits" ADD CONSTRAINT "fk_files_home_visits_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "files_home_visits" DROP CONSTRAINT "fk_files_home_visits_user_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "files_home_visits"`);
    }

}
