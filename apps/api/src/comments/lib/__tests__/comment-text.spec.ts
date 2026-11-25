import { describe, expect, it } from 'vitest';
import { cleanAnchor, cleanBody, COMMENT_BODY_MAX, CommentInputError, isDesignNode, mentionRefs, renderMentions } from '../comment-text.js';

describe('mentions', () => {
  it('finds <@user:ID> and <@agent:ID>, in order, each once', () => {
    const body = 'Ask <@agent:claude-code> and <@user:6f1c3d20-0000-4000-8000-000000000001>, then <@agent:claude-code> again. Not <@team:x> or <@agent:>.';
    expect(mentionRefs(body)).toEqual([
      { type: 'agent', id: 'claude-code' },
      { type: 'user', id: '6f1c3d20-0000-4000-8000-000000000001' },
    ]);
    expect(mentionRefs('No one.')).toEqual([]);
  });

  it('writes them as @Name for reading, leaving unknown ones as they are', () => {
    const mentions = [{ type: 'agent' as const, id: 'claude-code', name: 'Claude Code' }];
    expect(renderMentions('Over to <@agent:claude-code> and <@user:u1>.', mentions)).toBe('Over to @Claude Code and <@user:u1>.');
  });
});

describe('bodies', () => {
  it('trims, keeps line breaks as \\n, and refuses empty or long text', () => {
    expect(cleanBody('  Drop the fern lower.\r\nThanks  ')).toBe('Drop the fern lower.\nThanks');
    expect(() => cleanBody('   ')).toThrow(CommentInputError);
    expect(() => cleanBody(3)).toThrow('A comment needs text.');
    expect(cleanBody('x'.repeat(COMMENT_BODY_MAX))).toHaveLength(COMMENT_BODY_MAX);
    expect(() => cleanBody('x'.repeat(COMMENT_BODY_MAX + 1))).toThrow('at most 4,000 characters');
  });
});

describe('pins', () => {
  it('takes an artboard id, an optional layer id and a position in px', () => {
    expect(cleanAnchor({ artboard: 'k3f9x2ab', oid: 'a1b2c3', x: 120.456, y: -4 })).toEqual({ artboard: 'k3f9x2ab', oid: 'a1b2c3', x: 120.46, y: -4 });
    expect(cleanAnchor({ artboard: 'k3f9x2ab', oid: null, x: 0, y: 0 })).toEqual({ artboard: 'k3f9x2ab', x: 0, y: 0 });
  });

  it('refuses anything else', () => {
    for (const anchor of [null, [], 'k3f9x2ab', { artboard: 'K3F9X2AB', x: 0, y: 0 }, { artboard: 'k3f9x2ab', oid: 'a1', x: 0, y: 0 }, { artboard: 'k3f9x2ab', x: Number.NaN, y: 0 }, { artboard: 'k3f9x2ab', x: 0 }, { artboard: 'k3f9x2ab', x: 2e6, y: 0 }]) {
      expect(() => cleanAnchor(anchor), JSON.stringify(anchor)).toThrow(CommentInputError);
    }
  });
});

describe('designs', () => {
  it('are folders whose name ends in .design, in any case', () => {
    expect(isDesignNode({ kind: 'folder', name: 'social-posts.design' })).toBe(true);
    expect(isDesignNode({ kind: 'folder', name: 'Deck.DESIGN' })).toBe(true);
    expect(isDesignNode({ kind: 'folder', name: '.design' })).toBe(false);
    expect(isDesignNode({ kind: 'file', name: 'notes.design' })).toBe(false);
    expect(isDesignNode({ kind: 'folder', name: 'design' })).toBe(false);
  });
});
