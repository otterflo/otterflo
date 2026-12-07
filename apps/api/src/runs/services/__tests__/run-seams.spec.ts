import { describe, expect, it, vi } from 'vitest';
import { RunCascades } from '../run-cascades.js';
import { RunEventListeners } from '../run-event-listeners.js';
import { RunFields } from '../run-fields.js';
import { RunSweeps } from '../run-sweeps.js';
import { WaitingRuns } from '../waiting-runs.js';

const run = { id: '3f8e1c2a-0000-4000-8000-000000000001' } as never;
const by = { userId: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', name: 'Alex Morgan' };

describe('the seams other modules fill (contracts/agent-swarms.md)', () => {
  it('do nothing until a module sets them', async () => {
    expect(await new RunCascades().stopped(run, by, 'stopped')).toBe(0);
    expect(await new RunFields().for([run], { userId: by.userId })).toEqual(new Map());
    expect(await new WaitingRuns().wake('r1', { messageId: 'm1', from: 'Alex Morgan', text: 'How is it going?' })).toBe(false);
    await new RunSweeps().run();
  });

  it('call what a module set', async () => {
    const cascades = new RunCascades();
    cascades.set(async () => 3);
    expect(await cascades.stopped(run, by, 'stopped')).toBe(3);
    const waiting = new WaitingRuns();
    waiting.set(async (runId, message) => runId === 'r1' && message.text === 'Hi');
    expect(await waiting.wake('r1', { messageId: 'm1', from: 'Alex Morgan', text: 'Hi' })).toBe(true);
  });

  it('run every sweep, even after one fails', async () => {
    const sweeps = new RunSweeps();
    const second = vi.fn(async () => undefined);
    sweeps.add('first', async () => {
      throw new Error('Redis is down');
    });
    sweeps.add('second', second);
    await sweeps.run();
    expect(second).toHaveBeenCalledOnce();
  });

  it('tell listeners of the event types they asked for, never holding the events up', async () => {
    const listeners = new RunEventListeners();
    const heard: string[] = [];
    listeners.add(['run.started'], async (event) => {
      heard.push(event.type);
    });
    listeners.add(['run.started'], async () => {
      throw new Error('A listener failed.');
    });
    listeners.stored({ runId: 'r1', seq: 1, type: 'message.delta', data: {} });
    listeners.stored({ runId: 'r1', seq: 2, type: 'run.started', data: {} });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heard).toEqual(['run.started']);
  });
});
