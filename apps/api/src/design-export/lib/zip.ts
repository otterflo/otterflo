// Several exported images as one zip (fflate). Images are compressed already, so they are stored.
// Framework-free.
import { zipSync } from 'fflate';

export function zipFiles(files: Array<{ name: string; bytes: Buffer }>): Buffer {
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (const file of files) entries[file.name] = [new Uint8Array(file.bytes.buffer, file.bytes.byteOffset, file.bytes.length), { level: 0 }];
  return Buffer.from(zipSync(entries));
}
