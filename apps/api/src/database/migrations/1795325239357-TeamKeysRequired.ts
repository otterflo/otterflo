import { MigrationInterface, QueryRunner } from "typeorm";
import { deriveTeamKey, GENERAL_TEAM_KEY } from "../../teams/lib/team-key.js";

/** Every team has a key from now on: fills in any team created without one, then requires it. */
export class TeamKeysRequired1795325239357 implements MigrationInterface {
    name = 'TeamKeysRequired1795325239357'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const missing: Array<{ id: string; workspace_id: string; name: string; is_general: boolean }> = await queryRunner.query(
            `SELECT id, workspace_id, name, is_general FROM "teams" WHERE "key" IS NULL ORDER BY workspace_id, is_general DESC, created_at, id`,
        );
        for (const team of missing) {
            const rows: Array<{ key: string }> = await queryRunner.query(
                `SELECT "key" FROM "teams" WHERE workspace_id = $1 AND "key" IS NOT NULL`,
                [team.workspace_id],
            );
            const used = new Set(rows.map((row) => row.key));
            const key = team.is_general && !used.has(GENERAL_TEAM_KEY) ? GENERAL_TEAM_KEY : deriveTeamKey(team.name, used);
            await queryRunner.query(`UPDATE "teams" SET "key" = $1 WHERE id = $2`, [key, team.id]);
        }
        await queryRunner.query(`ALTER TABLE "teams" ALTER COLUMN "key" SET NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "teams" ALTER COLUMN "key" DROP NOT NULL`);
    }

}
