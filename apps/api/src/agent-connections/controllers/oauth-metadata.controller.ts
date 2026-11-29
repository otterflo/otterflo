import { Controller, Get, Header, Inject, Param } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { WORKSPACE_SCOPE } from '../lib/connection-types.js';
import { mcpResource, oauthIssuer, workspaceResource } from '../lib/mcp-resources.js';

/** RFC 9728 protected resource metadata. */
interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  scopes_supported: string[];
  bearer_methods_supported: string[];
  resource_name: string;
}

/**
 * Discovery for agents signing in to the MCP server (contracts/agents-anywhere.md, "Discovery"):
 * each address's protected resource metadata, and Better Auth's authorization server metadata at
 * the path MCP clients ask for (the issuer's path after the well-known name). Public, with
 * `Access-Control-Allow-Origin: *` (lib/public-cors.ts, before the app's own CORS).
 */
@ApiExcludeController()
@Public()
@Controller('.well-known')
export class OAuthMetadataController {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectEnv() private readonly env: Env,
  ) {}

  @Get('oauth-protected-resource/mcp')
  @Header('Cache-Control', 'public, max-age=300')
  mcp(): ProtectedResourceMetadata {
    return this.metadata(mcpResource(this.env.API_PUBLIC_URL));
  }

  /** Any UUID answers the same document, so the route says nothing about which workspaces exist. */
  @Get('oauth-protected-resource/mcp/w/:workspaceId')
  @Header('Cache-Control', 'public, max-age=300')
  workspace(@Param('workspaceId') workspaceId: string): ProtectedResourceMetadata {
    if (!isUuid(workspaceId)) throw notFound();
    return this.metadata(workspaceResource(this.env.API_PUBLIC_URL, workspaceId));
  }

  @Get('oauth-authorization-server/api/auth')
  @Header('Cache-Control', 'public, max-age=300')
  authorizationServer(): Promise<unknown> {
    return this.auth.api.getOAuthServerConfig();
  }

  private metadata(resource: string): ProtectedResourceMetadata {
    return {
      resource,
      authorization_servers: [oauthIssuer(this.env.API_PUBLIC_URL)],
      scopes_supported: [WORKSPACE_SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Otterflo',
    };
  }
}
