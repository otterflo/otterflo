"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon } from "@/components/icons";

/** Copies `text` to the clipboard, and shows a check for a moment after. */
export function CopyButton({
  text,
  label,
  tone = "light",
  className,
}: {
  text: string;
  label: string;
  tone?: "light" | "dark";
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const color = tone === "dark" ? "var(--color-dark-muted-foreground)" : "var(--color-muted-foreground)";

  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
      className={`flex shrink-0 items-center justify-center transition-colors ${
        tone === "dark"
          ? "bg-dark-muted hover:bg-dark-accent focus-visible:bg-dark-accent"
          : "hover:bg-accent focus-visible:bg-accent"
      } ${className ?? ""}`}
    >
      {copied ? <CheckIcon size={16} color={color} /> : <CopyIcon size={tone === "dark" ? 15 : 16} color={color} />}
    </button>
  );
}
