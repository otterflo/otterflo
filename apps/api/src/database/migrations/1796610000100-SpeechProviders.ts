import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Speech providers (contracts/product-api.md, "Dictation"): a workspace adds an ElevenLabs,
 * AssemblyAI or Deepgram key as it adds a model provider's, in `model_providers`; and picks the
 * engine that transcribes dictation first (`agent_settings.dictation_provider_id`, cleared when the
 * provider goes).
 */
export class SpeechProviders1796610000100 implements MigrationInterface {
    name = 'SpeechProviders1796610000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "model_providers" DROP CONSTRAINT "chk_m_p_provid_in_anthro_openai_google_mistra_openai_compat"`);
        await queryRunner.query(`ALTER TABLE "model_providers" ADD CONSTRAINT "chk_model_providers_provider" CHECK ("provider" IN ('anthropic', 'openai', 'google', 'mistral', 'openai-compatible', 'elevenlabs', 'assemblyai', 'deepgram'))`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "dictation_provider_id" uuid`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD CONSTRAINT "fk_agent_settings_dictation_provider_id" FOREIGN KEY ("dictation_provider_id") REFERENCES "model_providers"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT "fk_agent_settings_dictation_provider_id"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "dictation_provider_id"`);
        await queryRunner.query(`DELETE FROM "model_providers" WHERE "provider" IN ('elevenlabs', 'assemblyai', 'deepgram')`);
        await queryRunner.query(`ALTER TABLE "model_providers" DROP CONSTRAINT "chk_model_providers_provider"`);
        await queryRunner.query(`ALTER TABLE "model_providers" ADD CONSTRAINT "chk_m_p_provid_in_anthro_openai_google_mistra_openai_compat" CHECK ("provider" IN ('anthropic', 'openai', 'google', 'mistral', 'openai-compatible'))`);
    }
}
