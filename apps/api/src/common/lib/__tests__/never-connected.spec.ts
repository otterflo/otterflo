import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { neverConnected } from '../never-connected.js';

const error = (facts: object, message = 'fetch failed') => Object.assign(new Error(message), facts);

describe('neverConnected', () => {
  it('knows a connection that was never made', () => {
    const cases: Array<[string, unknown]> = [
      ['refused', error({ code: 'ECONNREFUSED', syscall: 'connect' })],
      ['no route', error({ code: 'EHOSTUNREACH', syscall: 'connect' })],
      ['timed out while connecting', error({ code: 'ETIMEDOUT', syscall: 'connect' })],
      ['no such name', error({ code: 'ENOTFOUND', syscall: 'getaddrinfo' })],
      ['no such name, told by a lookup of ours', error({ code: 'ENOTFOUND' })],
      ['as fetch wraps it', error({ cause: error({ code: 'ECONNREFUSED', syscall: 'connect' }) })],
      ['fetch gave up connecting', error({ cause: error({ code: 'UND_ERR_CONNECT_TIMEOUT' }) })],
      ['every address of the name', error({ cause: new AggregateError([error({ code: 'ECONNREFUSED', syscall: 'connect' }), error({ code: 'ENETUNREACH', syscall: 'connect' })]) })],
      ['a certificate for another name', error({ cause: error({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }) })],
      ['a certificate that ran out', error({ code: 'CERT_HAS_EXPIRED' })],
    ];
    for (const [what, one] of cases) expect(neverConnected(one), what).toBe(true);
  });

  it('claims nothing about a connection that was made, or when it can’t tell', () => {
    const circular = error({});
    Object.assign(circular, { cause: circular });
    const cases: Array<[string, unknown]> = [
      ['cut off', error({ code: 'ECONNRESET', syscall: 'read' })],
      ['timed out while reading', error({ code: 'ETIMEDOUT', syscall: 'read' })],
      ['lost its route while reading', error({ code: 'EHOSTUNREACH', syscall: 'read' })],
      ['hung up', error({ cause: error({ code: 'UND_ERR_SOCKET' }, 'other side closed') })],
      ['no headers', error({ cause: error({ code: 'UND_ERR_HEADERS_TIMEOUT' }) })],
      ['our own timer', new DOMException('The operation was aborted due to timeout', 'TimeoutError')],
      ['one of several', new AggregateError([error({ code: 'ECONNREFUSED', syscall: 'connect' }), error({ code: 'ECONNRESET', syscall: 'read' })])],
      ['no reason', error({})],
      ['a loop', circular],
      ['nothing', null],
    ];
    for (const [what, one] of cases) expect(neverConnected(one), what).toBe(false);
  });

  it('reads what fetch really throws', async () => {
    const server = createServer((_req, res) => res.destroy());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const thrown = () => fetch(url, { method: 'POST', body: '{}' }).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(neverConnected(await thrown())).toBe(false);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    expect(neverConnected(await thrown())).toBe(true);
  });
});
