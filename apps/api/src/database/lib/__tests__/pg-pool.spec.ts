import { EventEmitter } from 'node:events';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { guardPool, isPoolTimeout } from '../pg-pool.js';

describe('guardPool', () => {
  it('listens for errors on the pool and on every client for its whole life', () => {
    const pool = new EventEmitter();
    const logged: string[] = [];
    guardPool(pool as unknown as Pool, (message) => logged.push(message));

    // An idle connection the server ended: the pool's error event, which Node would throw unheard.
    expect(() => pool.emit('error', new Error('terminating connection due to administrator command'))).not.toThrow();
    // A client checked out (pg-pool stops listening then): its own error event.
    const client = new EventEmitter();
    pool.emit('connect', client);
    expect(() => client.emit('error', new Error('Connection terminated unexpectedly'))).not.toThrow();
    expect(logged).toHaveLength(2);
    expect(logged[1]).toContain('Connection terminated unexpectedly');
  });
});

describe('isPoolTimeout', () => {
  it("knows pg-pool's acquire timeout and nothing else", () => {
    expect(isPoolTimeout(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(isPoolTimeout(new Error('Connection terminated unexpectedly'))).toBe(false);
    expect(isPoolTimeout(null)).toBe(false);
  });
});
