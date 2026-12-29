import type { QueryClient } from "@tanstack/react-query";
import { brandCss, parseManifest, parseTokens } from "@otterflo/design";
import { kindRefOf, manifestNodeOf } from "@/features/design/kinds/design-kind";
import { previewNodeOf } from "@/features/design/kinds/preview-refresh";
import { DEFAULT_KIT_PATH, designFiles, kitFiles } from "@/features/design/model/design-files";
import { fileBlobQuery, fileTextQuery, versionsQuery } from "@/features/files/content";
import { blobPreview } from "@/features/files/preview";
import { runChangesQuery } from "@/features/github/changes/api";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { agentDisplayName } from "@/lib/agents";
import { membersQuery } from "@/lib/api/queries";
import type { StorageClient } from "@/lib/storage/client";
import { ancestorsOf, getNode, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { TreeStore } from "@/lib/tree/tree-store";
import { ifReadable } from "./if-readable";
import type { ChangeReader } from "./read-change";

/** Names change less often than anyone looks. */
const NAMES_MS = 5 * 60_000;
/** So many images of an artboard are read for a glance, and none that is larger. */
const MOST_IMAGES = 6;
const MOST_IMAGE_BYTES = 3 * 1024 * 1024;

/** Reads for a picture through the app's own queries: a version that is open somewhere, or was looked at before, is there already. */
export function changeReader({ storage, tree, workspaceId, queryClient }: { storage: StorageClient; tree: Pick<TreeStore, "getState">; workspaceId: string; queryClient: QueryClient }): ChangeReader {
  const versionsOf = (nodeId: string) => ifReadable(queryClient.fetchQuery(versionsQuery(storage, workspaceId, nodeId, getNode(tree.getState(), nodeId)?.version ?? null)));
  const textAt = (nodeId: string, version: number) => ifReadable(queryClient.fetchQuery(fileTextQuery(storage, workspaceId, nodeId, version)).then(({ text }) => text));
  const textNow = async (node: TreeNode | null) => (node?.version ? textAt(node.id, node.version) : null);
  const imageAt = async (nodeId: string, version: number, name: string) => {
    const content = await ifReadable(queryClient.fetchQuery(fileBlobQuery(storage, workspaceId, nodeId, version)));
    const preview = content && blobPreview(name, content);
    return preview?.kind === "image" ? preview.blob : null;
  };
  return {
    async size(nodeId, version) {
      const node = getNode(tree.getState(), nodeId);
      if (node?.version === version && node.size != null) return node.size;
      return (await versionsOf(nodeId))?.find((each) => each.version === version)?.size ?? null;
    },
    text: textAt,
    blob: imageAt,
    async drawnPicture(designId) {
      const manifest = manifestNodeOf(tree.getState(), designId);
      const picture = previewNodeOf(tree.getState(), designId);
      if (!manifest?.version || !picture) return null;
      const text = await textAt(manifest.id, manifest.version);
      if (text === null || kindRefOf(text).id === "ui") return null;
      const versions = await versionsOf(picture.id);
      return versions && { nodeId: picture.id, versions };
    },
    async dress(artboard, html) {
      const state = tree.getState();
      const design = designOf(state, artboard);
      if (!design) return { css: "", images: new Map() };
      const { manifest, assets } = designFiles(state, design.id);
      const kit = parseTokens(await textNow(kitFiles(state, parseManifest(await textNow(manifest)).brandKit ?? DEFAULT_KIT_PATH).tokens));
      const isUsed = ({ name }: TreeNode) => html.includes(`../assets/${encodeURIComponent(name)}`) || html.includes(`../assets/${name}`);
      const used = assets.filter((asset) => asset.version && (asset.size ?? 0) <= MOST_IMAGE_BYTES && isUsed(asset)).slice(0, MOST_IMAGES);
      const images = await Promise.all(used.map(async ({ id, version, name }) => [name, await imageAt(id, version!, name)] as const));
      return { css: kit ? brandCss(kit) : "", images: new Map(images.flatMap(([name, blob]) => (blob ? [[name, blob] as const] : []))) };
    },
    runChanges: (runId) => ifReadable(queryClient.fetchQuery(runChangesQuery(runId))),
    async names() {
      const [members, agents] = await Promise.all([
        queryClient.fetchQuery({ ...membersQuery(workspaceId), staleTime: NAMES_MS }).catch(() => []),
        queryClient.fetchQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: NAMES_MS }).catch(() => []),
      ]);
      return new Map([...members.map(({ userId, name }) => [`user:${userId}`, name] as const), ...agents.map((agent) => [`agent:${agent.id}`, agentDisplayName(agent)] as const)]);
    },
  };
}

/** The design an artboard is in: where it is now, else where it was. */
function designOf(state: TreeState, { nodeId, path }: { nodeId: string; path: string }): TreeNode | undefined {
  return ancestorsOf(state, nodeId).at(-2) ?? nodeAtPath(state, path.split("/").slice(0, -2).join("/"));
}
