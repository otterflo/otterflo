import { createContext, useContext } from "react";

export interface CommandPaletteControls {
  /** Opens the palette, optionally with a query typed in. */
  open: (query?: string) => void;
  close: () => void;
}

export const CommandPaletteContext = createContext<CommandPaletteControls | null>(null);

/** Opens and closes the ⌘K palette. */
export function useCommandPalette(): CommandPaletteControls {
  const controls = useContext(CommandPaletteContext);
  if (!controls) throw new Error("useCommandPalette must be used inside the app frame.");
  return controls;
}
