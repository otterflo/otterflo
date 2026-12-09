// Agents change memories only through remember (contracts/memory.md, "Agents and the files"), as
// they change instructions only through update_instructions: write_file, convert_document and
// restore_version refuse a memory file for them. Framework-free.
import { chatOfPath } from '../../chats/lib/chat-files.js';
import { isMyFilesName } from '../../my-files/lib/my-files.js';
import { isMemoryFileName } from './memory-scope.js';

/**
 * What the file tools say for a memory file at `path` (a team folder's top MEMORY.md, a person
 * root's top one, or one beside a project's project.md), or null for any other path.
 * `holdsProject(folder)` says whether a folder holds a project.md; it is asked only for a
 * MEMORY.md deeper than a team folder's top.
 */
export async function memoryFileRefusal(path: string, holdsProject: (folder: string) => Promise<boolean>): Promise<string | null> {
  const names = path.split('/').filter(Boolean);
  if (names.length < 2 || !isMemoryFileName(names.at(-1)!) || chatOfPath(path)) return null;
  const file = `/${names.join('/')}`;
  if (names.length === 2) {
    const place = isMyFilesName(names[0]!) ? 'you' : names[0]!;
    return refusal(file, place);
  }
  if (isMyFilesName(names[0]!)) return null;
  const folder = `/${names.slice(0, -1).join('/')}`;
  return (await holdsProject(folder)) ? refusal(file, names.at(-2)!) : null;
}

const refusal = (path: string, place: string) => `${path} is what Otterflo remembers for ${place}. Suggest a change with remember.`;

/**
 * What the file tools say for a project.md an agent would make beside a MEMORY.md (outside
 * Private and a chat's files), or null for any other path: the new project.md would turn that
 * MEMORY.md, written by whoever, into what Otterflo remembers for a project, which loads into its
 * runs and recall (security review 2026-12-08). Changing an existing project's project.md is fine.
 * `exists(path)` says whether a file is at a workspace path.
 */
export async function projectFileRefusal(path: string, exists: (path: string) => Promise<boolean>): Promise<string | null> {
  const names = path.split('/').filter(Boolean);
  if (names.length < 3 || names.at(-1)!.toLowerCase() !== 'project.md' || isMyFilesName(names[0]!) || chatOfPath(path)) return null;
  if (await exists(`/${names.join('/')}`)) return null;
  const folder = `/${names.slice(0, -1).join('/')}`;
  if (!(await exists(`${folder}/MEMORY.md`))) return null;
  return `${folder} holds a MEMORY.md, so a project.md there would make it what Otterflo remembers for a project. Make the project in Otterflo, or move that MEMORY.md out first.`;
}
