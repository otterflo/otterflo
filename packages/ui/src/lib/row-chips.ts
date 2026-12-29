/**
 * For a row that turns gray under the pointer, with the keyboard on it and while a menu of it is open. A gray
 * tag or mark is as gray as that, so there it is a step stronger.
 */
export const ROW_CHIPS =
  "hover:[--chip:var(--secondary-hover)] has-[:focus-visible]:[--chip:var(--secondary-hover)] has-[[data-popup-open]]:[--chip:var(--secondary-hover)] data-popup-open:[--chip:var(--secondary-hover)]"
