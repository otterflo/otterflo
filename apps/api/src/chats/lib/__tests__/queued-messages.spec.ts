import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { forbidden, invalid } from '../../../common/lib/errors.js';
import type { MessageAttachment, MessageSentWith } from '../../entities/chat-message.entity.js';
import { storedAbout } from '../message-about.js';
import { batchInstruction, deliveryOf, movedStop, nextBatch, nextRunChoice, Offsets, refusedStart, sentSignedIn } from '../queued-messages.js';

const ALEX = '3f8e1c2a-0000-4000-8000-0000000000a1';
const SAM = '3f8e1c2a-0000-4000-8000-0000000000a2';
const KEY = '3f8e1c2a-0000-4000-8000-0000000000b1';
const MAC = '3f8e1c2a-0000-4000-8000-0000000000f1';

const signedIn = (agent: MessageSentWith['agent'] = null): MessageSentWith => ({ agent, apiKey: null });
const withKey = (agent: MessageSentWith['agent'] = null): MessageSentWith => ({ agent, apiKey: { id: KEY, name: 'Nightly script' } });
const message = (id: string, authorUserId: string, content: string, sentWith: MessageSentWith = signedIn(), attachments: MessageAttachment[] = []) => ({
  id,
  runId: null,
  authorUserId,
  sentWith,
  content,
  attachments,
});

describe('messages sent while an agent works', () => {
  it('shows a client how each goes to the agent while it is queued or delivered, and nothing else', () => {
    expect(deliveryOf({ delivery: 'steer', deliveryState: 'queued' })).toEqual({ mode: 'steer', state: 'queued' });
    expect(deliveryOf({ delivery: 'follow_up', deliveryState: 'delivered' })).toEqual({ mode: 'follow_up', state: 'delivered' });
    // A removed one is never listed; an ordinary message has none.
    expect(deliveryOf({ delivery: 'steer', deliveryState: 'removed' })).toBeNull();
    expect(deliveryOf({ delivery: null, deliveryState: null })).toBeNull();
  });

  it("starts the next run with the oldest sender's messages in a row, sent the same way, so it acts for one sender", () => {
    const queued = [
      message('1', ALEX, 'Use the blue logo.'),
      message('2', ALEX, '  And the new footer.  '),
      // The same person with a key is another sender: never their signed-in run.
      message('3', ALEX, 'Nightly check.', withKey()),
      message('4', SAM, 'Check the prices too.'),
      message('5', ALEX, 'Thanks!'),
    ];
    const batch = nextBatch(queued);
    expect(batch.map((one) => one.id)).toEqual(['1', '2']);
    expect(batchInstruction(batch)).toBe('Use the blue logo.\n\nAnd the new footer.');
    expect(nextBatch(queued.slice(2)).map((one) => one.id)).toEqual(['3']);
    expect(nextBatch(queued.slice(3)).map((one) => one.id)).toEqual(['4']);
    expect(nextBatch([])).toEqual([]);
  });

  it("makes the next run from its first message's own choices, never the ended run's, and My files only signed in", () => {
    const mine: MessageAttachment = { nodeId: 'n1', rootId: 'r1', myFile: { name: 'notes.md', size: 10, mediaType: 'text/markdown' } };
    const chosen = { id: 'claude-code', model: { provider: 'anthropic', id: 'claude-sonnet-5-5' }, where: `mac:${MAC}` };
    expect(nextRunChoice([message('1', ALEX, 'Go on.', signedIn(chosen))])).toEqual({
      agentId: 'claude-code',
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
      where: `mac:${MAC}`,
      myFiles: false,
      effort: null,
      planFirst: false,
      permissionMode: null,
    });
    // Its effort, plan first and Ask, as the message named them: the run starts the way it would have then.
    expect(
      nextRunChoice([
        message('1', ALEX, 'Plan it.', signedIn({ id: 'otterflo', effort: 'high', planFirst: true, permissionMode: 'ask' })),
        message('2', ALEX, 'Then go.', signedIn({ id: 'otterflo' })),
      ]),
    ).toMatchObject({
      agentId: 'otterflo',
      effort: 'high',
      planFirst: true,
      permissionMode: 'ask',
    });
    // Ask comes from the batch's first message only, as plan first does.
    expect(nextRunChoice([message('1', ALEX, 'Go.', signedIn({ id: 'otterflo' })), message('2', ALEX, 'Ask me.', signedIn({ id: 'otterflo', permissionMode: 'ask' }))]).permissionMode).toBeNull();
    // Their own file, or their choice, anywhere in the batch, signed in: the run reads My files.
    expect(nextRunChoice([message('1', ALEX, 'Go on.'), message('2', ALEX, 'This one.', signedIn(), [mine])]).myFiles).toBe(true);
    expect(nextRunChoice([message('1', ALEX, 'Go on.', signedIn({ id: 'otterflo', myFiles: true }))]).myFiles).toBe(true);
    // The same when a message is about their own file, attached or not.
    const aboutMine = { ...message('2', ALEX, 'Make it shorter.'), about: storedAbout('node', { id: 'n1', name: 'notes.md', file: mine }, []) };
    expect(nextRunChoice([message('1', ALEX, 'Go on.'), aboutMine]).myFiles).toBe(true);
    expect(nextRunChoice([{ ...aboutMine, sentWith: withKey() }]).myFiles).toBe(false);
    // A key never: its message keeps the key's own context.
    expect(nextRunChoice([message('1', ALEX, 'Go on.', withKey({ id: 'otterflo', myFiles: true }), [mine])])).toEqual({ agentId: 'otterflo', model: null, where: null, myFiles: false, effort: null, planFirst: false, permissionMode: null });
    // Nothing chosen: the chat's agent and the usual place.
    expect(nextRunChoice([message('1', SAM, 'Hi', signedIn())])).toEqual({ agentId: null, model: null, where: null, myFiles: false, effort: null, planFirst: false, permissionMode: null });
  });

  it('tells a signed-in sender from a key or an agent', () => {
    expect(sentSignedIn({ sentWith: signedIn() })).toBe(true);
    expect(sentSignedIn({ sentWith: withKey() })).toBe(false);
    expect(sentSignedIn({ sentWith: signedIn(), authorAgent: { id: 'api-key', name: 'Nightly script' } })).toBe(false);
    expect(sentSignedIn({ sentWith: null })).toBe(true);
  });

  it('hands out strictly increasing times, so no two moved messages tie', () => {
    const offsets = new Offsets();
    const taken = [offsets.take(), offsets.take(), offsets.take()];
    expect(taken).toEqual([0, 1, 2]);
    expect(new Set(taken).size).toBe(3);
  });

  it("knows a move's stop, which the run carrying it on settles", () => {
    expect(movedStop({ by: { userId: ALEX, name: 'Alex Morgan' }, reason: 'moved', movedTo: { where: 'cloud', name: 'Otterflo cloud' } })).toBe(true);
    expect(movedStop({ by: { userId: ALEX, name: 'Alex Morgan' }, handoff: true })).toBe(true);
    expect(movedStop({ by: { userId: ALEX, name: 'Alex Morgan' } })).toBe(false);
    expect(movedStop(undefined)).toBe(false);
  });

  it('leaves messages plain only for a refusal; a passing failure keeps them queued for the next try', () => {
    expect(refusedStart(invalid('Codex is turned off for this workspace.'))).toBe(true);
    expect(refusedStart(forbidden('A monthly budget is spent.'))).toBe(true);
    expect(refusedStart(new ServiceUnavailableException('The storage service is down.'))).toBe(false);
    expect(refusedStart(new Error('connection reset'))).toBe(false);
  });
});
