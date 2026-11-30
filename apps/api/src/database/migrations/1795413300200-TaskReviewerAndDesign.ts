import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Two task keys for design requests (contracts/tasks-api.md; contracts/design.md, "Design
 * requests"): `task_index.reviewer` (`user:<id>`, who approves) and `task_index.design` (the
 * workspace path of a `.design` folder). Rows fill them in as their files are next indexed; no
 * task file had either key before.
 */
export class TaskReviewerAndDesign1795413300200 implements MigrationInterface {
    name = 'TaskReviewerAndDesign1795413300200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_index" ADD "reviewer" text`);
        await queryRunner.query(`ALTER TABLE "task_index" ADD "design" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "design"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "reviewer"`);
    }

}
