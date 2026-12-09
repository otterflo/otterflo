import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Folder names decided 2026-12-08 (contracts/tasks-api.md, "The projects folder";
 * contracts/product-api.md, "Private"):
 *
 * - `folder_case_renames`: one row per workspace there is now, whose `tasks` and `projects` folders
 *   (a team's, and a project's `tasks`) become `Tasks` and `Projects` once, when the API starts,
 *   after the workspace's projects move (`project_folder_moves`). One made later creates them
 *   capitalized and has no row. The lease keeps two API instances from renaming one workspace at
 *   once.
 * - `person_roots.named_private_at`: when the person's own root was named "Private". Roots made
 *   before were "My files", and are renamed the next time their person's session gets a storage
 *   token (null until then).
 */
export class PrivateAndCapitalFolders1796600500000 implements MigrationInterface {
    name = 'PrivateAndCapitalFolders1796600500000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "folder_case_renames" ("workspace_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE, "lease_until" TIMESTAMP WITH TIME ZONE, "renamed" integer NOT NULL DEFAULT 0, "kept" integer NOT NULL DEFAULT 0, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_folder_case_renames_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "folder_case_renames" ADD CONSTRAINT "fk_folder_case_renames_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`INSERT INTO "folder_case_renames" ("workspace_id") SELECT "id" FROM "workspaces"`);
        await queryRunner.query(`ALTER TABLE "person_roots" ADD "named_private_at" TIMESTAMP WITH TIME ZONE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "person_roots" DROP COLUMN "named_private_at"`);
        await queryRunner.query(`ALTER TABLE "folder_case_renames" DROP CONSTRAINT "fk_folder_case_renames_workspace_id"`);
        await queryRunner.query(`DROP TABLE "folder_case_renames"`);
    }

}
