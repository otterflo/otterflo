import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { AppError, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { supportInbox } from '../../mail/lib/addresses.js';
import { MailService } from '../../mail/services/mail.service.js';
import type { FeedbackSentDto, SendFeedbackDto } from '../dto/feedback.dto.js';
import { type FeedbackEmailInput, feedbackEmail } from '../lib/feedback-email.js';
import { cleanMessage, cleanNote, cleanPage, cleanVersion, decodeScreenshot, FEEDBACK_LIMITS, FeedbackInputError } from '../lib/feedback-input.js';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Hosted Otterflo's feedback, bug reports and support requests from the Help menu (contracts/product-api.md,
 * "Feedback (hosted)"): kept in the private table `feedback`, then emailed to the deployment's inbox with Reply-To the
 * person. A self-hosted server has none (its Help menu links out instead).
 */
@Injectable()
export class FeedbackService {
  private readonly logger = new Logger(FeedbackService.name);
  private readonly inbox: string | null;
  private readonly webUrl: string;
  /** Emails still going out, for the tests and a clean shutdown. */
  private readonly sending = new Set<Promise<void>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() env: Env,
    private readonly cloud: CloudService,
    private readonly mail: MailService,
  ) {
    this.inbox = supportInbox(env);
    this.webUrl = env.WEB_URL;
  }

  async send(actor: Actor, body: SendFeedbackDto): Promise<FeedbackSentDto> {
    if (actor.apiKey || actor.run) throw forbidden('Feedback comes from a person signed in to Otterflo, not an API key or an agent.');
    if (this.cloud.mode !== 'hosted') throw notFound('This server takes feedback through the links in its Help menu.');
    let input: Pick<FeedbackEmailInput, 'message' | 'page' | 'appVersion' | 'consoleNote' | 'screenshot'>;
    try {
      input = {
        message: cleanMessage(body.message),
        page: cleanPage(body.page),
        appVersion: cleanVersion(body.appVersion),
        consoleNote: cleanNote(body.consoleNote),
        screenshot: decodeScreenshot(body.screenshot),
      };
    } catch (error) {
      if (error instanceof FeedbackInputError) throw invalid(error.message);
      throw error;
    }
    const workspace = body.workspaceId ? await this.workspaceOf(actor.userId, body.workspaceId) : null;
    await this.limit(actor.userId);
    const rows: Array<{ id: string; created_at: Date }> = await this.dataSource.query(
      `INSERT INTO "feedback" ("kind", "user_id", "workspace_id", "message", "page", "app_version", "screenshot", "screenshot_type", "console_note")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING "id", "created_at"`,
      [
        body.kind,
        actor.userId,
        workspace?.id ?? null,
        input.message,
        input.page,
        input.appVersion,
        input.screenshot?.bytes ?? null,
        input.screenshot?.type ?? null,
        input.consoleNote,
      ],
    );
    const saved = { id: rows[0]!.id, createdAt: new Date(rows[0]!.created_at) };
    const email = this.email({ ...input, ...saved, kind: body.kind, person: { name: actor.name, email: actor.email }, workspace });
    this.sending.add(email);
    void email.finally(() => this.sending.delete(email));
    return saved;
  }

  /** Resolves once every email started so far went out, or failed. */
  async settled(): Promise<void> {
    await Promise.allSettled([...this.sending]);
  }

  /** The workspace, when the person is in it; anyone else's answers 404, as if there were none. */
  private async workspaceOf(userId: string, workspaceId: string): Promise<{ id: string; name: string; slug: string }> {
    const rows: Array<{ id: string; name: string; slug: string }> = await this.dataSource.query(
      `SELECT w."id", w."name", w."slug" FROM "workspaces" w
       JOIN "workspace_members" m ON m."workspace_id" = w."id" AND m."user_id" = $2
       WHERE w."id" = $1`,
      [workspaceId, userId],
    );
    if (!rows[0]) throw notFound('Workspace not found.');
    return rows[0];
  }

  /** 10 an hour from one person, counted in the table itself. */
  private async limit(userId: string): Promise<void> {
    const rows: Array<{ count: number; first: Date | null }> = await this.dataSource.query(
      `SELECT count(*)::int AS "count", min("created_at") AS "first" FROM "feedback"
       WHERE "user_id" = $1 AND "created_at" > now() - interval '1 hour'`,
      [userId],
    );
    const { count, first } = rows[0] ?? { count: 0, first: null };
    if (count < FEEDBACK_LIMITS.perPersonHour) return;
    const retryAfter = Math.max(1, Math.ceil(((first ? new Date(first).getTime() : Date.now()) + HOUR_MS - Date.now()) / 1000));
    throw new AppError('rate_limited', "You've sent a lot of feedback in the last hour. Try again later.", 429, { retryAfter });
  }

  /** To the inbox, with Reply-To the person. Kept unsent when there is no inbox, the ceiling is reached or sending fails. */
  private async email(input: FeedbackEmailInput): Promise<void> {
    if (!this.inbox) {
      this.logger.warn(`Feedback ${input.id} is kept but not emailed: set SUPPORT_EMAIL or ALERTS_EMAIL.`);
      return;
    }
    try {
      await this.mail.send({ to: this.inbox, replyTo: input.person.email, ...feedbackEmail(input, this.webUrl) });
      await this.dataSource.query(`UPDATE "feedback" SET "emailed_at" = now() WHERE "id" = $1`, [input.id]);
    } catch (error) {
      this.logger.warn(`Feedback ${input.id} is kept but not emailed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
