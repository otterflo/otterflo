import { decideImage, type ImagePolicy } from "@/lib/markdown/urls";
import { nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Links and images between files (W65): "@" and "Image (from this folder)" write paths relative
 * to the page, the way Markdown on disk and on GitHub reads them, and the page resolves them
 * back through the file tree. Paths are the tree's (`/Marketing/plan.md`): team folders are the
 * top-level folders, so another team's file is `../Sales/notes.md`.
 */

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** A Markdown link destination for a path: each segment percent-encoded, slashes kept. */
export function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) => (segment === ".." || segment === "." ? segment : encodeURIComponent(segment)))
    .join("/");
}

/** The path from the file at `from` to `to`, both absolute tree paths. */
export function relativePath(from: string, to: string): string {
  const base = from.split("/").filter(Boolean).slice(0, -1);
  const target = to.split("/").filter(Boolean);
  let shared = 0;
  while (shared < base.length && shared < target.length - 1 && base[shared] === target[shared]) shared++;
  const up = base.length - shared;
  return [...Array<string>(up).fill(".."), ...target.slice(shared)].join("/");
}

/**
 * The absolute tree path a relative link or image points at, from the file at `from`. Null for
 * URLs with a scheme, protocol-relative ones, and paths that climb out of the workspace.
 */
export function resolvePath(from: string, href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed || SCHEME.test(trimmed) || trimmed.startsWith("//") || trimmed.startsWith("#")) return null;
  let path = trimmed.replace(/[?#].*$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep it as written.
  }
  const parts = path.startsWith("/") ? [] : from.split("/").filter(Boolean).slice(0, -1);
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.length ? `/${parts.join("/")}` : null;
}

export type ImageSource =
  /** A file in the workspace: read it through storage. */
  | { kind: "file"; node: TreeNode }
  /** A URL images may load from (the app, storage, `data:`, `blob:`). */
  | { kind: "url"; src: string }
  /** Somewhere else: a link the person can open; nothing loads by itself. */
  | { kind: "link"; href: string; host: string }
  /** Nothing to show: a missing file, or a URL that isn't one. */
  | { kind: "missing"; label: string };

/**
 * Where an image in a page comes from. Relative paths are files in the tree; anything else goes
 * through the app's image rule (lib/markdown/urls), so opening a page can't send data out.
 */
export function imageSource(src: string, filePath: string, tree: TreeState, policy: ImagePolicy, base: string): ImageSource {
  const path = resolvePath(filePath, src);
  if (path !== null) {
    const node = nodeAtPath(tree, path);
    return node && node.kind === "file" ? { kind: "file", node } : { kind: "missing", label: path };
  }
  const decision = decideImage(src, policy, base);
  if (decision.load) return { kind: "url", src: decision.src };
  if (decision.href && decision.host) return { kind: "link", href: decision.href, host: decision.host };
  return { kind: "missing", label: src };
}
