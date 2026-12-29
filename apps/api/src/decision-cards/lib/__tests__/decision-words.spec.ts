import { describe, expect, it } from 'vitest';
import { answerText, askDetails, chosenAnswer, mergeAnswer, mergeKey, questionAbout, typedCard } from '../decision-words.js';

const card = { options: [{ label: 'Publish' }, { label: 'Hold for Monday', primary: true }], other: false };

describe('decision cards\' answers (contracts/agent-swarms.md, "Asking the person: decision cards")', () => {
  it('goes back as the person\'s message, naming the card', () => {
    expect(answerText('Publish', 'orbit-post')).toBe('Publish (on orbit-post)');
    expect(mergeAnswer(true, mergeKey('acme/web', 12))).toBe('Merged acme/web#12 (on acme/web#12)');
    expect(mergeAnswer(false, 'acme/web#12')).toBe('Not yet (on acme/web#12)');
  });

  it("takes one of the card's options, regardless of case, as the card words it", () => {
    expect(chosenAnswer(card, 'allow_once', 'publish')).toEqual({ answer: 'Publish' });
    expect(chosenAnswer(card, 'always_allow', ' Hold for Monday ')).toEqual({ answer: 'Hold for Monday' });
    expect(chosenAnswer(card, 'deny', null)).toEqual({ answer: 'Declined' });
  });

  it("refuses an answer the card doesn't offer, unless it offers Other", () => {
    expect(chosenAnswer(card, 'allow_once', 'Burn it')).toEqual({ problem: "Pick one of the card's answers: Publish, Hold for Monday." });
    expect(chosenAnswer(card, 'allow_once', '')).toMatchObject({ problem: expect.stringContaining('Pick one') });
    expect(chosenAnswer({ ...card, other: true }, 'allow_once', 'Post it on Friday instead')).toEqual({ answer: 'Post it on Friday instead' });
  });

  it('finds the open card a typed message names, by its id or its title, the longest name first', () => {
    const cards = [
      { approvalId: 'a-1', key: 'orbit-post', title: 'Publish the Orbit post?' },
      { approvalId: 'a-2', key: 'spring', title: 'Spring launch' },
      { approvalId: 'a-3', key: 'spring-post', title: 'Spring launch post' },
    ];
    expect(typedCard('Yes on orbit-post, go ahead', cards)?.approvalId).toBe('a-1');
    expect(typedCard('About the spring launch post: hold it', cards)?.approvalId).toBe('a-3');
    expect(typedCard('How is it going?', cards)).toBeNull();
    // Names too short to tell apart answer nothing.
    expect(typedCard('ok', [{ approvalId: 'a-4', key: 'ok', title: 'ok' }])).toBeNull();
  });

  it("words a card's details from its summary, else who asks what", () => {
    expect(askDetails('Claude Code', { title: 'Publish the Orbit post?', summary: 'It reads well.' })).toBe('It reads well.');
    expect(askDetails('Claude Code', { title: 'Publish the Orbit post?' })).toBe('Claude Code asks: Publish the Orbit post?');
  });

  it("puts a question's place in the shape of what a message is about", () => {
    const node = { id: 'n-1', name: 'offer.md', rootId: 'r-1' };
    expect(questionAbout(node)).toEqual({ kind: 'node', id: 'n-1', name: 'offer.md', nodeId: 'n-1', parts: [] });
    expect(questionAbout(node, 'Two\n lines')).toEqual({ kind: 'node', id: 'n-1', name: 'offer.md', nodeId: 'n-1', parts: [{ kind: 'passage', label: 'Two lines', text: 'Two\n lines' }] });
    expect(questionAbout(node, 'x'.repeat(2_000))).toMatchObject({ parts: [{ label: `${'x'.repeat(199)}…`, text: 'x'.repeat(2_000) }] });
    // Nothing anyone could read is no quote.
    expect(questionAbout(node, '\u0001\u0002')).toMatchObject({ parts: [] });
  });
});
