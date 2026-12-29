/*
 * What the app's windows share: a dialog, and the small one that asks a question. Radius 16, 24 at the
 * sides, 22 over the title and 20 under the buttons.
 */

/** The box, in the middle of the screen and never at its edge, however wide it wants to be. One higher than the screen scrolls. */
export const WINDOW =
  "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-[18px] overflow-x-hidden overflow-y-auto overscroll-contain rounded-[16px] bg-popover px-6 pt-[22px] pb-5 text-sm text-popover-foreground shadow-dialog duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"

/** The app behind it, faded. */
export const WINDOW_VEIL =
  "fixed inset-0 isolate z-50 bg-scrim duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"

/** A name without a space in it breaks instead of running out of the window. */
export const WINDOW_TITLE = "font-heading text-[18px] leading-[26px] font-semibold tracking-[-0.01em] wrap-break-word text-foreground"

/**
 * The buttons at its end, which stay in view while the rest scrolls. They lie over the window's own
 * padding, which `sticky` counts from: where a window has none (`p-0`), give them `bottom-0 mx-0 mb-0`.
 */
export const WINDOW_FOOT =
  "sticky -bottom-5 z-10 -mx-6 -mb-5 flex flex-col-reverse gap-2 bg-popover px-6 pt-3.5 pb-5 sm:flex-row sm:items-center sm:justify-end [[data-slot$=dialog-header]+&]:pt-0"

/** The line over the buttons. A question that is only its title and a sentence has none. */
export const WINDOW_LINE = "absolute inset-x-6 top-0 border-t border-border [[data-slot$=dialog-header]+*>&]:hidden"
