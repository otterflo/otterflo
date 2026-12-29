import { LEFT_BEHIND } from "./places";

/*
 * What someone drops on the import window: a .zip, or a folder with everything in it, read through the
 * browser's own entries. No folder is handed over as files by itself.
 */

export interface DroppedFile {
  /** With the folders it is in: `Launch email/SKILL.md`. */
  path: string;
  file: File;
}

/** What `webkitGetAsEntry` gives, as far as this reads it. */
export interface DroppedEntry {
  isDirectory: boolean;
  name: string;
  file?(done: (file: File) => void, failed: (error: unknown) => void): void;
  createReader?(): { readEntries(done: (entries: DroppedEntry[]) => void, failed: (error: unknown) => void): void };
}

export interface DropLike {
  files: ArrayLike<File>;
  items?: ArrayLike<{ kind: string; webkitGetAsEntry?(): unknown }>;
}

/** Past this it isn't a skill's folder, and reading on would only take long. */
const MOST = 5000;

/**
 * Every file in a drop. Call it in the drop itself: the browser forgets what was dropped once the event is
 * over, so the first look at it can't wait. Fails with words for people when there is far too much in it.
 */
export async function readDrop(data: DropLike): Promise<DroppedFile[]> {
  const entries = Array.from(data.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.() as DroppedEntry | null | undefined);
  if (!entries.length || entries.some((entry) => !entry)) return Array.from(data.files).map((file) => ({ path: file.name, file }));

  const found: DroppedFile[] = [];
  const walk = async (entry: DroppedEntry, folder: string): Promise<void> => {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (LEFT_BEHIND.test(path)) return;
    if (!entry.isDirectory) {
      found.push({ path, file: await new Promise<File>((done, failed) => entry.file!(done, failed)) });
      if (found.length > MOST) throw new Error("There are too many files in that folder. Drop the one with the SKILL.md.");
      return;
    }
    const reader = entry.createReader!();
    // It answers with some of them at a time, and with none at the end.
    for (;;) {
      const some = await new Promise<DroppedEntry[]>((done, failed) => reader.readEntries(done, failed));
      if (!some.length) return;
      for (const each of some) await walk(each, path);
    }
  };
  for (const entry of entries) await walk(entry!, "");
  return found;
}
