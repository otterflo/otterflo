/** Beside a name or in a quiet line, a bare link or button ("See all") has no look of its own under the pointer and the keyboard. */
export const QUIET_LINKS = "[&_:is(a,button):not([data-slot]):is(:hover,:focus-visible)]:text-foreground"

/** Where such a link has the end of a line to itself, a finger finds it 44 high. Nothing around it moves. */
export const TALL_LINKS = "pointer-coarse:[&_:is(a,button):not([data-slot])]:-my-[13px] pointer-coarse:[&_:is(a,button):not([data-slot])]:py-[13px]"
