import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The projects folder (contracts/tasks-api.md, "The projects folder"): projects made before it
 * (`/<Team>/<Project>/project.md`) move into their team's `projects/` folder once, per workspace,
 * when the API starts. `project_folder_moves` holds one row per workspace that waits for that move
 * (every workspace there is now: one made later has none to move), and records when it ran. The
 * lease keeps two API instances from moving one workspace at once. `following` holds the moves
 * whose path references (secrets, plugin accounts, routines, task files' designs) aren't
 * rewritten yet, so a move cut short by a restart still has them follow on the next pass.
 */
export class ProjectFolderMoves1796335679000 implements MigrationInterface {
    name = 'ProjectFolderMoves1796335679000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "project_folder_moves" ("workspace_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE, "lease_until" TIMESTAMP WITH TIME ZONE, "moved" integer NOT NULL DEFAULT 0, "kept" integer NOT NULL DEFAULT 0, "following" jsonb NOT NULL DEFAULT '[]', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_project_folder_moves_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "project_folder_moves" ADD CONSTRAINT "fk_project_folder_moves_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`INSERT INTO "project_folder_moves" ("workspace_id") SELECT "id" FROM "workspaces"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "project_folder_moves" DROP CONSTRAINT "fk_project_folder_moves_workspace_id"`);
        await queryRunner.query(`DROP TABLE "project_folder_moves"`);
    }

}
