import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The plan Otterflo Cloud said it is on, with each sandbox time limit it sends (`usage.limit`'s
 * `mode`; contracts/plans-and-billing.md, "The alpha's spend guard"): the door's refusal offers
 * credit or an upgrade only once billing is on. A person's own time is kept in the same table, its
 * scope `person:<userId>`, so it needs no column of its own.
 */
export class SandboxTimeModes1796512000000 implements MigrationInterface {
    name = 'SandboxTimeModes1796512000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "sandbox_time_limits" ADD "mode" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "sandbox_time_limits" DROP COLUMN "mode"`);
    }

}
