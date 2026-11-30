// Inside a repo folder git owns the files (contracts/github.md, "Repo mounts"): Otterflo's file
// tools that write refuse a path there, with a message pointing to the agent's checkout.
// Framework-free.
import { ToolError } from '../../mcp/lib/paths.js';
import type { WorkspaceFiles } from '../../mcp/lib/workspace-files.js';

/** Why a write to `path` is refused, or null when it may go on. */
export type RepoRefusal = (path: string) => Promise<string | null>;

/**
 * The same files, with `write_file` and `restore_version` refused inside repo folders. Reading
 * is left alone: storage holds nothing there, so a read says there is nothing.
 */
export function guardRepoFolders<T extends WorkspaceFiles>(files: T, refusal: RepoRefusal): T {
  const write = files.writeFile.bind(files);
  const restore = files.restoreVersion.bind(files);
  const check = async (path: string) => {
    const refused = await refusal(path);
    if (refused) throw new ToolError(refused);
  };
  files.writeFile = async (input) => {
    await check(input.path);
    return write(input);
  };
  files.restoreVersion = async (input) => {
    await check(input.path);
    return restore(input);
  };
  return files;
}
