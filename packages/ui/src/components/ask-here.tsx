"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowUp02Icon, Image01Icon } from "@hugeicons/core-free-icons"

import { Kbd } from "@otterflo/ui/components/kbd"
import { Spinner } from "@otterflo/ui/components/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip"
import { composing } from "@otterflo/ui/lib/composing"
import { giveFocusBack } from "@otterflo/ui/lib/focus-back"
import { growWithWords } from "@otterflo/ui/lib/grow-field"

/*
 * The small message box that floats at the thing you pointed at. What is typed here goes to the same
 * chat as the big box. It grows with its text. ↵ sends, ⇧↵ starts a new line, Esc puts it away. While
 * you type here, ⌘↵ and Esc are this box's and never a button's on the page around it.
 */

const ICON_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50"

const isSendKey = (event: React.KeyboardEvent) => event.key === "Enter" && (event.metaKey || event.ctrlKey)

/** Stands before the field, so it is there when the field takes the keyboard. */
function FocusBack() {
  const ref = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const box = ref.current?.closest("form")
    return box ? giveFocusBack(box) : undefined
  }, [])
  return <span ref={ref} hidden />
}

/** Stands after the field and keeps it as high as its words, where `field-sizing-content` alone doesn't. */
function Grow({ words }: { words: string }) {
  const ref = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const field = ref.current?.previousElementSibling
    return field instanceof HTMLTextAreaElement ? growWithWords(field) : undefined
  }, [words])
  return <span ref={ref} hidden />
}

function AskHere({
  value,
  onChange,
  onSend,
  onCancel,
  sending = false,
  placeholder,
  label = placeholder,
  onAddImage,
  mic,
  arrow = false,
  size = "pop",
  autoFocus,
  inputRef,
  className,
  onKeyDown,
  onKeyDownCapture,
  ...props
}: Omit<React.ComponentProps<"form">, "onChange" | "onSubmit" | "children"> & {
  value: string
  onChange: (value: string) => void
  /** ↵ and the round button, once there are words. The box keeps them until `value` changes. */
  onSend: () => void
  /** Esc. */
  onCancel?: () => void
  /** The message is on its way: the words stay, and nothing more goes out. */
  sending?: boolean
  placeholder: string
  /** The field's name for screen readers, when the placeholder isn't it. */
  label?: string
  /** Shows the image button. */
  onAddImage?: () => void
  /** The app's own mic, a 28px button. */
  mic?: React.ReactNode
  /** On a design: a point at the top edge, this many pixels from the left, or in the middle. */
  arrow?: number | boolean
  /** `pop` floats, as wide as what holds it, up to 440. `page` lies on the page: a line 282 wide and 46 high, for the first thing to ask on an empty one. */
  size?: "pop" | "page"
  autoFocus?: boolean
  inputRef?: React.Ref<HTMLTextAreaElement>
}) {
  const canSend = value.trim() !== "" && !sending
  const pointsUp = arrow !== false
  const onPage = size === "page"

  return (
    <form
      data-slot="ask-here"
      aria-busy={sending || undefined}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSend()
      }}
      onKeyDownCapture={(event) => {
        onKeyDownCapture?.(event)
        if (composing(event.nativeEvent)) return
        // Taken on its way down: a button's shortcut listens on what is around this box, so it hears the key before the handlers below do.
        if (isSendKey(event) || (event.key === "Escape" && onCancel)) event.preventDefault()
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (composing(event.nativeEvent)) return
        if (isSendKey(event)) {
          event.stopPropagation()
          if (canSend) onSend()
        } else if (event.key === "Escape" && onCancel) {
          // Only the box goes away, not the page or the dialog behind it.
          event.stopPropagation()
          onCancel()
        }
      }}
      className={cn(
        "relative flex items-end rounded-[14px] border bg-card text-start text-foreground",
        onPage
          ? "min-h-[46px] w-[282px] max-w-full gap-2 border-input py-[7px] pr-2 pl-3.5"
          : "min-h-[50px] w-full max-w-[440px] gap-3 py-2 pr-[9px] pl-4 shadow-popover",
        // On a design its edge is a step stronger, and so is the line of its point.
        !onPage && (pointsUp ? "border-ask-edge" : "border-line-raised"),
        className
      )}
      {...props}
    >
      <FocusBack />
      {pointsUp ? (
        <svg
          aria-hidden
          viewBox="0 0 30 15"
          className="pointer-events-none absolute -top-3.5 h-[15px] w-[30px]"
          style={{ left: arrow === true ? "calc(50% - 15px)" : arrow - 16 }}
        >
          <path className="fill-card" d="M2 13.5L13.2 2.3a2.55 2.55 0 0 1 3.6 0L28 13.5V15H2Z" />
          <path className="stroke-ask-edge" fill="none" d="M2 13.5L13.2 2.3a2.55 2.55 0 0 1 3.6 0L28 13.5" />
        </svg>
      ) : null}
      <textarea
        ref={inputRef}
        dir="auto"
        rows={1}
        value={value}
        readOnly={sending}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Enter also ends a word being composed, in Japanese for one.
          if (event.key !== "Enter" || event.shiftKey || event.altKey || isSendKey(event) || composing(event.nativeEvent)) return
          event.preventDefault()
          if (canSend) onSend()
        }}
        className={cn(
          "field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent caret-primary outline-none placeholder:text-muted-foreground",
          onPage ? "min-h-[30px] py-1 text-sm leading-[22px]" : "min-h-8 py-[5px] text-[15px] leading-[22px]"
        )}
      />
      <Grow words={value || placeholder} />
      <span className={cn("flex shrink-0 items-center gap-3", onPage ? "min-h-[30px]" : "min-h-8")}>
        {onAddImage ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button type="button" aria-label="Add an image" onClick={onAddImage} disabled={sending} className={cn(ICON_BUTTON, "-mx-1.5")}>
                  <HugeiconsIcon icon={Image01Icon} strokeWidth={1.5} aria-hidden className="size-4" />
                </button>
              }
            />
            <TooltipContent>Add an image</TooltipContent>
          </Tooltip>
        ) : null}
        {mic ? <span className="-mx-1.5 flex items-center">{mic}</span> : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="submit"
                aria-label={sending ? "Sending" : "Send"}
                disabled={!canSend}
                className={cn(
                  "flex shrink-0 items-center justify-center rounded-full bg-send text-send-foreground transition-colors outline-none hover:bg-send/85 focus-visible:bg-send/85 disabled:pointer-events-none disabled:bg-send-empty disabled:text-send-empty-foreground",
                  onPage ? "size-[30px]" : "size-8"
                )}
              >
                {sending ? <Spinner variant="current" aria-hidden /> : <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} aria-hidden className="size-4" />}
              </button>
            }
          />
          <TooltipContent>
            Send
            <Kbd keys="enter" />
          </TooltipContent>
        </Tooltip>
      </span>
    </form>
  )
}

export { AskHere }
