import { describe, expect, it } from 'vitest';
import { describeModelError } from '../model.js';

const anthropic = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
const callError = (statusCode: number | undefined, responseBody?: string, message = 'Bad Request') => Object.assign(new Error(message), { statusCode, responseBody });

describe('model errors', () => {
  it("uses the proxy's or provider's own message when the answer has one", () => {
    const proxy = JSON.stringify({ type: 'error', error: { type: 'permission_error', code: 'budget', message: "This model call could cost up to $1.92, more than the $0.50 left of the run's spending limit of $0.50, so Otterflo stopped the run." } });
    expect(describeModelError(callError(403, proxy), anthropic)).toBe(
      "The call to Anthropic failed: This model call could cost up to $1.92, more than the $0.50 left of the run's spending limit of $0.50, so Otterflo stopped the run.",
    );
    expect(describeModelError(callError(400, JSON.stringify({ error: { message: 'Bad tool schema.\nDetails…' } })), { provider: 'mistral', id: 'm' })).toBe(
      'The call to Mistral failed: Bad tool schema.',
    );
    // A call the AI SDK retried: the last try says what went wrong.
    expect(describeModelError(Object.assign(new Error('Failed after 3 attempts.'), { lastError: callError(400, JSON.stringify({ message: 'Too long.' })) }), anthropic)).toBe(
      'The call to Anthropic failed: Too long.',
    );
  });

  it('goes by the status without a message', () => {
    expect(describeModelError(callError(401, ''), anthropic)).toBe("The model proxy refused the run's token.");
    expect(describeModelError(callError(404, 'not json'), anthropic)).toBe("Anthropic doesn't know the model claude-sonnet-5-5.");
    expect(describeModelError(callError(429), { provider: 'openai-compatible', id: 'm' })).toBe('OpenAI-compatible is limiting requests for this key. Try again later.');
    expect(describeModelError(callError(503), { provider: 'google', id: 'm' })).toBe('Google had a problem (503). Try again later.');
    expect(describeModelError(new Error('Cannot connect to API: connect ECONNREFUSED\n  at …'), anthropic)).toBe('The call to Anthropic failed: Cannot connect to API: connect ECONNREFUSED');
  });
});
