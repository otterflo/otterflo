import { afterAll, describe, expect, it } from 'vitest';
import { minimalPdf } from '../../lib/__tests__/fixtures.js';
import { DocumentError } from '../../lib/formats.js';
import { DocumentWorkers } from '../document-workers.service.js';

const message = (promise: Promise<unknown>) => promise.then(() => '', (error: unknown) => (error instanceof DocumentError ? error.message : `not a DocumentError: ${String(error)}`));

describe('document workers', () => {
  const workers: DocumentWorkers[] = [];
  const make = (limits: Parameters<DocumentWorkers['withLimits']>[0] = {}) => {
    const made = new DocumentWorkers().withLimits(limits);
    workers.push(made);
    return made;
  };
  afterAll(() => workers.forEach((made) => made.onModuleDestroy()));

  it('reads a document in a thread of its own, and leaves the caller its bytes', async () => {
    const bytes = minimalPdf([['Board notes', 'Approve the budget']]);
    const shared = Buffer.concat([Buffer.from(bytes)]);
    const answer = await make().read({ format: 'pdf', bytes: shared, name: 'notes.pdf' });
    expect(answer.text).toBe('## Page 1\n\nBoard notes\nApprove the budget');
    // A pooled Buffer is copied before it moves, so the caller's view still reads.
    expect(shared.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  }, 30_000);

  it("passes a document's own problems on as they are", async () => {
    expect(await message(make().read({ format: 'docx', bytes: new TextEncoder().encode('not a zip'), name: 'a.docx' }))).toBe("This file isn't a .docx file: it isn't a zip archive.");
  }, 30_000);

  it('stops a thread that runs past its deadline', async () => {
    const started = Date.now();
    expect(await message(make({ timeoutMs: 1_000 }).run({ op: 'spin' }, 'tool'))).toBe('Reading or making this document took longer than 1 second, so it was stopped.');
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 30_000);

  it('stops a thread that runs out of its heap, and only that thread', async () => {
    const limited = make({ heapMb: 64 });
    expect(await message(limited.run({ op: 'hog' }, 'tool'))).toBe('Reading or making this document took more than 64 MiB of memory, so it was stopped.');
    expect((await limited.read({ format: 'pdf', bytes: minimalPdf([['Still here']]), name: 'a.pdf' })).text).toContain('Still here');
  }, 60_000);

  it('runs a set number at once; tool calls go first, and give up when they wait too long', async () => {
    const one = make({ workers: 1, timeoutMs: 2_000, queueWaitMs: 500 });
    const order: string[] = [];
    const busy = one.run({ op: 'spin' }, 'tool').catch(() => order.push('spin'));
    const indexing = one.read({ format: 'pdf', bytes: minimalPdf([['Index me']]), name: 'a.pdf', mode: 'index' }, 'index').then(() => order.push('index'));
    // Waits behind the spinning job for longer than it may: busy.
    expect(await message(one.read({ format: 'pdf', bytes: minimalPdf([['Tool']]), name: 'b.pdf' }))).toBe('Documents are busy on this server right now. Try again in a moment.');
    await Promise.all([busy, indexing]);
    expect(order).toEqual(['spin', 'index']);

    const two = make({ workers: 1, timeoutMs: 1_500, queueWaitMs: 10_000 });
    const seen: string[] = [];
    const first = two.run({ op: 'spin' }, 'tool').catch(() => seen.push('spin'));
    const background = two.read({ format: 'pdf', bytes: minimalPdf([['A']]), name: 'a.pdf', mode: 'index' }, 'index').then(() => seen.push('index'));
    const tool = two.read({ format: 'pdf', bytes: minimalPdf([['B']]), name: 'b.pdf' }, 'tool').then(() => seen.push('tool'));
    await Promise.all([first, background, tool]);
    expect(seen).toEqual(['spin', 'tool', 'index']);
  }, 60_000);

  it('refuses new work once the module is shutting down', async () => {
    const closing = make();
    closing.onModuleDestroy();
    expect(await message(closing.read({ format: 'pdf', bytes: minimalPdf([['x']]), name: 'a.pdf' }))).toBe('The server is shutting down.');
  });
});
