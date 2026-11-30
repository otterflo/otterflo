import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { forbidden, unauthorized } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import { type Env, trustedOrigins } from '../../config/lib/env.js';
import { User } from '../../users/entities/user.entity.js';

/** A signed-in person as onboarding sees them: whether their address is verified decides what they see. */
export interface Viewer {
  userId: string;
  name: string;
  /** Lower case. */
  email: string;
  emailVerified: boolean;
  createdAt: Date;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Who is asking, on onboarding's routes. The public ones read a session when there is one: a
 * lookup started signed in belongs to that account. API keys never count here.
 */
@Injectable()
export class OnboardingViewerService {
  private readonly origins: Set<string>;

  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectEnv() env: Env,
  ) {
    this.origins = new Set([...trustedOrigins(env), new URL(env.API_PUBLIC_URL).origin]);
  }

  /**
   * The signed-in person of a public route's request, or null. A change sent from an origin the
   * API doesn't trust is refused, as the auth guard refuses it on every other route, so another
   * site can't start lookups in someone's name.
   */
  async fromRequest(req: Request): Promise<Viewer | null> {
    const origin = req.headers.origin;
    if (origin && !SAFE_METHODS.has(req.method) && !this.origins.has(origin)) throw forbidden(`Requests from ${origin} are not allowed.`);
    if (!req.headers.cookie) return null;
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) return null;
    return this.byId(session.user.id);
  }

  /** The person behind an authenticated request: a session, not an API key. */
  async fromActor(actor: Actor): Promise<Viewer> {
    if (actor.apiKey) throw forbidden('Onboarding is for a signed-in person, not an API key.');
    const viewer = await this.byId(actor.userId);
    if (!viewer) throw unauthorized();
    return viewer;
  }

  private async byId(userId: string): Promise<Viewer | null> {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) return null;
    return { userId: user.id, name: user.name, email: user.email.toLowerCase(), emailVerified: user.emailVerified, createdAt: user.createdAt };
  }
}
