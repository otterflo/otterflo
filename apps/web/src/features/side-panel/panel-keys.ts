import type { KeyboardEvent } from "react";

/*
 * The up and down arrows go through a whole side panel: chats, views, files and folders, from one
 * section into the next. A tree moves among its own rows first and leaves the key alone at its ends, so
 * the panel around it goes on from there. Names of sections and small buttons aren't rows: Tab has them.
 */

/** A chat, a view, "+ New", and any row of a tree that can have the focus. */
const ROWS = ":is(a, button)[data-slot=row-control], [data-new-row], [role=treeitem][tabindex]:not([aria-disabled=true], [aria-hidden=true])";

/** Where these keys move the cursor or change what is chosen. */
const FIELDS = "input, textarea, select, [contenteditable=true]";

type Pressed = Pick<KeyboardEvent<HTMLElement>, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "currentTarget" | "target" | "defaultPrevented" | "preventDefault">;

/**
 * For the `onKeyDown` of a list of rows, and of the panel around them: ↑ and ↓ go to the row before or
 * after, Home and End to the first or last one. Says whether it moved. It leaves a field its keys, and a
 * menu that a row opened: React hands those to the panel too, though the menu isn't in it.
 */
export function moveAmongRows(event: Pressed): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return false;
  const from = event.target as Element;
  if (!event.currentTarget.contains(from) || from.closest(FIELDS)) return false;
  // On a button that has a menu the arrows open it.
  if (from.closest("[aria-haspopup=menu]") && event.key.startsWith("Arrow")) return false;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROWS)];
  const next = rowAfterKey(event.key, rows, from);
  if (!next) return false;
  event.preventDefault();
  next.focus();
  return true;
}

function rowAfterKey(key: string, rows: readonly HTMLElement[], from: Element): HTMLElement | undefined {
  if (key === "Home") return rows[0];
  if (key === "End") return rows.at(-1);
  if (key !== "ArrowDown" && key !== "ArrowUp") return undefined;
  const here = rows.find((row) => row.contains(from));
  // Not in a row, on a section's name or a row's ···, it goes on from there.
  const before = rows.filter((row) => row !== here && (from.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_PRECEDING) !== 0).length;
  return rows[key === "ArrowUp" ? before - 1 : before + (here ? 1 : 0)];
}

/**
 * The keys of a folder whose rows are links and buttons of their own, on the element around all of them:
 * → on the folder's row opens it, ← closes it, and from something in it ← goes back to its row. Says
 * whether it did.
 */
export function openWithArrows(event: Pressed, open: boolean, toggle: () => void): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return false;
  const from = event.target as Element;
  if (!event.currentTarget.contains(from) || from.closest(FIELDS)) return false;
  const head = event.currentTarget.querySelector<HTMLElement>("[data-box-head]");
  if (!head) return false;
  if (!head.contains(from)) {
    const row = event.key === "ArrowLeft" ? head.querySelector<HTMLElement>("[data-slot=row-control]") : null;
    if (!row) return false;
    row.focus();
  } else if (event.key === (open ? "ArrowLeft" : "ArrowRight")) toggle();
  else return false;
  event.preventDefault();
  return true;
}

/**
 * The keys of a tree's row that keeps its own state (a chat's files, a repository's, a database's
 * tables): they do what the pointer would. → opens it or goes into it, ← closes it or goes to the row it
 * is in, ↵ and Space click it. Says whether it did.
 */
export function pressTreeRow(event: Pressed): boolean {
  const row = event.target as HTMLElement;
  if (row.getAttribute("role") !== "treeitem" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return false;
  const open = row.getAttribute("aria-expanded");
  const chevron = row.querySelector<HTMLElement>("[data-slot=tree-chevron]");
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROWS)];
  const at = rows.indexOf(row);
  const level = levelOf(row);
  if (event.key === "Enter" || event.key === " ") row.click();
  else if (event.key === "ArrowRight" && open === "false") chevron?.click();
  else if (event.key === "ArrowRight" && open === "true" && rows[at + 1] && levelOf(rows[at + 1]!) > level) rows[at + 1]!.focus();
  else if (event.key === "ArrowLeft" && open === "true") chevron?.click();
  else if (event.key === "ArrowLeft") rows.slice(0, at).findLast((each) => levelOf(each) < level)?.focus();
  else return false;
  event.preventDefault();
  return true;
}

const levelOf = (row: HTMLElement) => Number(row.getAttribute("aria-level") ?? 1);
