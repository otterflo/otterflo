import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The id a project had when its project.md went, so that it has the same one when someone brings
 * the file back (TaskIndexService.dropProjects and writeProject). Routines work in a project by its
 * id, and links and favorites name it. A row stays for as long as the workspace does.
 */
export class ProjectIds1797820000000 implements MigrationInterface {
    name = 'ProjectIds1797820000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "project_ids" ("file_node_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "project_id" uuid NOT NULL, CONSTRAINT "pk_project_ids_file_node_id" PRIMARY KEY ("file_node_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_project_ids_workspace_id" ON "project_ids" ("workspace_id")`);
        await queryRunner.query(`ALTER TABLE "project_ids" ADD CONSTRAINT "fk_project_ids_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "project_ids" DROP CONSTRAINT "fk_project_ids_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_project_ids_workspace_id"`);
        await queryRunner.query(`DROP TABLE "project_ids"`);
    }
}
