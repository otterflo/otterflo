import { MigrationInterface, QueryRunner } from "typeorm";
import { deriveTeamKey, GENERAL_TEAM_KEY } from "../../teams/lib/team-key.js";

/**
 * Team keys (MKT in MKT-12) and the per-team task counter. Existing teams get keys derived
 * from their names, unique in each workspace. The column stays nullable until
 * TeamKeysRequired, so teams created by code that predates keys still work in between.
 */
export class TeamKeys1795325087442 implements MigrationInterface {
    name = 'TeamKeys1795325087442'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "teams" ADD "key" text`);
        await queryRunner.query(`ALTER TABLE "teams" ADD "task_counter" integer NOT NULL DEFAULT '0'`);

        const teams: Array<{ id: string; workspace_id: string; name: string; is_general: boolean }> = await queryRunner.query(
            `SELECT id, workspace_id, name, is_general FROM "teams" ORDER BY workspace_id, is_general DESC, created_at, id`,
        );
        const taken = new Map<string, Set<string>>();
        for (const team of teams) {
            const used = taken.get(team.workspace_id) ?? new Set<string>();
            taken.set(team.workspace_id, used);
            const key = team.is_general && !used.has(GENERAL_TEAM_KEY) ? GENERAL_TEAM_KEY : deriveTeamKey(team.name, used);
            used.add(key);
            await queryRunner.query(`UPDATE "teams" SET "key" = $1 WHERE id = $2`, [key, team.id]);
        }

        await queryRunner.query(`ALTER TABLE "teams" ADD CONSTRAINT "chk_teams_key_a_z_2_5" CHECK ("key" ~ '^[A-Z]{2,5}$')`);
        await queryRunner.query(`ALTER TABLE "teams" ADD CONSTRAINT "uq_teams_key_workspace_id" UNIQUE ("workspace_id", "key")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "teams" DROP CONSTRAINT "uq_teams_key_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "teams" DROP CONSTRAINT "chk_teams_key_a_z_2_5"`);
        await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "task_counter"`);
        await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "key"`);
    }

}
