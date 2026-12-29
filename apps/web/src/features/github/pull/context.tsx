import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { keysForParts, pullKeys, type PullApi } from "./api";
import type { DiffAnchor, PullPage, PullThreads, PullUpdatedEvent, ReviewDraft } from "./types";

/*
 * What every part of the pull request page shares: the routes (the API's or a gallery's), which
 * pull request it is, its page as last read, and the viewer's draft line comments.
 */

export interface PullWhere {
  workspaceId: string;
  mountId: string;
  number: number;
}

export interface PullScopeValue {
  api: PullApi;
  where: PullWhere;
  page: PullPage;
  /** The page's time ("20 min ago"); a gallery or a test pins it. */
  now?: Date;
}

const PullScopeContext = createContext<PullScopeValue | null>(null);

export function PullScope({ value, children }: { value: PullScopeValue; children: ReactNode }) {
  return <PullScopeContext.Provider value={value}>{children}</PullScopeContext.Provider>;
}

export function usePullScope(): PullScopeValue {
  const scope = useContext(PullScopeContext);
  if (!scope) throw new Error("usePullScope is for parts of the pull request page (./pull-page.tsx).");
  return scope;
}

/** Reads the named parts again (as `github.pull.updated` would), after a write. */
export function useRefresh(): (parts: PullUpdatedEvent["parts"]) => void {
  const queryClient = useQueryClient();
  const { where } = usePullScope();
  return useCallback(
    (parts) => {
      for (const queryKey of keysForParts(where, parts)) void queryClient.invalidateQueries({ queryKey });
    },
    [queryClient, where],
  );
}

/** Puts a page the API answered (a PATCH's) in place. */
export function useSetPage(): (page: PullPage) => void {
  const queryClient = useQueryClient();
  const { where } = usePullScope();
  return useCallback((page) => queryClient.setQueryData(pullKeys.page(where.workspaceId, where.mountId, where.number), page), [queryClient, where]);
}

// Drafts ------------------------------------------------------------------------------------------------

/** A draft line comment as the page holds it: the API's, or one the browser just started. */
export interface DraftState {
  id: string;
  anchor: DiffAnchor;
  commitId: string;
  body: string;
  /** The API has it (a `PUT …/drafts/:id` answered). */
  saved: boolean;
}

export interface Drafts {
  list: DraftState[];
  /** Drafts with words in them: what Submit review adds. */
  count: number;
  /** A new draft on a line, focused; saved once its text is. Returns its id. */
  start: (anchor: DiffAnchor) => string;
  /** The draft's text; saved a second after typing stops. */
  change: (id: string, body: string) => void;
  /** Cancel: gone here and from the API. After a posted comment (`posted`), the API dropped it already. */
  discard: (id: string, options?: { posted?: boolean }) => Promise<void>;
  /** Saves every draft still waiting for its second. */
  flush: () => Promise<void>;
  /** After Submit review: the API deleted them. */
  submitted: () => void;
}

/** How long after the last keystroke a draft saves. */
export const DRAFT_SAVE_MS = 1_000;

const newId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));

/**
 * Saves what is typed: each draft `ms` after its last change, and those that wait at once with `now`
 * (before a review goes out, and as the page is left).
 */
export function saveLater(ms: number, save: (id: string) => Promise<void>): { again: (id: string) => void; drop: (id: string) => void; now: () => Promise<void> } {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const drop = (id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  return {
    again: (id) => {
      drop(id);
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          void save(id);
        }, ms),
      );
    },
    drop,
    now: async () => {
      const waiting = [...timers.keys()];
      waiting.forEach(drop);
      await Promise.all(waiting.map(save));
    },
  };
}

/**
 * Whether discarding a draft deletes it from the API too: a saved one, or one whose save is still
 * on its way. Posting a line comment drops the person's drafts on that line in the API, so after a
 * post only a save that was still on its way (and may have made the draft again) needs a delete;
 * deleting one that's gone answers 404.
 */
export function deletesRemotely(input: { posted: boolean; saved: boolean; inFlight: boolean }): boolean {
  return input.inFlight || (input.saved && !input.posted);
}

/**
 * The viewer's drafts: the API's (`GET …/threads`' `drafts`) with this browser's edits over them,
 * and new ones it started. The draft's id is the browser's UUID (`PUT …/drafts/:id`).
 */
