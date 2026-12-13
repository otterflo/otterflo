// A new CAD model's or circuit board's first files (contracts/design.md, "Kinds"). Each kind's
// package says what they are, `starterFiles(name)` from @otterflo/cad/starter and
// @otterflo/pcb/starter; the API only writes them. It never runs a model or a circuit: that
// happens in the browser's sandbox and in a run's sandbox, through the kind's CLI. Framework-free.
import { starterFiles as cadStarterFiles } from '@otterflo/cad/starter';
import { MANIFEST_FILE } from '@otterflo/design';
import { starterFiles as pcbStarterFiles } from '@otterflo/pcb/starter';

export type DesignKindId = 'cad' | 'pcb';

/** What the API needs of a kind's package to make a new design of that kind. */
export interface KindStarter {
  /** The file an agent starts from: model.js, circuit.js. */
  main: string;
  /** The kind's CLI, for the next step an agent is told. */
  cli: string;
  /** The new design's files by name, design.json included or not (the API writes its own). */
  starterFiles(name: string): Record<string, string>;
}

export const KIND_STARTERS: Readonly<Record<DesignKindId, KindStarter>> = {
  cad: { main: 'model.js', cli: 'otterflo-cad', starterFiles: cadStarterFiles },
  pcb: { main: 'circuit.js', cli: 'otterflo-pcb', starterFiles: pcbStarterFiles },
};

/** A starter file's name as the API writes it: one name at the design's top, never design.json (the API writes its own). */
export function isStarterFileName(name: string): boolean {
  return name.length > 0 && name.length <= 255 && !name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..' && name.toLowerCase() !== MANIFEST_FILE;
}

/** A starter file's media type, by its ending. */
export function starterMediaType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.md')) return 'text/markdown; charset=utf-8';
  return 'text/plain; charset=utf-8';
}

/** The files a new design of `kind` starts with, design.json left out, in name order. */
export function starterFilesFor(kind: DesignKindId, name: string, starters: Readonly<Record<DesignKindId, KindStarter>> = KIND_STARTERS): Array<[string, string]> {
  return Object.entries(starters[kind].starterFiles(name))
    .filter(([file, text]) => isStarterFileName(file) && typeof text === 'string')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** What an agent does next with a new design of `kind` (design_create's `next`, and AGENTS.md's lines). */
export function kindNextStep(kind: DesignKindId, path: string): string {
  return kind === 'cad'
    ? `Edit ${path}/model.js and params.json with write_file, then run \`otterflo-cad build "${path}" --render iso\` in your sandbox and look at the images.`
    : `Edit ${path}/circuit.js, place parts in layout.json with write_file, then run \`otterflo-pcb build "${path}" --route --render board\` in your sandbox and fix every error it prints.`;
}
