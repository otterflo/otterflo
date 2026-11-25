/**
 * Whether this page is switching accounts itself. When another window (the menu bar extra)
 * switches accounts, the workbench loads afresh as the new account; when this page did it, it
 * already knows where it is going.
 */
let switching = false;

export function markSwitching(): void {
  switching = true;
}

export function isSwitching(): boolean {
  return switching;
}

/** Whether a page showing `shownUserId` should reload for an account change to `activeUserId`. */
export function reloadForAccountChange(shownUserId: string, activeUserId: string | null, switchingHere: boolean): boolean {
  return !switchingHere && activeUserId !== null && activeUserId !== shownUserId;
}
