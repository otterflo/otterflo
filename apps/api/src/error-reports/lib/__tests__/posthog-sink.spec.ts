import { describe, expect, it, vi } from 'vitest';
import { createPosthogSink, loadPosthog, type PosthogModules } from '../posthog-sink.js';

/** A stand-in for posthog-node's client: records every call, sends nothing. */
function fakeModules() {
  const made: Array<{ token: string; options: Record<string, unknown>; client: FakeClient }> = [];
  class FakeClient {
    captureException = vi.fn();
    capture = vi.fn();
    shutdown = vi.fn(async () => undefined);
    constructor(token: string, options: Record<string, unknown>) {
      made.push({ token, options, client: this });
    }
  }
  const modules: PosthogModules = {
    PostHog: FakeClient as never,
    browserExceptionList: vi.fn((error: Error, mechanism) => ({ $exception_list: [{ type: error.name, value: error.message, mechanism }] })),
  };
  return { made, modules };
}

describe('createPosthogSink', () => {
  it('makes one client with no GeoIP, no autocapture and memory only, and sends personless reports without a person', async () => {
    const { made, modules } = fakeModules();
    const sink = await createPosthogSink({ token: 'phc_FAKE', host: 'https://eu.i.posthog.com', secrets: [] }, async () => modules);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({
      token: 'phc_FAKE',
      options: { host: 'https://eu.i.posthog.com', disableGeoip: true, enableExceptionAutocapture: false, persistence: 'memory' },
    });

    const error = new Error('boom');
    sink.server(error, { distinctId: 'user_alex', properties: { kind: 'unhandled' } });
    sink.server(error, { distinctId: null, properties: { kind: 'unhandled' } });
    const client = made[0]!.client;
    expect(client.captureException).toHaveBeenNthCalledWith(1, error, { distinctId: 'user_alex', properties: { kind: 'unhandled', $process_person_profile: false } });
    expect(client.captureException).toHaveBeenNthCalledWith(2, error, { properties: { kind: 'unhandled', $process_person_profile: false } });
  });

  it("sends a browser's error as an exception with the browser's frames", async () => {
    const { made, modules } = fakeModules();
    const sink = await createPosthogSink({ token: 'phc_FAKE', host: 'https://us.i.posthog.com', secrets: [] }, async () => modules);
    const error = Object.assign(new Error('x'), { name: 'TypeError' });
    sink.browser(error, { distinctId: 'user_sam', properties: { service: 'web' }, handled: false, mechanism: 'onerror' });
    expect(made[0]!.client.capture).toHaveBeenCalledWith({
      event: '$exception',
      distinctId: 'user_sam',
      properties: {
        service: 'web',
        $process_person_profile: false,
        $exception_list: [{ type: 'TypeError', value: 'x', mechanism: { handled: false, type: 'onerror' } }],
      },
      _originatedFromCaptureException: true,
    });
  });

  it("scrubs every string of an event once more just before it leaves (beforeSend)", async () => {
    const { made, modules } = fakeModules();
    await createPosthogSink({ token: 'phc_FAKE', host: 'https://us.i.posthog.com', secrets: ['env-secret-FAKE-0001'] }, async () => modules);
    const beforeSend = made[0]!.options.beforeSend as (event: unknown) => { properties: unknown };
    const event = beforeSend({
      event: '$exception',
      properties: { $exception_list: [{ stacktrace: { frames: [{ context_line: 'const key = "ghs_FAKEfake0123456789abcdefABCDEF0123"; // env-secret-FAKE-0001' }] } }] },
    });
    expect(JSON.stringify(event)).not.toContain('ghs_FAKEfake0123456789abcdefABCDEF0123');
    expect(JSON.stringify(event)).not.toContain('env-secret-FAKE-0001');
    expect(beforeSend(null)).toBeNull();
  });

  it('flushes on shutdown within the time given', async () => {
    const { made, modules } = fakeModules();
    const sink = await createPosthogSink({ token: 'phc_FAKE', host: 'https://us.i.posthog.com', secrets: [] }, async () => modules);
    await sink.shutdown(5_000);
    expect(made[0]!.client.shutdown).toHaveBeenCalledWith(5_000);
  });
});

describe('loadPosthog', () => {
  it("reads a browser's stack as the browser wrote it, Chrome's and Firefox's", async () => {
    // Loads the libraries and builds frames only: no client is made, nothing is sent.
    const { browserExceptionList } = await loadPosthog();
    const chrome = Object.assign(new Error("Cannot read properties of undefined (reading 'id')"), {
      name: 'TypeError',
      stack: "TypeError: Cannot read properties of undefined (reading 'id')\n    at FileRow (https://app.otterflo.example/assets/index-Bx1.js:12:345)\n    at renderWithHooks (https://app.otterflo.example/assets/vendor-Cy2.js:1:2)",
    });
    const firefox = Object.assign(new Error('x is undefined'), { name: 'TypeError', stack: 'FileRow@https://app.otterflo.example/assets/index-Bx1.js:12:345\n' });
    for (const error of [chrome, firefox]) {
      const list = browserExceptionList(error, { handled: false, type: 'onerror' }).$exception_list as Array<{ type: string; mechanism: unknown; stacktrace: { frames: Array<Record<string, unknown>> } }>;
      expect(list[0]!.type).toBe('TypeError');
      expect(list[0]!.mechanism).toMatchObject({ handled: false, type: 'onerror' });
      expect(list[0]!.stacktrace.frames.some((frame) => frame.platform === 'web:javascript' && frame.filename === 'https://app.otterflo.example/assets/index-Bx1.js' && frame.lineno === 12)).toBe(true);
    }
  });
});
