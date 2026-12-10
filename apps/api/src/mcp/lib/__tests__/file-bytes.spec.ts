import { describe, expect, it } from 'vitest';
import { base64MediaType, decodeBase64, MAX_BASE64_BYTES, sizeWords, writeContentProblem } from '../file-bytes.js';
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
