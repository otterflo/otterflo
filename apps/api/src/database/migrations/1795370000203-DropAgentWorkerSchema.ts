import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The TypeScript agent worker is gone: the runner (apps/runner) runs every run and
 * keeps its records in Redis. The worker kept its own tables in the `agents` schema of this
 * database (AGENTS_DB_SCHEMA, `agents` by default): Mastra's durable workflow snapshots, threads
 * and traces, and `otterflo_run_state`. Nothing reads them any more.
 */
export class DropAgentWorkerSchema1795370000203 implements MigrationInterface {
    name = 'DropAgentWorkerSchema1795370000203'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP SCHEMA IF EXISTS "agents" CASCADE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // The worker made its tables itself when it started; an empty schema is all there was to own.
        await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS "agents"`);
    }

}
