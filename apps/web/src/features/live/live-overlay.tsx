import { useMatches, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { env } from "@/env";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { activeActivityId } from "@/shell/activity";
import { isDesignNode } from "@/features/files/display-name";
import { useFilesState } from "@/features/files/files-store";
import { isHome } from "@/features/files/home/home-tab";
import { isPageTab } from "@/features/files/page-tabs";
import { isCodeTab } from "@/features/github/format";
import { isTableTab } from "@/features/sources/table-tab";
import { isMapTab } from "@/features/workspace-map/map-tab";
import { FollowFrame } from "./doc-presence";
import { isScrollKey, isTypingKey } from "./follow";
import { useAgentPresence, useFollow, useLiveSession, usePresence } from "./hooks";
import { ACTIVITIES, canOpen, placeOf } from "./presence-model";
import { LiveSession, registerLiveSession, type LiveSessionOptions } from "./session";

/*
 * The live view's part of every signed-in screen (shell slot `overlays`): it keeps the workspace's
 * live session running, tells the server where this tab is, follows the person or agent being
 * followed, and frames the window while it does. With live off (`VITE_LIVE=off`, or the server's
 * `LIVE=off`), nothing shows and every screen works on versions.
 */

export function LiveOverlay() {
  const { workspace, me } = useActiveWorkspace();
  const storage = useWorkspaceStorage();

  useEffect(() => {
    if (!storage || env.live === "off") return;
    const user = { userId: me.user.id, name: me.user.name };
    let stop: (() => void) | null = null;
    let canceled = false;
    const begin = (fake: { createSocket: LiveSessionOptions["createSocket"]; dispose: () => void } | null) => {
      if (canceled) {
        fake?.dispose();
        return;
      }
      const session = new LiveSession({ workspaceId: workspace.id, me: user, tokens: storage.tokens, createSocket: fake?.createSocket });
      const unregister = registerLiveSession(session);
      session.start();
      // Agents present: 30 s after each change they make (contracts/live.md, "Presence", Agents).
      const unsubscribe = storage.sync.subscribeEvents((event) => session.agents.reportChange(event));
      stop = () => {
        unsubscribe();
        unregister();
        session.stop();
        fake?.dispose();
      };
    };
    // `VITE_LIVE=fake`: the in-tab server, loaded only then.
    if (env.live === "fake") void import("./dev-fake").then(({ createDevLiveServer }) => begin(createDevLiveServer(storage, user)));
    else begin(null);
    return () => {
      canceled = true;
      stop?.();
    };
  }, [storage, workspace.id, me.user.id, me.user.name]);

  const session = useLiveSession();
  useViewReporter(session);
  useFollowing(session);
  return <FollowFrame />;
}

/**
 * The shell activity open in this tab and the file open in it: in Files, the active tab's file;
 * in Design, the design open full width (`/design/{name}-{id}`).
 */
function useViewReporter(session: LiveSession | null) {
  const { workspace } = useActiveWorkspace();
  const matches = useMatches();
  const params = useParams({ strict: false }) as { design?: string };
  const activity = activeActivityId(matches) ?? "";
  const files = useFilesState(workspace.id);
  const active = files.tabs.active;
  const fileNode = activity === "files" && active && !isTableTab(active) && !isMapTab(active) && !isCodeTab(active) && !isHome(active) && !isPageTab(active) ? active : null;
  const designNode = activity === "design" ? (idFromSlug(params.design) ?? null) : null;
  const node = fileNode ?? designNode;
  useEffect(() => {
    session?.setView({ activity, node });
  }, [session, activity, node]);
}

/** Takes the follower where the followed person or agent goes, and stops on the follower's own input. */
function useFollowing(session: LiveSession | null) {
  const navigate = useNavigate();
  const tree = useTreeState();
  const presence = usePresence();
  const agents = useAgentPresence();
  const follow = useFollow();
  const treeRef = useRef(tree);
  treeRef.current = tree;

  useEffect(() => {
    if (!session) return;
    session.setOpener(({ place }) => {
      if (place.node) {
        const state = treeRef.current;
        const node = getNode(state, place.node);
        if (!node) return;
        // A design opens full width in Design when that's where they have it; a file, in Files.
        if (isDesignNode(node, state) && place.activity === "design") void navigate(at.design({ id: node.id, name: node.name }));
        else void navigate(at.file({ id: node.id, name: node.name }));
        return;
      }
      const path = ACTIVITIES[place.activity]?.path;
      if (path) void navigate(at.activity(path));
    });
    return () => session.setOpener(null);
  }, [session, navigate]);

  useEffect(() => {
    if (!session || follow.status !== "following") return;
    const target = follow.target;
    const hasNode = (node: string) => Boolean(getNode(tree, node));
    if (target.kind === "person") {
      const person = presence.people.find((each) => each.userId === target.userId);
      if (!person) {
        // Gone from the workspace (not just this tab reconnecting).
        if (session.status === "live") session.stopFollowing("gone");
        return;
      }
      const place = placeOf(person);
      if (place) session.dispatchFollow({ type: "moved", place, openable: canOpen(place, hasNode) });
      return;
    }
    // An agent: the file it changed last, while it is present.
    const latest = agents.all.find((each) => each.agent.id === target.agentId && (target.userId === null || each.userId === target.userId));
    if (latest) session.dispatchFollow({ type: "moved", place: { activity: "files", node: latest.nodeId }, openable: hasNode(latest.nodeId) });
  }, [session, follow, presence, agents, tree]);

  const following = follow.status === "following";
  useEffect(() => {
    if (!session || !following) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") session.stopFollowing("escape");
      else if (isTypingKey(event)) session.stopFollowing("typing");
      else if (isScrollKey(event)) session.stopFollowing("scrolling");
    };
    const onScroll = () => session.stopFollowing("scrolling");
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onScroll, { passive: true, capture: true });
    window.addEventListener("touchmove", onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onScroll, { capture: true });
      window.removeEventListener("touchmove", onScroll, { capture: true });
    };
  }, [session, following]);
}
