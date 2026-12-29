import { Link } from "@tanstack/react-router";
import { useId, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { ArrowRight01Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Target } from "@/lib/links";

/*
 * What every part of the Guide is made of: its name with one quiet thing to do beside it, one line when
 * there is nothing in it, and a long list that starts with two rows.
 */

/** A part of the Guide. After words there is more room than after rows, which have their own. */
export function GuideSection({ title, note, action, ends = "words", children }: { title: string; note?: ReactNode; action?: ReactNode; ends?: "words" | "rows"; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col not-last:mb-6", ends === "rows" && "not-last:mb-3.5")}>
      <SectionTitle id={id} note={note} action={action}>
        {title}
      </SectionTitle>
      {children}
    </section>
  );
}

const ACTION = "flex items-center gap-[5px] outline-none disabled:pointer-events-none disabled:opacity-50";

const ActionIcon = ({ icon }: { icon: IconSvgElement }) => <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5" />;

/** The one thing to do beside a part's name: Edit, Add. */
export function SectionAction({ icon, children, ...props }: Pick<ComponentProps<"button">, "onClick" | "disabled"> & { icon: IconSvgElement; children: string }) {
  return (
    <button type="button" className={ACTION} {...props}>
      <ActionIcon icon={icon} />
      {children}
    </button>
  );
}

/** The same where it leads to a page of its own: New skill. */
export function SectionLink({ icon, children, search, ...target }: Target & { icon: IconSvgElement; children: string; search?: object }) {
  return (
    <Link className={ACTION} {...target} search={search as never}>
      <ActionIcon icon={icon} />
      {children}
    </Link>
  );
}

/** What a part says when nothing is in it yet. */
export const Nothing = ({ children }: { children: ReactNode }) => <p className="py-1 text-sm text-muted-foreground">{children}</p>;

/** So many rows a list starts with, and so many come at a time after that. */
const FIRST = 2;
const MORE = 50;

/**
 * A list's first rows, and the line that brings the others. Where the address names one of them, and `at`
 * says where it is, the list opens as far as that, once: the reader closes it as any other.
 */
export function useRows<Row>(rows: readonly Row[], named: { id: string | null; at: number } = { id: null, at: -1 }) {
  const [count, setCount] = useState(FIRST);
  const [opened, setOpened] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const found = named.at < 0 ? null : named.id;
  if (found !== opened) {
    setOpened(found);
    setCount(Math.max(count, named.at + 1));
  }
  const rest = Math.max(0, rows.length - count);
  const isOpen = count > FIRST;
  const toggle = ({ detail }: MouseEvent) => {
    if (rest === 0) return setCount(FIRST);
    flushSync(() => setCount(count + MORE));
    // A key's press is a click that counts none: the focus goes on with the first row that came.
    if (detail === 0) list.current?.children[count]?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
  };
  return {
    shown: rows.slice(0, count),
    list,
    /** All of them show. */
    isWhole: rest === 0,
    isOpen,
    /** Null for a list that is short anyway. */
    more: rest > 0 || isOpen ? <MoreLine onClick={toggle}>{rest > 0 ? `${rest} more` : "Show less"}</MoreLine> : null,
  };
}

function MoreLine({ onClick, children }: { onClick: (event: MouseEvent) => void; children: string }) {
  const isMore = children !== "Show less";
  return (
    <button
      type="button"
      aria-expanded={!isMore}
      onClick={onClick}
      className="-ml-2 flex h-10 items-center gap-1.5 self-start rounded-md px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
    >
      {children}
      {isMore ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" /> : null}
    </button>
  );
}
