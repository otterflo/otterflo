"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "@/components/brand";
import { CloseIcon, MenuIcon } from "@/components/icons";

type MenuLink = { label: string; href: string };

/**
 * The phone header's menu (board L02 draws the button, not the open menu): a sheet over the page
 * with the header's links and the early access button.
 */
export function MobileMenu({ links, earlyAccessUrl }: { links: MenuLink[]; earlyAccessUrl: string }) {
  const [open, setOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!open) {
      if (wasOpen.current) openButton.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={openButton}
        type="button"
        className="btn btn-ghost size-10"
        aria-label="Open menu"
        aria-expanded={open}
        aria-controls="mobile-menu"
        onClick={() => setOpen(true)}
      >
        <MenuIcon />
      </button>
      {open ? (
        <div
          id="mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className="fixed inset-0 z-50 flex flex-col bg-background md:hidden"
        >
          <div className="flex h-16 shrink-0 items-center justify-between pr-3 pl-4">
            <span className="flex items-center gap-2">
              <AppIcon id="menu" className="size-[26px]" />
              <span className="font-display text-[20px]/[26px] font-extrabold tracking-[-0.02em]">Otterflo</span>
            </span>
            <button
              ref={closeButton}
              type="button"
              className="btn btn-ghost size-10"
              aria-label="Close menu"
              onClick={() => setOpen(false)}
            >
              <CloseIcon />
            </button>
          </div>
          <nav aria-label="Main" className="flex flex-col px-4 pt-2">
            {links.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                onClick={() => setOpen(false)}
                className="border-b border-border py-4 text-[17px]/6 font-medium transition-colors hover:text-primary-hover focus-visible:text-primary-hover"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="px-4 pt-6">
            <a href={earlyAccessUrl} className="btn btn-primary h-12 w-full text-[16px]/5">
              Get early access
            </a>
          </div>
        </div>
      ) : null}
    </>
  );
}
