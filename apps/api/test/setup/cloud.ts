// Otterflo Cloud in the e2e suites: the fake cloud and its connect service (OTTERFLO_CLOUD=fake),
// a server admin to link with, and linking with a pasted fake key. No test calls Otterflo Cloud.
import { randomUUID } from 'node:crypto';
import type request from 'supertest';
import { PASSWORD, type TestApp } from './test-app.js';
import { WEB_ORIGIN } from './test-env.js';

/** The key the suites link with; keys with the same name share one fake instance. */
export const CLOUD_KEY = 'ofck_test_acme_0001abcd';

/**
 * A server admin's address for this file's app (`SERVER_ADMIN_EMAILS`): set it before startTestApp.
 * Its own domain, so these verified people never show in another suite's same-domain suggestions.
 */
export const serverAdminEmail = (): string => `server-admin.${randomUUID().slice(0, 8)}@servers.example`;

export interface Person {
  agent: request.Agent;
  userId: string;
  email: string;
}

/** Signs a person up with a given email, verified (server admins must be). */
export async function signUpWith(t: TestApp, name: string, email: string): Promise<Person> {
  const agent = t.browser();
  const res = await agent.post('/api/auth/sign-up/email').send({ name, email, password: PASSWORD }).expect(200);
  const userId = res.body.user.id as string;
  await t.db.query(`UPDATE "users" SET "email_verified" = true WHERE "id" = $1`, [userId]);
  return { agent, userId, email };
}

/** The fake cloud, its connect service and the services that hold them. */
export async function cloudOf(t: TestApp) {
  const { CloudService } = await import('../../src/cloud/services/cloud.service.js');
  const { CloudEventsService } = await import('../../src/cloud/services/cloud-events.service.js');
  const { ConnectService } = await import('../../src/plugins/services/connect.service.js');
  const cloud = t.app.get(CloudService);
  const events = t.app.get(CloudEventsService);
  const connect = t.app.get(ConnectService);
  return { cloud, events, connect, fake: cloud.fake!, fakeConnect: connect.fake! };
}

/** Forgets any link a suite before this one left, and the fakes' state. */
export async function resetCloud(t: TestApp): Promise<void> {
  const { cloud, fake, fakeConnect } = await cloudOf(t);
  await t.db.query(`DELETE FROM "cloud_links"`);
  await t.db.query(`DELETE FROM "cloud_link_requests"`);
  cloud.invalidate();
  cloud.forgetRegistrations();
  fake.reset();
  fakeConnect.reset();
}

/**
 * Links the server with a pasted fake key, as a server admin in Settings › Otterflo Cloud. A fake
 * key approves all four services; `models: false` then turns Otterflo Cloud's models off, so the
 * suite's runs keep the models they had before the link (cloud models need verified people).
 */
export async function linkWithKey(admin: Person, key = CLOUD_KEY, options: { models?: boolean } = {}): Promise<Record<string, any>> {
  const linked = (await admin.agent.put('/v1/server/cloud/key').set('Origin', WEB_ORIGIN).send({ key }).expect(200)).body;
  if (options.models !== false) return linked;
  return (await admin.agent.patch('/v1/server/cloud').set('Origin', WEB_ORIGIN).send({ services: { models: false } }).expect(200)).body;
}
