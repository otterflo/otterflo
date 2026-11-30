// Boots the whole API (AppModule, configured like main.ts) against the e2e database, Redis
// database 15 and an in-process mock storage service.
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import pg from 'pg';
import request from 'supertest';
import { MockStorage } from '../mock-storage/mock-storage.js';
import { ASK_ONLY_TOOLS, defaultRule, TOOL_CATALOG } from '../../src/tool-rules/lib/tool-catalog.js';
import { E2E_DATABASE_URL, E2E_REDIS_URL, SERVICE_TOKEN, WEB_ORIGIN } from './test-env.js';

export interface TestApp {
  app: NestExpressApplication;
  url: string;
  storage: MockStorage;
  db: pg.Pool;
  redis: Redis;
  /** A client that keeps cookies and sends the web app's Origin, like a browser. */
  browser(): request.Agent;
  /** Signs a new person up; returns their browser and user id. */
  signUp(name?: string): Promise<{ agent: request.Agent; userId: string; email: string }>;
  /** A workspace created by `agent` through POST /v1/workspaces. */
  createWorkspace(agent: request.Agent, name?: string): Promise<{ id: string; slug: string }>;
  close(): Promise<void>;
}

export const PASSWORD = 'correct-horse-battery-staple';

/** Providers to replace, by token, such as onboarding's fetch policy (a local server instead of the internet). */
export interface TestAppOptions {
  overrides?: Array<{ provide: unknown; useValue: unknown }>;
  /** Environment variables over the defaults below, such as Google's client for a suite that signs in with it. */
  env?: Record<string, string>;
  /** The port to listen on (default: any free one), for an instance that must know its own address, such as its `API_INSTANCE_URL`. */
  port?: number;
}

export async function startTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const redis = new Redis(E2E_REDIS_URL);
  const storage = new MockStorage({
    serviceToken: SERVICE_TOKEN,
    onEvent: async (event) => {
      await redis.xadd('otterflo:changes', '*', 'event', JSON.stringify(event));
    },
  });
  const storageUrl = await storage.start();

  // Set before AppModule is imported: ConfigModule reads the environment on import.
  Object.assign(process.env, {
    NODE_ENV: 'test',
    API_PORT: '4399',
    API_PUBLIC_URL: 'http://api.otterflo.test',
    WEB_URL: WEB_ORIGIN,
    CORS_ORIGINS: WEB_ORIGIN,
    DATABASE_URL: E2E_DATABASE_URL,
    REDIS_URL: E2E_REDIS_URL,
    AUTH_COOKIE_DOMAIN: '',
    AUTH_COOKIE_PREFIX: 'otterflo',
    BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-e2e-secret',
    TRUST_PROXY: 'loopback',
    STORAGE_INTERNAL_URL: storageUrl,
    STORAGE_PUBLIC_URL: storageUrl,
    STORAGE_SERVICE_TOKEN: SERVICE_TOKEN,
    // Emails go to MailService.outbox instead of SMTP.
    SMTP_URL: '',
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    ...options.env,
  });
  // Each suite starts on a server linked to no Otterflo Cloud: a link a suite before it left
  // (the cloud suites link in their tests) would change the models and GitHub this one gets.
  const reset = new pg.Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  await reset.query(`DELETE FROM "cloud_links"; DELETE FROM "cloud_link_requests"`).catch(() => undefined);
  await reset.end();
  const { AppModule } = await import('../../src/app.module.js');
  const { configureApp } = await import('../../src/app.setup.js');
  const { ENV } = await import('../../src/config/config.module.js');

  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const override of options.overrides ?? []) builder = builder.overrideProvider(override.provide).useValue(override.useValue);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: ['error', 'warn'] });
  configureApp(app, app.get(ENV));
  await app.listen(options.port ?? 0, '127.0.0.1');
  const url = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  storage.jwksUrl = `${url}/.well-known/jwks.json`;
  const db = new pg.Pool({ connectionString: E2E_DATABASE_URL, max: 2 });

  const browser = () => request.agent(url).set('Origin', WEB_ORIGIN);

  return {
    app,
    url,
    storage,
    db,
    redis,
    browser,
    async signUp(name = 'Alex Morgan') {
      const agent = browser();
      const email = `${name.split(' ')[0]!.toLowerCase()}.${randomUUID().slice(0, 8)}@example.com`;
      const res = await agent.post('/api/auth/sign-up/email').send({ name, email, password: PASSWORD }).expect(200);
      return { agent, userId: res.body.user.id as string, email };
    },
    async createWorkspace(agent, name = 'Acme') {
      const res = await agent.post('/v1/workspaces').send({ name }).expect(201);
      return { id: res.body.id as string, slug: res.body.slug as string };
    },
    async close() {
      await app.close();
      await storage.stop();
      await db.end();
      redis.disconnect();
    },
  };
}

/**
 * Lets the agents a person's API keys bring write without asking: their own Allowed rule for each
 * tool that changes something (default: every Otterflo tool that asks by default). A key follows its
 * person's rules, under which writes ask (contracts/agents-anywhere.md, "Rules"). Runs follow the
 * same rules, so a suite that tests a run's Ask keeps that to another person or tool.
 */
export async function allowKeyWrites(agent: request.Agent, workspaceId: string, tools: readonly string[] = WRITE_TOOLS): Promise<void> {
  for (const tool of tools) await agent.put(`/v1/workspaces/${workspaceId}/tool-rules`).send({ tool, rule: 'allowed', personal: true }).expect(200);
}

/** Takes back what allowKeyWrites allowed: the tools ask again, for the person's keys and runs. */
export async function takeBackKeyWrites(agent: request.Agent, workspaceId: string, tools: readonly string[] = WRITE_TOOLS): Promise<void> {
  for (const tool of tools) await agent.delete(`/v1/workspaces/${workspaceId}/tool-rules/${tool}?personal=true`).expect(204);
}

/** The Otterflo MCP tools that ask by default: writes, and `query_source`. */
const WRITE_TOOLS = TOOL_CATALOG.filter((tool) => tool.source === 'otterflo' && !ASK_ONLY_TOOLS.has(tool.tool) && defaultRule(tool.tool, tool.readOnly) === 'ask').map(
  (tool) => tool.tool,
);

/** Polls until `check` returns a value (not undefined), or fails after `timeoutMs`. */
export async function eventually<T>(check: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
