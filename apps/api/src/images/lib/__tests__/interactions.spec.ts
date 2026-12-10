import { describe, expect, it } from 'vitest';
import { API_REVISION, BLOCKED_CODES, describeImageRefusal, GOOGLE_API_ROOT, imageRequest, readImageAnswer, usageOf } from '../interactions.js';

describe("an image call on Google's Interactions API", () => {
  it('posts the references first, then the prompt, for a PNG of the size asked, keeping nothing on Google', () => {
    const request = imageRequest(
      { model: 'gemini-nano-banana-3', baseUrl: `${GOOGLE_API_ROOT}/`, apiKey: 'test-google-key' },
      { prompt: 'An otter mascot waving, flat colors', references: [{ mimeType: 'image/jpeg', data: 'AAAA' }], size: '2K', aspect: '16:9', thinking: 'minimal' },
    );
    expect(request.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    expect(request.headers).toEqual({ 'content-type': 'application/json', accept: 'application/json', 'api-revision': API_REVISION, 'x-goog-api-key': 'test-google-key' });
    expect(JSON.parse(request.body)).toEqual({
      model: 'gemini-nano-banana-3',
      input: [
        { type: 'image', mime_type: 'image/jpeg', data: 'AAAA' },
        { type: 'text', text: 'An otter mascot waving, flat colors' },
      ],
      response_format: { type: 'image', mime_type: 'image/png', image_size: '2K', aspect_ratio: '16:9' },
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
  });

  it("sends no aspect, no thinking and no tools when there are none, and goes to the cloud gateway's Google address with its token", () => {
    const request = imageRequest({ model: 'gemini-nano-banana-2.1', baseUrl: 'https://cloud.otterflo.example/models/google', apiKey: 'ofcm_token' }, { prompt: 'A lighthouse', references: [], size: '1K' });
    expect(request.url).toBe('https://cloud.otterflo.example/models/google/v1beta/interactions');
    expect(request.headers['x-goog-api-key']).toBe('ofcm_token');
    const body = JSON.parse(request.body) as Record<string, unknown>;
    expect(body).toEqual({ model: 'gemini-nano-banana-2.1', input: [{ type: 'text', text: 'A lighthouse' }], response_format: { type: 'image', mime_type: 'image/png', image_size: '1K' }, store: false });
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('previous_interaction_id');
  });

  it("reads an answer's last image, its words, and what it used", () => {
    const answer = readImageAnswer({
      id: 'int_1',
      status: 'completed',
      steps: [
        { type: 'thought', content: [{ type: 'image', mime_type: 'image/png', data: 'THOUGHT' }] },
        {
          type: 'model_output',
          status: 'done',
          content: [
            { type: 'text', text: ' Here it is. ' },
            { type: 'image', mime_type: 'image/png', data: 'FIRST' },
            { type: 'image', mime_type: 'image/png', data: 'LAST' },
          ],
        },
      ],
      usage: { total_input_tokens: 120, total_output_tokens: 1150, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 30 }], total_thought_tokens: 200 },
    });
    expect(answer.status).toBe('completed');
    // A thought's image is the model's own draft, never the answer.
    expect(answer.images.map((image) => image.data)).toEqual(['FIRST', 'LAST']);
    expect(answer.text).toBe('Here it is.');
    expect(answer.usage).toEqual({ inputTokens: 120, imageTokens: 1120, textTokens: 30 + 200 });
  });

  it('has no usage when the answer says none it can be charged by', () => {
    expect(usageOf(undefined)).toBeNull();
    expect(usageOf({ total_input_tokens: 5 })).toBeNull();
    expect(usageOf({ total_input_tokens: 5, total_output_tokens: 1120 })).toEqual({ inputTokens: 5, imageTokens: 0, textTokens: 1120 });
    expect(readImageAnswer({ steps: [] })).toEqual({ status: null, images: [], text: '', usage: null });
    expect(readImageAnswer('not json')).toEqual({ status: null, images: [], text: '', usage: null });
  });
});

describe("a refused image call, in plain words", () => {
  const body = (code: string, message: string) => JSON.stringify({ error: { code, message } });

  it("says a safety or policy block as Google's, never tried on another model", () => {
    for (const code of ['safety', 'image_safety', 'prohibited_content', 'image_recitation']) expect(BLOCKED_CODES.has(code)).toBe(true);
    const blocked = describeImageRefusal('Google', 'gemini-nano-banana-3', 400, body('image_safety', 'Safety violations blocked image generation.\nMore.'));
    expect(blocked).toEqual({
      kind: 'blocked',
      code: 'image_safety',
      message: 'Google declined to make this image: Safety violations blocked image generation. Change the prompt or the reference images, then try again. Nothing was charged.',
    });
    expect(describeImageRefusal('Google', 'm', 400, body('no_image', 'The model was unable to generate an image.')).kind).toBe('no_image');
  });

  it("tries the next model when one is overloaded, limited or not served", () => {
    expect(describeImageRefusal('Google', 'gemini-nano-banana-3', 503, body('service_unavailable', 'Overloaded.')).kind).toBe('busy');
    expect(describeImageRefusal('Google', 'gemini-nano-banana-3', 429, '').message).toBe('Google is busy (429). Try again in a minute.');
    expect(describeImageRefusal('Google', 'gemini-nano-banana-3', 404, body('model_not_found', 'No such model.'))).toMatchObject({ kind: 'busy', message: "Google doesn't serve gemini-nano-banana-3: No such model." });
  });

  it("says a refused key plainly, and Otterflo Cloud's own refusals in the cloud's words", () => {
    expect(describeImageRefusal('Google', 'm', 401, '')).toMatchObject({ kind: 'key', message: 'Google refused the key this workspace uses for images. An owner or admin can check it in Settings › Models.' });
    expect(describeImageRefusal('Google', 'm', 402, body('payment_required', 'Prepay credit depleted.')).message).toContain('prepaid credit');
    const words = "This month's included AI is used up. It resets on Jan 1, or add your own model key in Settings › Models.";
    expect(describeImageRefusal('Otterflo Cloud', 'm', 403, body('plan_limit', words))).toEqual({ kind: 'key', code: 'plan_limit', message: words });
    expect(describeImageRefusal('Google', 'm', 400, body('invalid_request', 'Bad aspect.'))).toEqual({ kind: 'other', code: 'invalid_request', message: 'The call to Google failed: Bad aspect.' });
  });
});
