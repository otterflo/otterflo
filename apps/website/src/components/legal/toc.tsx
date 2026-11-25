"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRightIcon, ChevronDownIcon, DocIcon, ListIcon } from "@/components/icons";
import type { TocItem } from "@/lib/legal";

/** How far below the top of the window a heading counts as the current section. */
const ACTIVE_LINE = 120;

function useActiveSection(items: TocItem[]) {
  const [active, setActive] = useState(items[0]?.id ?? "");

  useEffect(() => {
    const headings = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => element !== null);
    if (headings.length === 0) return;

    let frame = 0;
    const update = () => {
      frame = 0;
      let current = headings[0].id;
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top <= ACTIVE_LINE) current = heading.id;
        else break;
      }
      // At the very bottom, the last section is current even if its heading never reached the line.
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      if (atBottom) current = headings[headings.length - 1].id;
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [items]);

  return active;
}

type Related = { href: string; label: string } | null;

/** "On this page" (board L03): a sticky list beside the text from 1200px, a collapsed bar above it below. */
export function Toc({ items, related }: { items: TocItem[]; related: Related }) {
  const active = useActiveSection(items);
  const details = useRef<HTMLDetailsElement>(null);

  return (
    <>
      <nav aria-label="On this page" className="sticky top-6 hidden lg:block">
        <div className="flex max-h-[calc(100vh-48px)] flex-col gap-3 overflow-y-auto pt-1">
          <p className="text-[13px]/[18px] font-semibold text-foreground">On this page</p>
          <ul className="flex flex-col">
            {items.map((item) => {
              const current = item.id === active;
              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    aria-current={current ? "location" : undefined}
                    className={`flex min-h-8 items-center border-l-2 py-1.5 pl-3.5 text-[14px]/5 transition-colors ${
                      current
                        ? "border-primary font-medium text-primary"
                        : "border-border text-muted-foreground hover:border-border-focus hover:text-foreground focus-visible:border-border-focus focus-visible:text-foreground"
                    }`}
                  >
                    {item.text}
                  </a>
                </li>
              );
            })}
          </ul>
          {related ? (
            <Link
              href={related.href}
              className="nav-link flex items-center gap-1.5 self-start pt-3 text-[14px]/5 text-muted-foreground"
            >
              <DocIcon />
              {related.label}
              <ArrowUpRightIcon />
            </Link>
          ) : null}
        </div>
      </nav>

      <details ref={details} className="group rounded-lg border border-border bg-white lg:hidden">
        <summary className="flex h-12 cursor-pointer items-center gap-2.5 rounded-lg pr-3 pl-3.5 transition-colors hover:bg-accent focus-visible:bg-accent">
          <ListIcon color="var(--color-foreground)" />
          <span className="text-[15px]/5 font-semibold text-foreground">On this page</span>
          <span className="grow text-right text-[14px]/5 text-muted-foreground">
            {items.length} {items.length === 1 ? "section" : "sections"}
          </span>
          <ChevronDownIcon color="var(--color-muted-foreground)" className="transition-transform group-open:rotate-180" />
        </summary>
        <nav aria-label="On this page" className="border-t border-border px-1.5 py-1.5">
          <ul className="flex flex-col">
            {items.map((item) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  onClick={() => {
                    if (details.current) details.current.open = false;
                  }}
                  className={`flex min-h-10 items-center rounded-md px-2 py-2 text-[15px]/5 hover:bg-accent focus-visible:bg-accent ${
                    item.id === active ? "font-medium text-primary" : "text-foreground"
                  }`}
                >
                  {item.text}
                </a>
              </li>
            ))}
          </ul>
          {related ? (
            <Link
              href={related.href}
              className="flex min-h-10 items-center gap-1.5 rounded-md px-2 py-2 text-[15px]/5 text-muted-foreground hover:bg-accent focus-visible:bg-accent"
            >
              <DocIcon />
              {related.label}
              <ArrowUpRightIcon />
            </Link>
          ) : null}
        </nav>
      </details>
    </>
  );
}
