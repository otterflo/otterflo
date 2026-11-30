import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * General teams made before General started saffron still have the old default colour, indigo:
 * they become saffron, as new workspaces' General is. A General someone set to another colour
 * keeps it.
 */
export class GeneralTeamsSaffron1795370000200 implements MigrationInterface {
    name = 'GeneralTeamsSaffron1795370000200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE "teams" SET "color" = 'saffron', "updated_at" = now() WHERE "is_general" AND "color" = 'indigo'`);
    }

    public async down(): Promise<void> {
        // Nothing to undo: which General teams were indigo before isn't kept, and saffron is valid.
    }

}
