import { describe, expect, it } from 'vitest';
import { base64MediaType, base64Problem, decodeBase64, isUtf8Text, MAX_BASE64_BYTES, sizeWords, TransferLimit, writeContentProblem } from '../file-bytes.js';
import { ToolError } from '../paths.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
// An .xlsx is a zip: its first bytes say zip, its name says which Office file.
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

describe('files as base64 (contracts/agent-runs.md, "Files as base64")', () => {
  it('decodes standard base64, with or without line breaks', () => {
    expect(decodeBase64(PNG.toString('base64'))).toEqual(PNG);
    expect(decodeBase64(`${PNG.toString('base64').slice(0, 8)}\n${PNG.toString('base64').slice(8)}`)).toEqual(PNG);
    expect(decodeBase64('')).toEqual(Buffer.alloc(0));
  });

  it("says plainly what's wrong with what isn't base64", () => {
    for (const bad of ['not base64!', 'abc', 'ab=c', '====']) {
      expect(() => decodeBase64(bad)).toThrow(ToolError);
      expect(() => decodeBase64(bad)).toThrow('contentBase64 is not valid base64');
    }
  });

  it('refuses a file over 25 MB by its length, before decoding it', () => {
    const over = 'A'.repeat((Math.ceil((MAX_BASE64_BYTES + 3) / 3)) * 4);
    expect(() => decodeBase64(over)).toThrow(`The file is ${sizeWords(MAX_BASE64_BYTES + 3)}; write_file takes files up to 25 MB.`);
    expect(decodeBase64('A'.repeat((MAX_BASE64_BYTES / 3) * 4 - ((MAX_BASE64_BYTES / 3) * 4) % 4)).length).toBeLessThanOrEqual(MAX_BASE64_BYTES);
  });

  it('checks base64 without copying it: its characters, its padding and its size, for the pre-check', () => {
    expect(base64Problem(PNG.toString('base64'))).toBeNull();
    expect(base64Problem('eA==\n')).toBeNull();
    expect(base64Problem('eA=a')).toMatch(/not valid base64/);
    expect(base64Problem('e===')).toMatch(/not valid base64/);
    expect(base64Problem('eA-_')).toMatch(/not valid base64/);
    expect(writeContentProblem({ contentBase64: 'not base64!' })).toMatch(/not valid base64/);
    expect(writeContentProblem({ contentBase64: 'A'.repeat(Math.ceil((MAX_BASE64_BYTES + 3) / 3) * 4) })).toBe(`The file is ${sizeWords(MAX_BASE64_BYTES + 3)}; write_file takes files up to 25 MB.`);
  });

  it('tells text from other bytes: UTF-8 with no NUL', () => {
    expect(isUtf8Text(Buffer.from('month,total\nJan,3\nCafé ☕\n'))).toBe(true);
    expect(isUtf8Text(Buffer.alloc(0))).toBe(true);
    expect(isUtf8Text(PNG)).toBe(false);
    expect(isUtf8Text(Buffer.from('a\u0000b'))).toBe(false);
    expect(isUtf8Text(Buffer.from([0xc3, 0x28]))).toBe(false);
  });

  it('runs two transfers a key and eight a process at once, and refuses the next at once, saying why', async () => {
    const limit = new TransferLimit(2, 3);
    const held: Array<() => void> = [];
    const work = () => new Promise<void>((resolve) => held.push(resolve));
    const first = limit.run('run-1', work);
    const second = limit.run('run-1', work);
    await expect(limit.run('run-1', work)).rejects.toThrow('2 files are being copied as base64 for this run already. Wait for one to finish, then try again.');
    const other = limit.run('run-2', work);
    await expect(limit.run('run-3', work)).rejects.toThrow('Otterflo is copying as many files as base64 as it can right now. Try again in a moment.');
    // A slot comes back when its transfer ends, failed or not.
    held.shift()!();
    await first;
    const third = limit.run('run-1', async () => 'done');
    await expect(third).resolves.toBe('done');
    await expect(limit.run('run-2', async () => Promise.reject(new Error('storage down')))).rejects.toThrow('storage down');
    for (const release of held) release();
    await Promise.all([second, other]);
    await expect(limit.run('run-1', async () => 1)).resolves.toBe(1);
  });

  it('takes exactly one of content and contentBase64', () => {
    expect(writeContentProblem({ content: 'x' })).toBeNull();
    expect(writeContentProblem({ contentBase64: 'eA==' })).toBeNull();
    expect(writeContentProblem({ content: '', contentBase64: '' })).toBe('Send the file as content (text) or contentBase64 (binary), not both.');
    expect(writeContentProblem({})).toBe('Send the file as content (UTF-8 text) or contentBase64 (base64, for a binary file).');
  });

  it("types a binary file by its first bytes, then its name", () => {
    expect(base64MediaType('chart.bin', PNG)).toBe('image/png');
    expect(base64MediaType('report', Buffer.from('%PDF-1.7'))).toBe('application/pdf');
    expect(base64MediaType('sales.xlsx', ZIP)).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(base64MediaType('notes.docx', ZIP)).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(base64MediaType('deck.pptx', ZIP)).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    expect(base64MediaType('chart.svg', Buffer.from('<svg/>'))).toBe('image/svg+xml');
    expect(base64MediaType('data.csv', Buffer.from('a,b'))).toBe('text/csv; charset=utf-8');
    expect(base64MediaType('notes.txt', Buffer.from('hi'))).toBe('text/plain; charset=utf-8');
    expect(base64MediaType('model.weights', Buffer.from([1, 2, 3]))).toBe('application/octet-stream');
    expect(base64MediaType('README', Buffer.from([1, 2, 3]))).toBe('application/octet-stream');
  });
});
