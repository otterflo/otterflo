import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { type MeStreamEvent, streamMeEvents } from '../me-events.stream.js';

function fakes(lastEventId?: string) {
  const written: string[] = [];
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, {
    statusCode: 0,
    headers: {} as Record<string, string>,
    ended: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    flushHeaders() {},
    write(chunk: string) {
      written.push(chunk);
      return true;
    },
    end() {
      this.ended = true;
    },
  });
  const req = { header: (name: string) => (name.toLowerCase() === 'last-event-id' ? lastEventId : undefined) };
  let listener: ((event: MeStreamEvent) => void) | null = null;
  let unsubscribed = false;
  const subscribe = (fn: (event: MeStreamEvent) => void) => {
    listener = fn;
    return () => {
      unsubscribed = true;
    };
  };
  return { req: req as unknown as Request, res: res as unknown as Response & typeof res, written, subscribe, emit: (event: MeStreamEvent) => listener?.(event), unsubscribed: () => unsubscribed };
}

const missed = async () => [{ type: 'agent-files', data: { workspaceId: 'ws1', generation: 5, reasons: ['missed'] } }];

describe('streamMeEvents', () => {
  it('starts with the last event number and no event, then sends live events', async () => {
    const f = fakes();
    await streamMeEvents({ req: f.req, res: f.res, subscribe: f.subscribe, lastId: async () => 12, missed });
    expect(f.res.statusCode).toBe(200);
    expect(f.res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(f.written).toEqual([': connected\nretry: 5000\nid: 12\n\n']);
    f.emit({ id: 13, type: 'agent-files', data: { workspaceId: 'ws1', generation: 6, reasons: ['tool_rules'] } });
    expect(f.written[1]).toBe('id: 13\nevent: agent-files\ndata: {"workspaceId":"ws1","generation":6,"reasons":["tool_rules"]}\n\n');
    f.res.emit('close');
    expect(f.unsubscribed()).toBe(true);
    expect(f.res.ended).toBe(true);
  });

  it('tells a reconnect that missed events to rebuild, and one that missed nothing nothing', async () => {
    const behind = fakes('10');
    await streamMeEvents({ req: behind.req, res: behind.res, subscribe: behind.subscribe, lastId: async () => 12, missed });
    expect(behind.written[1]).toBe('id: 12\nevent: agent-files\ndata: {"workspaceId":"ws1","generation":5,"reasons":["missed"]}\n\n');

    const current = fakes('12');
    await streamMeEvents({ req: current.req, res: current.res, subscribe: current.subscribe, lastId: async () => 12, missed });
    expect(current.written).toHaveLength(1);
  });

  it("carries only the events a browser's stream asks for (?only=github)", async () => {
    const f = fakes();
    await streamMeEvents({ req: f.req, res: f.res, subscribe: f.subscribe, lastId: async () => 3, missed: async () => [], only: (type) => type.startsWith('github.') });
    f.emit({ id: 4, type: 'agent-files', data: { workspaceId: 'ws1', generation: 1, reasons: [] } });
    f.emit({ id: 5, type: 'github.changes.updated', data: { workspaceId: 'ws1', mountId: 'm1', branch: 'b', what: 'turn' } });
    expect(f.written).toEqual([': connected\nretry: 5000\nid: 3\n\n', 'id: 5\nevent: github.changes.updated\ndata: {"workspaceId":"ws1","mountId":"m1","branch":"b","what":"turn"}\n\n']);
    f.res.emit('close');
  });

  it('sends an event without a number without an id, so the client keeps the last one it has', async () => {
    const f = fakes();
    await streamMeEvents({ req: f.req, res: f.res, subscribe: f.subscribe, lastId: async () => 7, missed });
    f.emit({ id: null, type: 'chat.messages.updated', data: { workspaceId: 'ws1', chatId: 'c1' } });
    expect(f.written).toEqual([': connected\nretry: 5000\nid: 7\n\n', 'event: chat.messages.updated\ndata: {"workspaceId":"ws1","chatId":"c1"}\n\n']);
    f.res.emit('close');
  });

  it('keeps what arrives while it starts, and sends it after the first frame', async () => {
    const f = fakes();
    let release: (value: number) => void = () => undefined;
    const started = streamMeEvents({ req: f.req, res: f.res, subscribe: f.subscribe, lastId: () => new Promise<number>((resolve) => (release = resolve)), missed });
    f.emit({ id: 4, type: 'approval', data: { workspaceId: 'ws1', approvalId: 'a1' } });
    expect(f.written).toEqual([]);
    release(4);
    await started;
    expect(f.written).toEqual([': connected\nretry: 5000\nid: 4\n\n', 'id: 4\nevent: approval\ndata: {"workspaceId":"ws1","approvalId":"a1"}\n\n']);
    f.res.emit('close');
  });
});
