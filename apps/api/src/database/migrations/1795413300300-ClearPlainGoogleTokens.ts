import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Google sign-in's tokens are stored encrypted from now on (`account.encryptOAuthTokens`, and the
 * id token in src/auth/lib/oauth-tokens.ts). The ones stored before are plain text, and Otterflo
 * never uses them, so they are cleared rather than kept readable: the next Google sign-in stores
 * fresh, encrypted ones. Sign-in and account linking don't need them.
 *
 * A token that is already Better Auth's ciphertext (a `$ba$` envelope, or bare hex of even length,
 * as Better Auth tells them) is kept, so running this after the new code stored some changes
 * nothing for those. There is no way back: `down` does nothing.
 */
export class ClearPlainGoogleTokens1795413300300 implements MigrationInterface {
    name = 'ClearPlainGoogleTokens1795413300300'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const plain = (column: string) => `"${column}" IS NOT NULL AND NOT ("${column}" LIKE '$ba$%' OR ("${column}" ~ '^[0-9a-fA-F]+$' AND length("${column}") % 2 = 0))`;
        const cleared = (column: string) => `"${column}" = CASE WHEN ${plain(column)} THEN NULL ELSE "${column}" END`;
        await queryRunner.query(
            `UPDATE "accounts" SET ${cleared("access_token")}, ${cleared("refresh_token")}, ${cleared("id_token")}
             WHERE "provider_id" = 'google' AND ((${plain("access_token")}) OR (${plain("refresh_token")}) OR (${plain("id_token")}))`,
        );
    }

    public async down(): Promise<void> {
        // Cleared tokens can't come back.
    }

}
