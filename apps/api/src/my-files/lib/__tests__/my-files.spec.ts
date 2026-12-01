import { describe, expect, it } from 'vitest';
import { filesOf, fromChatsFolderNames, isMyFilesPath, isReservedRootName } from '../my-files.js';

describe('My files', () => {
  it('keeps its names from team folders, in any case', () => {
    expect(isReservedRootName('My files')).toBe(true);
    expect(isReservedRootName(' my FILES ')).toBe(true);
    expect(isReservedRootName('From chats')).toBe(true);
    expect(isReservedRootName('My files 2')).toBe(false);
  });

  it('knows its paths', () => {
    expect(isMyFilesPath('/My files/notes.md')).toBe(true);
    expect(isMyFilesPath('/my files')).toBe(true);
    expect(isMyFilesPath('/General/My files/notes.md')).toBe(false);
    expect(isMyFilesPath('/My filesystem/x')).toBe(false);
  });

  it("names it for other readers by its person", () => {
    expect(filesOf('Alex Morgan')).toBe("Alex Morgan's files");
    expect(filesOf(' ')).toBe("Someone's files");
  });
});

describe('From chats folder names', () => {
  const at = (day: number) => new Date(Date.UTC(2026, 10, day));

  it("are the chats' titles, the oldest keeping its own and later ones numbered", () => {
    const names = fromChatsFolderNames([
      { chatId: 'c3', title: 'launch plan', createdAt: at(3) },
      { chatId: 'c1', title: 'Launch plan', createdAt: at(1) },
      { chatId: 'c2', title: 'Launch plan', createdAt: at(2) },
      { chatId: 'c4', title: null, createdAt: at(4) },
      { chatId: 'c5', title: 'Q4 / numbers\n', createdAt: at(5) },
    ]);
    expect(Object.fromEntries(names)).toEqual({
      c1: 'Launch plan',
      c2: 'Launch plan (2)',
      c3: 'launch plan (3)',
      c4: 'New chat',
      c5: 'Q4 numbers',
    });
  });
});
