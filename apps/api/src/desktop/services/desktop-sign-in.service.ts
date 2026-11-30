import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { conflict, forbidden, invalid, invalidGrant } from '../../common/lib/errors.js';
import { User } from '../../users/entities/user.entity.js';
import type { DesktopGrantDto, DesktopTokenDto } from '../dto/desktop.dto.js';
import { desktopToken } from '../lib/desktop-bearer.js';
import {
  CHALLENGE_PATTERN,
  CODE_PATTERN,
  desktopUserAgent,
  GRANT_KEEP_SECONDS,
  GRANT_TTL_SECONDS,
  hashGrantCode,
  newGrantCode,
  normalizeDevice,
  verifierMatches,
} from '../lib/desktop-sign-in.js';

/** Where a token request came from, for the new session's record. */
export interface DesktopClient {
  ip: string | null;
  /** The app's version, from its own user agent. */
  appVersion: string | null;
}

/**
 * Desktop sign-in (contracts/desktop.md, "Signing in"): the browser's yes becomes a single-use
 * code, and the code with its PKCE verifier becomes a Better Auth session of the app's own.
 */
@Injectable()
export class DesktopSignInService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** POST /v1/desktop/grants: the signed-in browser says yes to one device. */
  async grant(actor: Actor, input: { challenge: string; device: string }): Promise<DesktopGrantDto> {
    // A person in a browser, never a key, an agent or another desktop session.
    if (actor.apiKey || actor.run) throw forbidden('Desktop sign-in needs your browser session, not an API key.');
    if (actor.desktop) throw forbidden('Say yes to a desktop sign-in in your browser.');
    if (!CHALLENGE_PATTERN.test(input.challenge)) throw invalid('challenge must be a PKCE S256 challenge (43 base64url characters).');
    const device = normalizeDevice(input.device);
    if (!device) throw invalid('device must be 1 to 64 characters, without control characters.');

    await this.dataSource.query(
      `DELETE FROM "desktop_grants" WHERE "id" IN (
         SELECT "id" FROM "desktop_grants" WHERE "created_at" < now() - make_interval(secs => $1) LIMIT 1000)`,
      [GRANT_KEEP_SECONDS],
    );
    const code = newGrantCode();
    // One grant per link: the challenge is unique, so a link that was used once is refused.
    const rows: Array<{ expires_at: Date }> = await this.dataSource.query(
      `INSERT INTO "desktop_grants" ("code_hash", "challenge", "user_id", "device", "expires_at")
       VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
       ON CONFLICT ("challenge") DO NOTHING
       RETURNING "expires_at"`,
      [hashGrantCode(code), input.challenge, actor.userId, device, GRANT_TTL_SECONDS],
    );
    if (!rows[0]) throw conflict('This sign-in link was already used. Start again from the app.');
    return { code, expiresAt: new Date(rows[0].expires_at) };
  }

  /** POST /v1/desktop/token: a code and its verifier become a session for that device. */
  async token(input: { code: string; verifier: string }, client: DesktopClient): Promise<DesktopTokenDto> {
    if (!CODE_PATTERN.test(input.code)) throw invalidGrant();
    // Used up by this request whatever happens next: a wrong verifier spends the code too.
    const result: unknown[] = await this.dataSource.query(
      `UPDATE "desktop_grants" SET "used_at" = now()
       WHERE "code_hash" = $1 AND "used_at" IS NULL
       RETURNING "user_id", "challenge", "device", "expires_at" > now() AS "live"`,
      [hashGrantCode(input.code)],
    );
    // TypeORM's driver answers `UPDATE … RETURNING` with `[rows, count]`.
    const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{ user_id: string; challenge: string; device: string; live: boolean }>;
    const grant = rows[0];
    if (!grant || !grant.live || !verifierMatches(input.verifier, grant.challenge)) throw invalidGrant();
    const user = await this.users.findOneBy({ id: grant.user_id });
    if (!user) throw invalidGrant();

    const context = await this.auth.$context;
    const session = await context.internalAdapter.createSession(user.id, false, {
      userAgent: desktopUserAgent(client.appVersion, grant.device),
      ipAddress: client.ip ?? '',
      desktopDevice: grant.device,
    });
    if (!session) throw new Error('Better Auth made no session.');
    return {
      token: desktopToken(session.token, context.secret),
      expiresAt: new Date(session.expiresAt),
      user: { id: user.id, name: user.name, email: user.email },
    };
  }
}
