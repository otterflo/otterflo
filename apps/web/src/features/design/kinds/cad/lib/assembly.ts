/*
 * The Components panel's tree. A part's name is a path: "Enclosure/Lid" is the part "Lid" in the
 * assembly "Enclosure", and assemblies nest ("Robot/Arm/Wrist"). Order follows the model's parts,
 * each assembly where its first part is.
 */

export type AssemblyPart = { kind: "part"; key: string; name: string; label: string };
export type AssemblyGroup = { kind: "assembly"; key: string; path: string; label: string; children: AssemblyNode[]; parts: string[] };
export type AssemblyNode = AssemblyPart | AssemblyGroup;

/** A part name's path: "Enclosure / Lid" → ["Enclosure", "Lid"]; empty pieces drop out. */
export function namePath(name: string): string[] {
  const pieces = name
    .split("/")
    .map((piece) => piece.trim())
    .filter(Boolean);
  return pieces.length ? pieces : [name];
}

/** The name a part shows: its last piece. */
export function partLabel(name: string): string {
  const path = namePath(name);
  return path[path.length - 1]!;
}

export function assemblyTree(names: readonly string[]): AssemblyNode[] {
  const root: AssemblyNode[] = [];
  const groups = new Map<string, AssemblyGroup>();
  for (const name of names) {
    const path = namePath(name);
    let siblings = root;
    const owners: AssemblyGroup[] = [];
    for (let depth = 0; depth < path.length - 1; depth++) {
      const groupPath = path.slice(0, depth + 1).join("/");
      let group = groups.get(groupPath);
      if (!group) {
        group = { kind: "assembly", key: `assembly:${groupPath}`, path: groupPath, label: path[depth]!, children: [], parts: [] };
        groups.set(groupPath, group);
        siblings.push(group);
      }
      owners.push(group);
      siblings = group.children;
    }
    siblings.push({ kind: "part", key: `part:${name}`, name, label: path[path.length - 1]! });
    for (const owner of owners) owner.parts.push(name);
  }
  return root;
}

/** Every assembly's key, for a tree that opens fully expanded. */
export function assemblyKeys(nodes: readonly AssemblyNode[]): string[] {
  const keys: string[] = [];
  const walk = (list: readonly AssemblyNode[]) => {
    for (const node of list) {
      if (node.kind === "assembly") {
        keys.push(node.key);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return keys;
}
