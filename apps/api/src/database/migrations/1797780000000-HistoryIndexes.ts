import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What a workspace's history is read by (contracts/product-api.md, "History"): the activity log's
 * lines about one thing (what its name was before, whether it was deleted since) and in one folder,
 * and the turns that worked in a repo, by when they ended and by when their work reached GitHub.
 * Without these each question reads the workspace's whole log.
 */
export class HistoryIndexes1797780000000 implements MigrationInterface {
    name = 'HistoryIndexes1797780000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE INDEX "idx_activity_workspace_id_node" ON "activity" ("workspace_id", ("event" ->> 'nodeId'), "seq")`);
        await queryRunner.query(`CREATE INDEX "idx_activity_workspace_id_parent" ON "activity" ("workspace_id", ("event" ->> 'parentId'), "seq")`);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_changes_workspace_id_created_at" ON "git_turn_changes" ("workspace_id", "created_at")`);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_changes_workspace_id_pushed_at" ON "git_turn_changes" ("workspace_id", "pushed_at")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_git_turn_changes_workspace_id_pushed_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_git_turn_changes_workspace_id_created_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_activity_workspace_id_parent"`);
        await queryRunner.query(`DROP INDEX "public"."idx_activity_workspace_id_node"`);
    }
}
