"use client"

import * as React from "react"
import { cn } from "cn"

import { AskHere } from "@otterflo/ui/components/ask-here"

type EmptyAsk = {
  /** The words that stand in the line, ready to go: "Make tasks from the roadmap". */
  value: string
  /**
   * ↵ and the round button. What the person made of the words. Answered with a promise, the line waits for it: once
   * the words went it is empty, so they don't go a second time, and when they couldn't it still has them.
   */
  onSend: (text: string) => void | Promise<unknown>
  /** The message is on its way: nothing more goes out. */
  sending?: boolean
  /** The line's name for screen readers. */
  label?: string
  /** What was typed in it, for a page that keeps it: null while the first words stand there. */
  typed?: string | null
  onTyped?: (words: string | null) => void
}

const isField = (target: EventTarget): target is HTMLTextAreaElement => target instanceof HTMLTextAreaElement

/**
 * One line to type in, with words already in it. Send works at once. When someone goes into it, all of the
 * words are picked, so typing replaces them; what they typed themselves stays as they left it. Emptied, it
 * still says the first words, quietly.
 */
function AskLine({ value, onSend, sending = false, label = "What to ask for", typed: kept, onTyped }: EmptyAsk) {
  const [own, setOwn] = React.useState<string | null>(null)
  const typed = onTyped ? (kept ?? null) : own
  const setTyped = onTyped ?? setOwn
  const [going, setGoing] = React.useState(false)
  const text = typed ?? value

  const send = async () => {
    const went = onSend(text.trim())
    if (!went) return
    setGoing(true)
    try {
      await went
      setTyped("")
    } catch {
      // Whoever sends them says why they couldn't go.
    } finally {
      setGoing(false)
    }
  }

  return (
    <AskHere
      size="page"
      value={text}
      onChange={setTyped}
      onSend={() => void send()}
      sending={sending || going}
      placeholder={value}
      label={label}
      onFocus={({ target }) => {
        if (typed === null && isField(target)) target.select()
      }}
      onMouseDown={(event) => {
        // The click that brings the cursor would put it between two letters and undo the pick.
        if (typed !== null || !isField(event.target) || event.target === document.activeElement) return
        event.preventDefault()
        event.target.focus()
      }}
    />
  )
}

/**
 * A page with nothing on it yet: one picture, one line, and the one thing to do next. `icon` is a large
 * `ColorIcon` (72), `picture` a drawing or one of the otter's pictures; never both. `ask` is a line to
 * type in, for a page that an agent can fill: its words, or a line of the app's own made with `AskLine`. It
 * fills the page it is on, and stands in the middle. While the page still loads, show nothing: this says
 * there is nothing.
 */
function EmptyState({
  icon,
  picture,
  title,
  as: Heading = "h2",
  note,
  ask,
  action,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "title" | "children"> & {
  icon?: React.ReactNode
  picture?: React.ReactNode
  /** What is missing, in a few words: "No chats yet". */
  title: React.ReactNode
  /** The title's level: `h1` where the page has no other name. */
  as?: "h1" | "h2" | "h3"
  note?: React.ReactNode
  /** Starts a chat about it: a line with words already in it, in place of a button. */
  ask?: EmptyAsk | React.ReactElement
  /** The page's one filled button, or anything else that is the next thing to do. Under `ask` when there are both. */
  action?: React.ReactNode
}) {
  return (
    <div data-slot="empty-state" className={cn("flex flex-1 flex-col items-center justify-center px-6 py-10 text-center", className)} {...props}>
      {picture ? (
        <div aria-hidden className="mb-[18px] flex max-w-full justify-center [&>img]:max-w-full">
          {picture}
        </div>
      ) : icon ? (
        <div aria-hidden className="mb-7 flex justify-center">
          {icon}
        </div>
      ) : null}
      <Heading className="text-[18px] leading-[26px] font-semibold text-balance wrap-anywhere text-foreground">{title}</Heading>
      {note ? <p className="mt-1 max-w-[400px] text-sm text-balance wrap-anywhere text-muted-foreground">{note}</p> : null}
      {ask ? (
        <div className="mt-3.5 flex max-w-full justify-center empty:hidden">{React.isValidElement(ask) ? ask : <AskLine {...ask} />}</div>
      ) : null}
      {action ? <div className="mt-3.5 flex min-h-[46px] max-w-full items-center justify-center gap-2">{action}</div> : null}
    </div>
  )
}

export { AskLine, EmptyState }
export type { EmptyAsk }
