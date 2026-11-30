import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Env } from './config/lib/env.js';

const DESCRIPTION = `The Otterflo product API: workspaces, teams and their folders, invitations, chats, API keys
and storage access tokens. The wire contract is contracts/product-api.md.

- **Auth.** Browsers use Better Auth cookie sessions (\`/api/auth\`, not listed here; see the Better Auth
  docs). Scripts and MCP clients send a workspace API key: \`Authorization: Bearer ofk_…\`.
- **Errors.** \`{ "error": { "code", "message" } }\` with the HTTP status.
- **MCP.** The MCP server (Streamable HTTP) is at \`/mcp\` and takes a workspace API key.`;

/**
 * OpenAPI at /docs (browsable) and /docs/openapi.json, outside production only: a production API
 * doesn't publish a map of its routes.
 */
export function setupOpenApi(app: INestApplication, env: Env): void {
  if (env.NODE_ENV === 'production') return;
  const config = new DocumentBuilder()
    .setTitle('Otterflo API')
    .setDescription(DESCRIPTION)
    .setVersion('0.0.1')
    .setLicense('AGPL-3.0-only', 'https://www.gnu.org/licenses/agpl-3.0.html')
    .addServer(env.API_PUBLIC_URL)
    .addCookieAuth(`${env.AUTH_COOKIE_PREFIX}.session_token`)
    .addBearerAuth({ type: 'http', scheme: 'bearer', description: 'A workspace API key, `ofk_…`.' })
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document, {
    jsonDocumentUrl: 'docs/openapi.json',
    raw: ['json'],
    customSiteTitle: 'Otterflo API',
  });
}
