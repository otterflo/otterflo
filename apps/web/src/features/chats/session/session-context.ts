import { createContext, useContext } from "react";

/** The steps beside a chat (./session-split.tsx): which run's are open, and how to open and close them. */
export interface SessionControls {
  /** The run whose steps are open, or null. */
  runId: string | null;
  open(runId: string): void;
  /** Opens the run's steps, or closes them when they are the ones open. */
  toggle(runId: string): void;
  close(): void;
}

export const SessionContext = createContext<SessionControls | null>(null);

/** Inside a chat, how to open a run's steps beside it; null outside one. */
export function useSessionPanel(): SessionControls | null {
  return useContext(SessionContext);
}
