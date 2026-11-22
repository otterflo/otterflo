import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Teams gain an icon. Existing teams get the one their name suggests, as the web app drew them
 * until now (src/teams/team-icons.ts): General the house, Marketing the megaphone, and so on.
 */
export class TeamIcons1795340000002 implements MigrationInterface {
    name = 'TeamIcons1795340000002'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "teams" ADD "icon" text NOT NULL DEFAULT 'people'`);
        await queryRunner.query(`UPDATE "teams" SET "icon" = CASE
            WHEN "is_general" THEN 'home'
            WHEN lower("name") ~ '(success|support|service|help)' THEN 'support'
            WHEN lower("name") ~ '(market|brand|growth|content|social)' THEN 'megaphone'
            WHEN lower("name") ~ '(sales|revenue|deal|partner)' THEN 'chart'
            WHEN lower("name") ~ '(dev|eng|code|platform|infra|product)' THEN 'code'
            WHEN lower("name") ~ '(data|analytic|insight|research)' THEN 'data'
            WHEN lower("name") ~ '(design|creative|ux|ui\\M)' THEN 'design'
            WHEN lower("name") ~ '(financ|account|billing|money)' THEN 'money'
            WHEN lower("name") ~ '(legal|compliance|contract)' THEN 'legal'
            WHEN lower("name") ~ '(ops|operation|business)' THEN 'briefcase'
            ELSE 'people' END`);
        await queryRunner.query(`ALTER TABLE "teams" ADD CONSTRAINT "chk_teams_icon_a_z_a_z0_9" CHECK ("icon" ~ '^[a-z][a-z0-9-]*$')`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "teams" DROP CONSTRAINT "chk_teams_icon_a_z_a_z0_9"`);
        await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN "icon"`);
    }

}
