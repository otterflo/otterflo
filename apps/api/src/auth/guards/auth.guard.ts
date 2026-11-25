import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { InjectEnv } from '../../config/config.module.js';
import { type Env, trustedOrigins } from '../../config/lib/env.js';
import { forbidden, unauthorized } from '../../common/lib/errors.js';
import { IS_PUBLIC } from '../decorators/public.decorator.js';
import type { Actor, RequestWithActor } from '../lib/actor.js';
import { apiKeyFromHeaders } from '../lib/api-key-header.js';
import { ApiKeyAuthService } from '../services/api-key-auth.service.js';
import { ApiKeyUsageService } from '../services/api-key-usage.service.js';
import type { Auth } from '../lib/auth.options.js';
import { AUTH } from '../lib/auth.tokens.js';
import { activityWorkspaceId, MemberActivityService } from '../../members/services/member-activity.service.js';
import { desktopBearerFrom } from '../../desktop/lib/desktop-bearer.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global guard: every route needs a Better Auth session (a cookie, or a desktop sign-in's bearer
 * token) or a workspace API key, unless it is marked @Public(). It also notes the person's activity in the workspace the
 * request counts for, and that a key was last used over plain REST.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly origins: Set<string>;

  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly apiKeys: ApiKeyAuthService,
    private readonly activity: MemberActivityService,
    private readonly keyUsage: ApiKeyUsageService,
    @InjectEnv() env: Env,
  ) {
    this.origins = new Set([...trustedOrigins(env), new URL(env.API_PUBLIC_URL).origin]);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<RequestWithActor>();
    const actor = await this.authenticate(req);
    req.actor = actor;
    await this.noteUse(req, actor);
    return true;
  }

  /** `lastActiveAt` for the person, and `lastUsedBy: null` for a key. Never fails the request. */
  private async noteUse(req: RequestWithActor, actor: Actor): Promise<void> {
    const workspaceId = activityWorkspaceId(req.originalUrl ?? req.url ?? '', actor);
    await Promise.all([
      workspaceId ? this.activity.touch(workspaceId, actor.userId) : undefined,
      actor.apiKey && !actor.run ? this.keyUsage.record(actor.apiKey.id, null) : undefined,
    ]);
  }

  async authenticate(req: RequestWithActor): Promise<Actor> {
    const key = apiKeyFromHeaders(req.headers);
    if (key) return this.apiKeys.authenticate(key);

    // Cookies ride along on cross-site requests too: refuse changes from untrusted origins.
    const origin = req.headers.origin;
    if (origin && !SAFE_METHODS.has(req.method) && !this.origins.has(origin)) {
      throw forbidden(`Requests from ${origin} are not allowed.`);
    }
    // No session is null; a database failure throws and answers 500, not "signed out".
    // A desktop bearer token (`ofd_…`) becomes the session cookie inside Better Auth
    // (desktop/lib/desktop-bearer.ts); a bad one leaves the request signed out.
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw unauthorized();
    const { activeOrganizationId, desktopDevice } = session.session as {
      activeOrganizationId?: string | null;
      desktopDevice?: string | null;
    };
    // Only desktop sessions work as bearer tokens; the token's MAC already ensures it.
    if (desktopBearerFrom(req.headers.authorization) && !desktopDevice) throw unauthorized();
    return {
      userId: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image ?? null,
      apiKey: null,
      activeWorkspaceId: activeOrganizationId ?? null,
      desktop: desktopDevice ? { device: desktopDevice } : null,
    };
  }
}
