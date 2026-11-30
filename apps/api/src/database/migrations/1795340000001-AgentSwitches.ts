import { MigrationInterface, QueryRunner } from "typeorm";

/** Agent settings gain the fast model and the agents a workspace turned off. */
export class AgentSwitches1795340000001 implements MigrationInterface {
    name = 'AgentSwitches1795340000001'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "fast_model" jsonb`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "disabled_agents" jsonb NOT NULL DEFAULT '[]'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "disabled_agents"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "fast_model"`);
    }

}
