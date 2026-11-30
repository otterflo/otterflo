import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { brandCss, parseTokens, type BrandFont, type BrandKit } from "@otterflo/design";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, findChild, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileBlobQuery, fileTextQuery } from "@/features/files/content";
import { COLORS_FILE, TOKENS_FILE, VOICE_FILE, kitLogos } from "./kit-folder";
import { parseVoice, type BrandVoice } from "./voice";

/*
 * A brand kit folder as the web app reads it (contracts/design.md, "The brand kit"): its
 * `tokens.json`, `brand.md` and `colors.md`, its logos and its font files. Everything comes from
 * the workspace tree and the storage service with the person's token, cached by file version, so
 * an edit to the kit (by anyone, an agent included) shows at once.
 */

/** A file in the kit, by its path inside the kit folder. */
export interface KitFile {
  /** `logos/mark.svg`. */
  path: string;
  node: TreeNode;
}

export interface KitFolder {
  folder: TreeNode | null;
  /** Every file in the kit, two folders deep, by path inside it. */
  files: KitFile[];
  tokens: TreeNode | null;
  voice: TreeNode | null;
  colors: TreeNode | null;
}

/** The kit folder's files, from the tree. */
export function kitFolderOf(state: TreeState, kitPath: string): KitFolder {
  const folder = nodeAtPath(state, kitPath);
  if (!folder || folder.kind !== "folder") return { folder: null, files: [], tokens: null, voice: null, colors: null };
  const files: KitFile[] = [];
  const walk = (parentId: string, prefix: string, depth: number) => {
    for (const child of childrenOf(state, parentId)) {
      const path = prefix ? `${prefix}/${child.name}` : child.name;
      if (child.kind === "file") files.push({ path, node: child });
      else if (depth < 2) walk(child.id, path, depth + 1);
    }
  };
  walk(folder.id, "", 0);
  const file = (name: string) => {
    const node = findChild(state, folder.id, name);
    return node?.kind === "file" ? node : null;
  };
  return { folder, files, tokens: file(TOKENS_FILE), voice: file(VOICE_FILE), colors: file(COLORS_FILE) };
}

export function useKitFolder(kitPath: string): KitFolder {
  const state = useTreeState();
  return useMemo(() => kitFolderOf(state, kitPath), [state, kitPath]);
}

/** A text file's latest version, or null while it loads (or when there is no file). */
function useText(node: TreeNode | null): { text: string | null; loading: boolean; error: boolean } {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const query = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, node?.id ?? "", node?.version ?? null),
    enabled: Boolean(session && node),
  });
  return { text: query.data?.text ?? null, loading: Boolean(node) && query.isPending, error: query.isError };
}

export interface KitTokens {
  kit: BrandKit | null;
  /** tokens.json's text could not be read as a kit (it is there, but not JSON). */
  unreadable: boolean;
  loading: boolean;
}

/** The kit's `tokens.json`, parsed. */
export function useKitTokens(folder: KitFolder): KitTokens {
  const { text, loading, error } = useText(folder.tokens);
  return useMemo(() => {
    if (!folder.tokens) return { kit: null, unreadable: false, loading: false };
    if (text === null) return { kit: null, unreadable: error, loading };
    const kit = parseTokens(text);
    return { kit, unreadable: kit === null, loading: false };
  }, [folder.tokens, text, loading, error]);
}

/** The kit's voice, from `brand.md`; null when it has none. */
export function useKitVoice(folder: KitFolder): { voice: BrandVoice | null; loading: boolean } {
  const { text, loading } = useText(folder.voice);
  return useMemo(() => ({ voice: text === null ? null : parseVoice(text), loading }), [text, loading]);
}

/** Onboarding's `colors.md`, as text. */
export function useKitColorsText(folder: KitFolder): string | null {
  return useText(folder.colors).text;
}

/** The kit in one go, for a kit path: the folder, its tokens and its name. */
export function useBrandKit(kitPath: string): KitFolder & KitTokens {
  const folder = useKitFolder(kitPath);
  const tokens = useKitTokens(folder);
  return { ...folder, ...tokens };
}

/**
 * `blob:` URLs for kit files (logos, fonts), by path inside the kit, read with the person's
 * token. Revoked when the files change or the component goes away.
 */
export function useKitFileUrls(folder: KitFolder, paths: readonly string[]): ReadonlyMap<string, string> {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const files = useMemo(
    () => paths.map((path) => folder.files.find((file) => file.path.toLowerCase() === path.toLowerCase())).filter((file): file is KitFile => Boolean(file)),
    [folder.files, paths],
  );
  const blobs = useQueries({
    queries: files.map((file) => ({
      ...fileBlobQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, file.node.id, file.node.version ?? null),
      enabled: Boolean(session),
    })),
  });
  const key = blobs.map((blob, index) => `${files[index]?.path}:${blob.dataUpdatedAt}`).join("|");
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const made = new Map<string, string>();
    blobs.forEach((blob, index) => {
      const file = files[index];
      if (file && blob.data) made.set(file.path, URL.createObjectURL(blob.data.blob));
    });
    setUrls(made);
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
    };
    // The key changes when a blob arrives or a file changes.
  }, [key]);
  return urls;
}

/** The logos a kit shows, as paths inside it. */
export function useKitLogoPaths(folder: KitFolder, kit: BrandKit | null): string[] {
  return useMemo(() => kitLogos(kit?.logos, folder.files.map((file) => file.path)), [folder.files, kit?.logos]);
}

/** Every font file the kit lists. */
export function kitFontFiles(kit: BrandKit | null): string[] {
  return (kit?.fonts ?? []).flatMap((font: BrandFont) => font.files ?? []);
}

/**
 * The kit's stylesheet for drawing it: `variables` (its CSS variables, for `:root` and `:host`)
 * and `fontFaces` (an `@font-face` for each font file that loaded). The font faces go in the
 * document, not a shadow root: Chromium ignores `@font-face` inside a shadow root.
 */
export function useKitCss(folder: KitFolder, kit: BrandKit | null): { variables: string; fontFaces: string } {
  const fontPaths = useMemo(() => kitFontFiles(kit), [kit]);
  const fontUrls = useKitFileUrls(folder, fontPaths);
  return useMemo(() => {
    if (!kit) return { variables: "", fontFaces: "" };
    const byLower = new Map([...fontUrls].map(([path, url]) => [path.toLowerCase(), url]));
    const css = brandCss(kit, { fontUrl: (file) => byLower.get(file.toLowerCase()) ?? null });
    const lines = css.split("\n");
    return {
      variables: lines.filter((line) => !line.startsWith("@font-face")).join("\n"),
      fontFaces: lines.filter((line) => line.startsWith("@font-face")).join("\n"),
    };
  }, [kit, fontUrls]);
}

/** Puts a stylesheet in the document while mounted: the kit's font faces. */
export function useDocumentStyle(css: string): void {
  useEffect(() => {
    if (!css) return;
    const style = document.createElement("style");
    style.dataset.otterfloKit = "";
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  }, [css]);
}
