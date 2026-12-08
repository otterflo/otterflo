/**
 * Opens a tree row's menu (its context menu) under the row's ··· button, or at the row for the
 * keyboard's menu key (or ⇧F10): the same menu a right click opens, so there is one menu per row.
 */
export function openRowMenu(element: HTMLElement): void {
  const row = element.closest<HTMLElement>("[role=treeitem]") ?? element;
  const rect = element.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.bottom }));
}
