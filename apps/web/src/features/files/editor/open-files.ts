import { cloneElement, createContext, use, type HTMLAttributes, type ReactElement } from "react";
import type { TabsState } from "../tabs";

/*
 * What the header of a file knows of the others that are open (./open-files-list.tsx draws them): the
 * name in it is the button that opens their list, once there are two or more.
 */

export interface OpenFiles {
  tabs: TabsState;
  /** Closes these files, asking first about what isn't saved. */
  close: (ids: string[]) => void;
  /** Whether the list shows. */
  listed: boolean;
  setListed: (listed: boolean) => void;
}

/** The files open in the panel around. Null on a page with one thing of its own. */
export const OpenFilesContext = createContext<OpenFiles | null>(null);
export const useOpenFiles = (): OpenFiles | null => use(OpenFilesContext);

/** Makes the name in the header (a `Crumbs` place's `popup`) the button that opens the list. */
export const openFilesPlace =
  ({ listed, setListed }: OpenFiles) =>
  (place: ReactElement) =>
    cloneElement(place as ReactElement<HTMLAttributes<HTMLElement> & { "data-open-files"?: string }>, {
      "data-open-files": "",
      "aria-haspopup": "dialog",
      "aria-expanded": listed,
      onClick: () => setListed(!listed),
      onKeyDown: (event) => {
        if (event.key !== "ArrowDown" || listed) return;
        event.preventDefault();
        setListed(true);
      },
    });
