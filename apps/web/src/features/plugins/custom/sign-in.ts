import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { openBlankTab, sendTabTo, STALE_AFTER_MS } from "../hand-off";
import { mcpKeys, mcpServerQuery, mcpServersApi } from "./api";
import type { McpServerPage } from "./types";

/** Whether the caller's sign-in is there now. */
export function isSignedIn(page: Pick<McpServerPage, "myConnection"> | undefined | null): boolean {
  return page?.myConnection?.status === "connected";
}

/**
 * Signing in to a custom server (P21b, P22), the way an account connects: a blank tab opened on
 * the click (browsers block one opened after a request returns), pointed at the server's sign-in
 * once the API answers. This page then reads the server's page every 2 seconds, and at once when
 * the person comes back to it, until their sign-in is there (10 minutes at most).
 *
 * `start` takes the server's id, or a function that makes the server first (the add page signs in
 * before its last step).
 */
export function useServerSignIn(workspaceId: string, onSignedIn?: (page: McpServerPage) => void) {
  const queryClient = useQueryClient();
  const [serverId, setServerId] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [starting, setStarting] = useState(false);
  /** The sign-in's address, for "Open the sign-in again"; `blocked` when the browser kept the tab from opening. */
  const [address, setAddress] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tab = useRef<Window | null>(null);
  const done = useRef(onSignedIn);
  done.current = onSignedIn;

  const page = useQuery({
    ...mcpServerQuery(serverId ?? ""),
    enabled: !!serverId && waiting,
    refetchInterval: waiting ? 2_000 : false,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    if (!waiting || !isSignedIn(page.data)) return;
    setWaiting(false);
    setBlocked(false);
    void queryClient.invalidateQueries({ queryKey: mcpKeys.list(workspaceId), exact: true });
    done.current?.(page.data!);
  }, [waiting, page.data]);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => {
      setWaiting(false);
      setTimedOut(true);
    }, STALE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  const start = async (server: string | (() => Promise<string>)) => {
    setError(null);
    setTimedOut(false);
    setStarting(true);
    tab.current = openBlankTab();
    try {
      const id = typeof server === "string" ? server : await server();
      setServerId(id);
      const answer = await mcpServersApi.connect(id);
      if (answer.url) {
        setAddress(answer.url);
        setBlocked(!sendTabTo(tab.current, answer.url));
        setWaiting(true);
      } else {
        // Nothing to do at the server: the sign-in is there already.
        tab.current?.close();
        await queryClient.invalidateQueries({ queryKey: mcpKeys.server(id) });
        void queryClient.invalidateQueries({ queryKey: mcpKeys.list(workspaceId), exact: true });
        const fresh = await queryClient.fetchQuery(mcpServerQuery(id));
        done.current?.(fresh);
      }
    } catch (failure) {
      tab.current?.close();
      setError(failure instanceof Error ? failure.message : "The sign-in didn’t start.");
    } finally {
      tab.current = null;
      setStarting(false);
    }
  };

  /** Opens the sign-in again (a blocked tab, or a tab closed by mistake). */
  const reopen = () => {
    if (address && sendTabTo(null, address)) setBlocked(false);
  };

  const cancel = () => {
    setWaiting(false);
    setBlocked(false);
  };

  return { start, reopen, cancel, serverId, waiting, starting, blocked, timedOut, error, page: page.data ?? null };
}
