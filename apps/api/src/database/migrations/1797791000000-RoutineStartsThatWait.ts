import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A start that waits for its routine's chat (contracts/routines.md, "A start that waits for its chat"):
 * `routine_firings.retry_until` is until when a skipped one is tried again. Null for every other
 * firing, those from before it included. The index holds only the ones that wait, for the scheduler.
 */
export class RoutineStartsThatWait1797791000000 implements MigrationInterface {
    name = 'RoutineStartsThatWait1797791000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD "retry_until" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`CREATE INDEX "idx_routine_firings_waiting" ON "routine_firings" ("routine_id", "created_at") WHERE "retry_until" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_routine_firings_waiting"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP COLUMN "retry_until"`);
    }

}
