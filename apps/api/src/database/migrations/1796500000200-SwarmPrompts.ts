import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The prompts the API gave a lead (contracts/agent-swarms.md, "Runner protocol"): its wakes, and the
 * news it got at the end of a turn, so a woken lead's `history` has its earlier turns. The last 20.
 */
export class SwarmPrompts1796500000200 implements MigrationInterface {
    name = 'SwarmPrompts1796500000200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "swarms" ADD "prompts" jsonb NOT NULL DEFAULT '[]'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "swarms" DROP COLUMN "prompts"`);
    }

}
