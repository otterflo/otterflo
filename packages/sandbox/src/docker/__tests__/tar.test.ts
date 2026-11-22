import { describe, expect, it } from 'vitest';
import { createTar, readTar } from '../tar.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);

describe('tar', () => {
  it('round-trips files and folders with their modes', () => {
    const archive = createTar([
      { path: 'workspace/docs', type: 'directory' },
      { path: 'workspace/docs/plan.md', content: bytes('# Plan\n'), mode: 0o640, uid: 1000, gid: 1000 },
      { path: '/etc/otterflo/opencode.json', content: bytes('{}') },
    ]);
    expect(archive.length % 512).toBe(0);
    const entries = readTar(archive);
    expect(entries.map((entry) => [entry.path, entry.type])).toEqual([
      ['workspace/docs', 'directory'],
      ['workspace/docs/plan.md', 'file'],
      ['etc/otterflo/opencode.json', 'file'],
    ]);
    expect(text(entries[1]!.content)).toBe('# Plan\n');
    expect(entries[1]!.mode).toBe(0o640);
  });

  it('writes the owner into the header', () => {
    const archive = createTar([{ path: 'a.txt', content: bytes('a'), uid: 0, gid: 1000 }]);
    expect(archive.subarray(108, 115).toString()).toBe('0000000');
    expect(parseInt(archive.subarray(116, 123).toString(), 8)).toBe(1000);
  });

  it('splits long paths into prefix and name', () => {
    const path = `${'deep/'.repeat(30)}file.txt`;
    const archive = createTar([{ path, content: bytes('x') }]);
    expect(archive.subarray(345, 350).toString()).toBe('deep/');
    expect(readTar(archive)[0]!.path).toBe(path);
  });

  it('uses PAX records for very long and non-ASCII paths', () => {
    const long = `${'x'.repeat(120)}/${'y'.repeat(120)}.md`;
    const accented = 'Équipe/Café notes – v2.md';
    const entries = readTar(
      createTar([
        { path: long, content: bytes('long') },
        { path: accented, content: bytes('accented') },
      ]),
    );
    expect(entries.map((entry) => entry.path)).toEqual([long, accented]);
    expect(entries.map((entry) => text(entry.content))).toEqual(['long', 'accented']);
  });

  it('handles PAX records whose length gains a digit', () => {
    // A record of 98 bytes plus two length digits is 100: three digits.
    const path = 'p'.repeat(300 - 1);
    expect(readTar(createTar([{ path, content: bytes('ok') }]))[0]!.path).toBe(path);
    for (let length = 90; length < 110; length++) {
      const name = 'a/'.repeat(1) + 'n'.repeat(length);
      expect(readTar(createTar([{ path: name, content: bytes('z') }]))[0]!.path).toBe(name);
    }
  });

  it('keeps contents that are not a whole number of blocks', () => {
    const content = new Uint8Array(1500).map((_, i) => i % 256);
    const [entry] = readTar(createTar([{ path: 'bin.dat', content }]));
    expect(entry!.size).toBe(1500);
    expect(Buffer.from(entry!.content).equals(Buffer.from(content))).toBe(true);
  });

  it('reads GNU long names and symlinks', () => {
    const name = 'n'.repeat(150);
    const longName = header('././@LongLink', 'L', name.length + 1);
    const data = block(Buffer.from(`${name}\0`));
    const file = header('short', '0', 2);
    const link = header('link', '2', 0, 'target.txt');
    const archive = Buffer.concat([longName, data, file, block(Buffer.from('hi')), link, Buffer.alloc(1024)]);
    const entries = readTar(archive);
    expect(entries[0]!.path).toBe(name);
    expect(text(entries[0]!.content)).toBe('hi');
    expect(entries[1]).toMatchObject({ path: 'link', type: 'symlink', linkTarget: 'target.txt' });
  });

  it('rejects a damaged header', () => {
    const archive = createTar([{ path: 'a.txt', content: bytes('a') }]);
    archive[0] = 'b'.charCodeAt(0);
    expect(() => readTar(archive)).toThrow(/damaged/);
  });
});

function header(name: string, type: string, size: number, linkname = ''): Buffer {
  const block = Buffer.alloc(512);
  block.write(name, 0);
  block.write('0000644\0', 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write('00000000000\0', 136);
  block.fill(0x20, 148, 156);
  block.write(type, 156);
  block.write(linkname, 157);
  block.write('ustar  \0', 257);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

function block(data: Buffer): Buffer {
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512);
  data.copy(padded);
  return padded;
}
