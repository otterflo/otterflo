import { describe, expect, it } from 'vitest';
import { filesOf, fromChatsFolderNames, isMyFilesPath, isReservedRootName, personRootName } from '../my-files.js';

describe('Private (was My files)', () => {
  it('keeps its names, old and new, from team folders, in any case', () => {
    expect(isReservedRootName('Private')).toBe(true);
    expect(isReservedRootName(' PRIVATE ')).toBe(true);
    expect(isReservedRootName('Private notes')).toBe(false);
    expect(isReservedRootName('favorites')).toBe(true);
    // Compared as the storage service compares names (common/lib/name-key.ts).
    expect(isReservedRootName('SHARED WITH YOU')).toBe(true);
    expect(isMyFilesPath('/my FILES/plan.md')).toBe(true);
    expect(isReservedRootName(' Shared With You ')).toBe(true);
    expect(isReservedRootName('Favorites 2')).toBe(false);
    expect(isReservedRootName('skills')).toBe(true);
    expect(isReservedRootName('My files')).toBe(true);
    expect(isReservedRootName(' my FILES ')).toBe(true);
    expect(isReservedRootName('From chats')).toBe(true);
    expect(isReservedRootName('My files 2')).toBe(false);
  });

  it('is named Private, unless a team folder took that name before it was kept', () => {
    expect(personRootName(false)).toBe('Private');
    expect(personRootName(true)).toBe('My files');
  });

  it('knows its paths, by either name', () => {
    expect(isMyFilesPath('/Private/notes.md')).toBe(true);
    expect(isMyFilesPath('/private')).toBe(true);
    expect(isMyFilesPath('/General/Private/notes.md')).toBe(false);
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
