import { useState } from "react";
import { usePointedAt, type About } from "@/features/chats/beside/about";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";

export interface PointedRow<Row> {
  isPointed: (row: Row) => boolean;
  /** "Ask about this": the message box gets a chip about the row and the cursor. Nothing is sent. Again takes it back. */
  ask: (row: Row) => void;
}

/** The row of a list that somebody asks about. It goes with the row when that leaves the list. */
export function usePointedRow<Row>(rows: readonly Row[], idOf: (row: Row) => string | number, aboutOf: (row: Row) => Pick<About, "kind" | "id" | "label">): PointedRow<Row> {
  const beside = useChatBeside();
  const [asked, setAsked] = useState<string | number | null>(null);
  const row = rows.find((each) => idOf(each) === asked);
  usePointedAt(row ? { ...aboutOf(row), placeholder: "Ask about this change", onClear: () => setAsked(null) } : null);
  return {
    isPointed: (each) => idOf(each) === asked,
    ask: (each) => {
      setAsked(idOf(each) === asked ? null : idOf(each));
      beside.show(beside.chat ?? NEW_CHAT, { focus: true });
    },
  };
}
