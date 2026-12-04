import { useCallback, useEffect, useMemo, useState } from "react";
import { prefersReducedMotion } from "@otterflo/ui/lib/halftone-sea";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { subscribeDesignEvents } from "../comments/design-events";
import { parseDesignEvent, type DesignActivityEvent } from "./activity-state";
import { buildOnActivity, buildOnRender, buildPhases, emptyBuild, expireBuild, nextBuildChange, type BuildPhase, type BuildState } from "./build-state";

/*
 * The halftone build of an open design (build-state.ts), from its activity stream (the connection
 * the banner and comments use too). It starts once the design has drawn: what came before, the
 * stream's replay included, never builds.
 */

export interface DesignBuild {
  /** One artboard's building layers and their phases (the same map while they don't change). */
  phasesOf: (artboard: string) => ReadonlyMap<string, BuildPhase>;
  /** The canvas drew an artboard again: its writing layers that it carries settle. */
  drawn: (artboard: string, has: (oid: string) => boolean) => void;
}

/** The build's state from events, with its timers; `watching` turns true once the design has drawn. */
export function useBuildState(watching: boolean, reset: unknown, subscribe: (listener: (event: DesignActivityEvent) => void) => () => void): DesignBuild {
  const reducedMotion = useMemo(prefersReducedMotion, []);
  const [state, setState] = useState<BuildState | null>(null);

  useEffect(() => {
    if (!watching) {
      setState(null);
      return;
    }
    setState(emptyBuild(Date.now()));
    return subscribe((event) => setState((current) => (current ? buildOnActivity(current, event, { now: Date.now(), reducedMotion }) : current)));
  }, [watching, reset, subscribe, reducedMotion]);

  const wake = state ? nextBuildChange(state) : null;
  useEffect(() => {
    if (wake === null) return;
    const timer = setTimeout(() => setState((current) => (current ? expireBuild(current, Date.now()) : current)), Math.max(0, wake - Date.now()));
    return () => clearTimeout(timer);
  }, [wake]);

  const drawn = useCallback((artboard: string, has: (oid: string) => boolean) => {
    setState((current) => (current ? buildOnRender(current, artboard, has, Date.now()) : current));
  }, []);
  const phasesOf = useCallback((artboard: string) => buildPhases(state, artboard), [state]);
  return useMemo(() => ({ phasesOf, drawn }), [phasesOf, drawn]);
}

/** The build of the design open at `nodeId`, from its activity stream. */
export function useDesignBuild(nodeId: string, watching: boolean): DesignBuild {
  const { workspace } = useActiveWorkspace();
  const subscribe = useCallback(
    (listener: (event: DesignActivityEvent) => void) =>
      subscribeDesignEvents(workspace.id, nodeId, (raw) => {
        const event = parseDesignEvent(JSON.stringify(raw));
        if (event?.type === "design.activity") listener(event);
      }),
    [workspace.id, nodeId],
  );
  return useBuildState(watching, nodeId, subscribe);
}
