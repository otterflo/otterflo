/*
 * A drag shows itself on the drawn element before anything is saved. When nothing comes of it (Escape,
 * or back where it began), the element gets the look it had, which is its own `style`.
 */

export interface AsDrawn {
  element: Element;
  style: string | null;
}

/** What to keep before a drag changes how an element looks: once for each element, as an agent's change draws new ones in the middle of it. */
export function keptAsDrawn(element: Element, kept: AsDrawn | null): AsDrawn {
  return kept?.element === element ? kept : { element, style: element.getAttribute("style") };
}

export function putBack(kept: AsDrawn | null): void {
  if (!kept) return;
  if (kept.style === null) kept.element.removeAttribute("style");
  else kept.element.setAttribute("style", kept.style);
}
