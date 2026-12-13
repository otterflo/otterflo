// Rating an answer (contracts/product-api.md, "Rating an answer"): Good answer and Bad answer on an
// agent's answer, one per person per message and theirs only, for anyone who reads the chat; never
// on a person's message, an answer hidden from the reader, or by someone the chat isn't shared with.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('rating an answer (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General only, shared the chat to view. */
  let sam: Person;
  /** Member, shared nothing. */
  let reese: Person;
  /** In another workspace. */
  let peyton: Person;
  let finance: Json;
  let chatId: string;
  /** Alex's question, the agent's answer anyone reading sees, and one that drew on Finance. */
  let question: string;
  let answer: string;
  let financeAnswer: string;

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const insert = async (role: 'user' | 'assistant', content: string, roots: string[]) =>
    (
      await t.db.query(
        `INSERT INTO chat_messages (chat_id, role, content, author_name, author_user_id, source_roots) VALUES ($1, $2, $3, 'Alex Morgan', $4, $5) RETURNING id`,
        [chatId, role, content, alex.userId, role === 'assistant' ? roots : null],
      )
    ).rows[0].id as string;
  const rate = (person: Person, messageId: string, value: unknown) => person.agent.put(`/v1/chats/${chatId}/messages/${messageId}/rating`).send({ value });
  const unrate = (person: Person, messageId: string) => person.agent.delete(`/v1/chats/${chatId}/messages/${messageId}/rating`);
  const myRating = async (person: Person, messageId: string) =>
    ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((message) => message.id === messageId)?.myRating;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    peyton = await t.signUp('Peyton Mills');
    await t.createWorkspace(peyton.agent, 'Elsewhere');
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch readiness' }).expect(201)).body.id;
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    question = await insert('user', "What's left before we open the shop?", []);
    answer = await insert('assistant', 'The shop is ready. One thing needs your review.', []);
    financeAnswer = await insert('assistant', 'Revenue was 12.', [finance.rootId]);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("keeps each reader's own rating, replaces it, and takes it back", async () => {
    expect((await rate(sam, answer, 'up').expect(200)).body).toEqual({ messageId: answer, rating: 'up' });
    expect(await myRating(sam, answer)).toBe('up');
    // Alex reads the same answer, and has no rating of it.
    expect(await myRating(alex, answer)).toBeNull();
    await rate(alex, answer, 'down').expect(200);
    expect((await rate(sam, answer, 'down').expect(200)).body).toEqual({ messageId: answer, rating: 'down' });
    expect(await myRating(sam, answer)).toBe('down');
    const rows = await t.db.query(`SELECT user_id, value FROM chat_message_ratings WHERE message_id = $1 ORDER BY value`, [answer]);
    expect(rows.rows).toHaveLength(2);

    await unrate(sam, answer).expect(204);
    await unrate(sam, answer).expect(204);
    expect(await myRating(sam, answer)).toBeNull();
    expect(await myRating(alex, answer)).toBe('down');
    // A person's message has no rating at all.
    const messages = (await sam.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    expect(messages.find((message) => message.id === question)).not.toHaveProperty('myRating');
  });

  it("refuses a person's message, a value it doesn't know, and an answer hidden from the reader", async () => {
    await rate(sam, question, 'up').expect(400);
    await rate(sam, answer, 'meh').expect(400);
    await rate(sam, answer, undefined).expect(400);
    // Sam can't open Finance: that answer is hidden from them, and so is any rating of it.
    await rate(sam, financeAnswer, 'up').expect(403);
    expect(await myRating(sam, financeAnswer)).toBeNull();
    await rate(alex, financeAnswer, 'up').expect(200);
    expect(await myRating(alex, financeAnswer)).toBe('up');
  });

  it("answers 403 to a member the chat isn't shared with, and 404 outside the workspace or for a message that isn't there", async () => {
    await rate(reese, answer, 'up').expect(403);
    await rate(peyton, answer, 'up').expect(404);
    await rate(sam, '00000000-0000-4000-8000-000000000000', 'up').expect(404);
    await rate(sam, 'not-an-id', 'up').expect(404);
  });

  it('goes with the chat when it is deleted', async () => {
    await rate(sam, answer, 'up').expect(200);
    await alex.agent.delete(`/v1/chats/${chatId}`).expect(204);
    expect((await t.db.query(`SELECT count(*)::int AS count FROM chat_message_ratings WHERE chat_id = $1`, [chatId])).rows[0].count).toBe(0);
    await rate(sam, answer, 'up').expect(404);
  });
});
