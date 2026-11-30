import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Task files that don't read cleanly (contracts/tasks-api.md, "Files that don't read cleanly"):
 * - `task_index.recovered`: the file read only by recovering a slip;
 * - `task_index.last_good` and `last_good_version`: the fields of the file's last version that
 *   read cleanly, and that version, so a field that can't be read is shown from it;
 * - `task_index.unread_fields`: the fields the row shows from that version.
 * Rows that read cleanly now are their own last good read.
 */
export class TaskLastGoodRead1795380001600 implements MigrationInterface {
    name = 'TaskLastGoodRead1795380001600'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_index" ADD "recovered" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "task_index" ADD "last_good" jsonb`);
        await queryRunner.query(`ALTER TABLE "task_index" ADD "last_good_version" integer`);
        await queryRunner.query(`ALTER TABLE "task_index" ADD "unread_fields" text array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(
            `UPDATE "task_index" SET "last_good_version" = "version", "last_good" = jsonb_build_object(
               'id', "task_id", 'title', "title", 'status', "status", 'priority', "priority", 'assignee', "assignee",
               'startedBy', "started_by", 'labels', to_jsonb("labels"), 'due', "due", 'rank', "rank")
             WHERE "error" IS NULL`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "unread_fields"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "last_good_version"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "last_good"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "recovered"`);
    }

}
