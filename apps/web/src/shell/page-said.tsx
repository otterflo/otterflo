import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { focusPage } from "@/features/chats/beside/keep-keyboard";

/*
 * Moving about without a mouse. A page that opens leaves the keyboard nowhere, because the row that led to
 * it is gone, and a screen reader hears nothing. So the page's name is said, and Tab goes on from its top.
 */

/** What the page in view calls itself: its title, or where it says it is. Null while it is still loading. */
export function pageName(within: ParentNode = document): string | null {
  const page = within.querySelector("main:not([hidden], [inert])");
  const named = page ? (page.querySelector("h1") ?? page.querySelector("[data-slot=crumbs] li:last-child")) : within.querySelector("[data-pane=chat] h2 button > :first-child");
  return named?.textContent?.trim() || null;
}

/** How often to look for a page's name, and for how long: some come over the network. */
const LOOK = { every: 150, times: 16 };

export function PageSaid() {
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  const [said, setSaid] = useState("");
  const last = useRef(pathname);
  const byKeyboard = useRef(false);

  useEffect(() => {
    const onKey = () => void (byKeyboard.current = true);
    const onPointer = () => void (byKeyboard.current = false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    let looked = 0;
    const look = () => {
      const name = pageName();
      if (!name && ++looked < LOOK.times) return void (timer = setTimeout(look, LOOK.every));
      // Unless the page put it somewhere itself, or a person went on meanwhile.
      if (byKeyboard.current && (document.activeElement === null || document.activeElement === document.body)) focusPage();
      if (name) setSaid(name);
    };
    let timer = setTimeout(look, LOOK.every);
    return () => clearTimeout(timer);
  }, [pathname]);

  return (
    <p role="status" className="sr-only">
      {said}
    </p>
  );
}

/** The first thing Tab comes to: past the left menu and the side panel. Seen only with the keyboard on it. */
export function ToThePage() {
  return (
    <a
      href="#page"
      onClick={(event) => {
        event.preventDefault();
        focusPage();
      }}
      className="sr-only rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
    >
      Go to the page
    </a>
  );
}
