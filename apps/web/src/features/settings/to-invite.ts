import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { at } from "@/lib/links";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Members opens with its invitation window. */
    invite?: boolean;
  }
}

/** Settings › Members with the window to invite people, for everything that says "Invite people". */
export const toInvite = () => ({ ...at.settings("members"), state: { invite: true } });

/** Opens the window when a link asked for it, once: not again after a reload or on the way back. */
export function useInviteAsked(open: () => void): void {
  const asked = useRouterState({ select: ({ location }) => location.state.invite === true });
  const navigate = useNavigate();
  useEffect(() => {
    if (!asked) return;
    open();
    void navigate({ to: ".", search: true, replace: true, state: { invite: undefined } });
  }, [asked]);
}
