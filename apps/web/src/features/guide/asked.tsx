import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { usePageAbout, usePointedAt, type About } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { usePointAgain } from "@/features/chats/point-again";

/*
 * "Ask about this" on the Guide. The chat beside it is about the page; what someone asks about has the
 * ring and stands on the message box instead, until × there, or until they ask about it once more.
 */

interface Asked {
  page: About;
  key: string | null;
  ask: (key: string, about: About) => void;
}

const AskedContext = createContext<Asked | null>(null);

/** Around the page: `about` is what it is about, `folderId` the folder a new chat beside it works in. */
export function GuideAsked({ about, folderId, children }: { about: About; folderId?: string; children: ReactNode }) {
  const navigate = useNavigate();
  const [asked, setAsked] = useState<{ key: string; about: About } | null>(null);
  usePageAbout(about, folderId);
  usePointedAt(asked && { ...asked.about, onClear: () => setAsked(null) });
  // From a message about one of them: the row lights up, also when it is behind "more".
  usePointAgain("guide", about.id, (parts) => {
    const memory = parts.find((part) => part.kind === "memory")?.id;
    if (memory) void navigate({ to: ".", search: true, hash: `memory-${memory}`, replace: true });
  });
  const key = asked?.key ?? null;
  const { id, label } = about;
  const value = useMemo<Asked>(
    () => ({
      page: about,
      key,
      ask: (next, thing) => {
        setAsked(next === key ? null : { key: next, about: thing });
        if (next !== key) bringChat();
      },
    }),
    // The page's words are new with each drawing; it is another page only with another id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, label, key],
  );
  return <AskedContext value={value}>{children}</AskedContext>;
}

/**
 * For one row: whether it has the ring, and what "Ask about this" does. `aboutOf` gives what the message
 * is then about, or null for what can't be asked about. Null too outside the Guide.
 */
export function useAskAbout(key: string, aboutOf: (page: About) => About | null): { pointed: boolean; ask: () => void } | null {
  const asked = useContext(AskedContext);
  const about = asked && aboutOf(asked.page);
  return asked && about ? { pointed: asked.key === key, ask: () => asked.ask(key, about) } : null;
}
