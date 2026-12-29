const oneDecimal = (count: number) => (count < 9.95 ? count.toFixed(1).replace(/\.0$/, "") : String(Math.round(count)))

/** "64", "1.2K", "38K", "1.2M": a line count short enough for a tag. */
export function lineCount(count: number): string {
  if (count < 1000) return String(count)
  return count < 999_500 ? `${oneDecimal(count / 1000)}K` : `${oneDecimal(count / 1_000_000)}M`
}

/** The same count said aloud: "1,204 lines added". */
export const linesSaid = (count: number, what: "added" | "removed") => `${count.toLocaleString("en-US")} ${count === 1 ? "line" : "lines"} ${what}`
