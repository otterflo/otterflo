// The login of a mailbox on this server (contracts/plugins.md, "IMAP mailboxes"). Otterflo signs in
// to the servers it names with the saved password, so an API key can't name others ("With an API
// key"), and when a mailbox is changed twice at the same moment, no save puts back an old login.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailClientService } from '../src/plugins/services/mail-client.service.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };
/** The password the fake mail servers take. */
const PASSWORD = 'correct-app-password';

describe("a mailbox's login (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let account: string;
  let key: string;
  let mail: MailClientService;
  /** The servers Otterflo signed in to, with the password it gave them. */
  let asked: Json[];

  const patch = (body: Json) => alex.agent.patch(`/v1/plugins/accounts/${account}`).send(body);
  /** The same change with an API key: the browser's cookie beside it changes nothing. */
  const patchWithKey = (body: Json) => patch(body).set('authorization', `Bearer ${key}`);
  const stored = async (): Promise<Json> => {
    const [row] = (await t.db.query(`SELECT "id", "name", "mail", "password_sealed", "smtp_password_sealed" FROM plugin_accounts WHERE id = $1`, [account])).rows;
    const { password, displayName, imap, smtp } = mail.login(row);
    return { name: row.name, password, displayName, imap, smtp };
  };

  const imap = { host: 'imap.acme.example', port: 993, security: 'tls' };
  const smtp = { host: 'smtp.acme.example', port: 465, security: 'tls' };
  const START = { name: 'Acme Email', password: PASSWORD, displayName: 'Acme Sales', imap, smtp };
  const save = (change: Json) => {
    const login = { email: 'sales@acme.example', ...START, ...change };
    return t.db.query(`UPDATE plugin_accounts SET name = $2, mail = $3, password_sealed = $4, smtp_password_sealed = NULL WHERE id = $1`, [
      account,
      login.name,
      { email: login.email, displayName: login.displayName, imap: { username: null, ...login.imap }, smtp: login.smtp && { username: null, ...login.smtp } },
      mail.seal(account, 'mail-password', login.password),
    ]);
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { IMAP_PLUGIN: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key;
    mail = t.app.get(MailClientService);
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    account = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/plugins/accounts/imap`)
        .send({ owner: 'workspace', usedBy: [{ teamId: teams.find((team) => team.isGeneral)!.id }], email: 'sales@acme.example', password: PASSWORD, imap, smtp })
        .expect(201)
    ).body.id;
    const fake = mail.fake!;
    const check = fake.check.bind(fake);
    fake.check = async (login) => {
      asked.push({ imap: login.imap.host, smtp: login.smtp?.host, password: login.password });
      return check(login);
    };
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await save({});
    asked = [];
    // How often a mailbox may be tried is another test's.
    for (const limit of await t.redis.keys('*mail*')) await t.redis.del(limit);
  });

  describe('with an API key', () => {
    it.each<[string, Json]>([
      ['another incoming server', { mail: { imap: { ...imap, host: 'imap.other.example' } } }],
      ['another way in to the same server', { mail: { imap: { ...imap, port: 143, security: 'starttls' } } }],
      ['another user name', { mail: { imap: { ...imap, username: 'ceo@acme.example' } } }],
      ['another sending server', { mail: { smtp: { ...smtp, host: 'smtp.other.example' } } }],
      ['another server with a password of its own', { password: PASSWORD, mail: { imap: { ...imap, host: 'imap.other.example' } } }],
      ['another server beside a new name', { name: 'Sales', mail: { displayName: 'Sales', imap: { ...imap, host: 'imap.other.example' } } }],
    ])('refuses %s, signs in nowhere and saves nothing', async (_, body) => {
      const refused = await patchWithKey(body);
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(asked).toEqual([]);
      expect(await stored()).toEqual(START);
      // Signed in, the same change goes through.
      await patch(body).expect(200);
    });

    it('refuses a sending server where there was none', async () => {
      await save({ smtp: null });
      const refused = await patchWithKey({ mail: { smtp } });
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(asked).toEqual([]);
    });

    it('takes a new password, names the same servers, and turns sending off', async () => {
      await save({ password: 'an-old-app-password' });
      await patchWithKey({ password: PASSWORD, mail: { displayName: 'Acme Sales Team', imap, smtp } }).expect(200);
      expect(await stored()).toEqual({ ...START, displayName: 'Acme Sales Team' });
      await patchWithKey({ mail: { smtp: null } }).expect(200);
      expect(await stored()).toEqual({ ...START, displayName: 'Acme Sales Team', smtp: undefined });
    });
  });

  it("doesn't put back a login that was changed while it was saved", async () => {
    const other = { email: 'sales@acme.example', displayName: 'Acme Sales', imap: { ...imap, host: 'imap.new.example', username: null }, smtp: null };
    for (const send of [patch, patchWithKey]) {
      await save({});
      const conflict = await savedMeanwhile(t, `SELECT 1 FROM plugin_accounts WHERE id = '${account}' FOR UPDATE`, (db) => db.query('UPDATE plugin_accounts SET mail = $2 WHERE id = $1', [account, other]), () =>
        send({ mail: { displayName: 'Acme Sales Team' } }),
      );
      expect({ status: conflict.status, body: conflict.body }).toEqual({ status: 409, body: { error: { code: 'conflict', message: 'This mailbox was changed at the same moment, so nothing was saved. Try again.' } } });
      expect(await stored()).toEqual({ ...START, imap: { ...imap, host: 'imap.new.example' }, smtp: undefined });
    }
    // Its name and its rules are saved apart from its login.
    await savedMeanwhile(t, `SELECT 1 FROM plugin_accounts WHERE id = '${account}' FOR UPDATE`, (db) => db.query(`UPDATE plugin_accounts SET name = 'Sales', rules = '{"send":"off"}', updated_at = now() WHERE id = $1`, [account]), () =>
      patch({ mail: { displayName: 'Acme Sales Team' } }).expect(200),
    );
    expect(await stored()).toMatchObject({ name: 'Sales', displayName: 'Acme Sales Team', imap: { host: 'imap.new.example' } });
  });
});
