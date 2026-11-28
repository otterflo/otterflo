import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A repo mount remembers its storage folder (`repo_mounts.node_id`), which storage refuses writes
 * inside from every client (contracts/github.md, "Repo mounts"), so unmounting can let writes in
 * again. Null for mounts from before storage knew of repo folders.
 */
export class RepoMountFolders1795413437200 implements MigrationInterface {
    name = 'RepoMountFolders1795413437200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "node_id" uuid`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "node_id"`);
    }

}