export function useDraftStore(api: PullApi, where: PullWhere, server: readonly ReviewDraft[] | undefined, headSha: string): Drafts {
  const queryClient = useQueryClient();
  const [local, setLocal] = useState<Record<string, DraftState>>({});
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef(local);
  latest.current = local;
  const pending = useRef(new Map<string, Promise<void>>());
  const threadsKey = useMemo(() => pullKeys.threads(where.workspaceId, where.mountId, where.number), [where.workspaceId, where.mountId, where.number]);

  const putInCache = useCallback(
    (draft: ReviewDraft | null, removeId?: string) => {
      queryClient.setQueryData<PullThreads>(threadsKey, (before) => {
        if (!before) return before;
        const others = before.drafts.filter((one) => one.id !== (draft?.id ?? removeId));
        return { ...before, drafts: draft ? [...others, draft] : others };
      });
    },
    [queryClient, threadsKey],
  );

  const save = useCallback(
    (id: string): Promise<void> => {
      const draft = latest.current[id];
      if (!draft || !draft.body.trim()) return Promise.resolve();
      const run = api
        .saveDraft(where.mountId, where.number, id, { anchor: draft.anchor, commitId: draft.commitId, body: draft.body })
        .then((saved) => {
          setLocal((before) => (before[id] ? { ...before, [id]: { ...before[id]!, saved: true } } : before));
          putInCache(saved);
        })
        .catch(() => undefined)
        .finally(() => pending.current.delete(id));
      pending.current.set(id, run);
      return run;
    },
    [api, where.mountId, where.number, putInCache],
  );
  const later = useMemo(() => saveLater(DRAFT_SAVE_MS, save), [save]);
  // What was typed in the last second goes out as they leave.
  useEffect(() => () => void later.now(), [later]);

  const list = useMemo(() => {
    const fromServer = (server ?? []).filter((draft) => !gone.has(draft.id)).map((draft) => local[draft.id] ?? { ...draft, saved: true });
    const known = new Set(fromServer.map((draft) => draft.id));
    const started = Object.values(local).filter((draft) => !known.has(draft.id) && !gone.has(draft.id));
    return [...fromServer, ...started];
  }, [server, local, gone]);

  return {
    list,
    count: list.filter((draft) => draft.body.trim()).length,
    start: (anchor) => {
      const id = newId();
      setLocal((before) => ({ ...before, [id]: { id, anchor, commitId: headSha, body: "", saved: false } }));
      return id;
    },
    change: (id, body) => {
      setLocal((before) => {
        const draft = before[id] ?? list.find((one) => one.id === id);
        return draft ? { ...before, [id]: { ...draft, body } } : before;
      });
      later.again(id);
    },
    discard: async (id, options) => {
      later.drop(id);
      const draft = list.find((one) => one.id === id);
      setGone((before) => new Set([...before, id]));
      // A save on its way still reaches the API: delete after it.
      const inFlight = pending.current.get(id);
      await inFlight;
      putInCache(null, id);
      const saved = Boolean(draft?.saved || latest.current[id]?.saved);
      if (deletesRemotely({ posted: options?.posted === true, saved, inFlight: Boolean(inFlight) })) {
        await api.deleteDraft(where.mountId, where.number, id).catch(() => undefined);
      }
    },
    flush: async () => {
      await Promise.all([later.now(), ...pending.current.values()]);
    },
    submitted: () => {
      setGone((before) => new Set([...before, ...list.map((draft) => draft.id)]));
      queryClient.setQueryData<PullThreads>(threadsKey, (before) => (before ? { ...before, drafts: [] } : before));
    },
  };
}

const DraftsContext = createContext<Drafts | null>(null);

export function DraftsProvider({ drafts, children }: { drafts: Drafts; children: ReactNode }) {
  return <DraftsContext.Provider value={drafts}>{children}</DraftsContext.Provider>;
}

/** The viewer's drafts; outside the page (a gallery's single part) none. */
export function useDrafts(): Drafts {
  return useContext(DraftsContext) ?? NO_DRAFTS;
}

const NO_DRAFTS: Drafts = {
  list: [],
  count: 0,
  start: () => "",
  change: () => undefined,
  discard: async () => undefined,
  flush: async () => undefined,
  submitted: () => undefined,
};
