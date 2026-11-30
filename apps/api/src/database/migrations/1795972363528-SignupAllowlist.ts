import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Who may sign up while SIGNUP_MODE is `invite` (contracts/product-api.md, "Sign-ups"): the list of
 * addresses and whole domains server admins keep, beside SIGNUP_ALLOWED_EMAILS and SIGNUP_ALLOWED_DOMAINS.
 */
export class SignupAllowlist1795972363528 implements MigrationInterface {
    name = 'SignupAllowlist1795972363528'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "signup_allowlist" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "kind" text NOT NULL, "value" text NOT NULL, "note" text, "added_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_signup_allowlist_value" UNIQUE ("value"), CONSTRAINT "chk_signup_allowlist_kind_in_email_domain" CHECK ("kind" IN ('email', 'domain')), CONSTRAINT "pk_signup_allowlist_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "signup_allowlist" ADD CONSTRAINT "fk_signup_allowlist_added_by" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "signup_allowlist" DROP CONSTRAINT "fk_signup_allowlist_added_by"`);
        await queryRunner.query(`DROP TABLE "signup_allowlist"`);
    }
}
