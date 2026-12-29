import { CUT_PART } from "@otterflo/ui/lib/cut-text"

/** Enough for an ending and what stands before it: `-row-10.tsx`, `limit.spec.ts`. */
const END = 11

/** Where a file's name may be cut: its start gives way, its end stays. A short one is left whole. */
export const splitName = (name: string): [start: string, end: string] => {
  const letters = [...name]
  return letters.length > END + 6 ? [letters.slice(0, -END).join(""), letters.slice(-END).join("")] : [name, ""]
}

/**
 * A file's name that loses its middle and not its end when there is no room, since the end is what tells
 * one from the other: `customer-list…-row-10.tsx`. Inside whatever cuts its text (`truncate`). Say the name
 * in an `aria-label` too: a screen reader would hear two words.
 */
function FileName({ name }: { name: string }) {
  const [start, end] = splitName(name)
  if (!end) return name
  return (
    <span className="flex min-w-0 whitespace-pre">
      <span {...CUT_PART} className="min-w-0 truncate">
        {start}
      </span>
      <span className="shrink-0">{end}</span>
    </span>
  )
}

export { FileName }
