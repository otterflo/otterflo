/**
 * Gives the keyboard to what `from` stands in, the design or a row of its layers: for a field, a menu or a
 * text that is done with it. Left alone it would be nowhere, and the next key with it.
 */
export function giveKeyboardBack(from: Element | null | undefined): void {
  const around = from?.closest<HTMLElement>("[tabindex]");
  if (around) around.focus({ preventScroll: true });
  else (document.activeElement as HTMLElement | null)?.blur?.();
}
