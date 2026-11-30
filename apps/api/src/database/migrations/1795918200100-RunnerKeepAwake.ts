import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A Mac's "Keep this Mac awake for runs" (contracts/run-locations.md, "Keeping a Mac awake"):
 * `runners.keep_awake`, `running_on_power` (the default), `running`, `on_power` or `never`; null
 * for anything but a Mac. A Mac from before it reads as `running_on_power`.
 */
export class RunnerKeepAwake1795918200100 implements MigrationInterface {
    name = 'RunnerKeepAwake1795918200100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runners" ADD "keep_awake" text`);
        await queryRunner.query(`ALTER TABLE "runners" ADD CONSTRAINT "chk_runners_keep_awake" CHECK ("keep_awake" IS NULL OR "keep_awake" IN ('running_on_power', 'running', 'on_power', 'never'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runners" DROP CONSTRAINT "chk_runners_keep_awake"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP COLUMN "keep_awake"`);
    }

}
