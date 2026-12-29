import { useMemo, useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { useOnCardPage } from "@/features/chats/waiting-card";
import { framePage, hasPictures, hidesParts } from "./email-frame";

/**
 * An email's HTML version on its card, which most mail apps show in place of the text: as they
 * draw it, in a frame that runs, loads and opens nothing (email-frame.ts), or its code, where
 * nothing can hide.
 */
export function HtmlVersion({ html }: { html: string }) {
  const [code, setCode] = useState(false);
  const doc = useMemo(() => framePage(html), [html]);
  // A page of its own has room to read it in.
  const page = useOnCardPage();
  const missing = [hasPictures(html) ? "Pictures from the web don’t show here." : null, hidesParts(html) ? "Some of this email may be hidden here. The code has all of it." : null].filter(Boolean).join(" ");
  return (
    <>
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0">HTML version. Most mail apps show this one.</span>
        <button type="button" onClick={() => setCode(!code)} className="shrink-0 rounded-[3px] font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline">
          {code ? "Show the email" : "Show the code"}
        </button>
      </div>
      {code ? (
        <pre className={cn("overflow-auto rounded-md border border-line-raised bg-background p-2.5 text-xs leading-4.5 break-words whitespace-pre-wrap text-foreground", page ? "max-h-[480px]" : "max-h-72")}>{html}</pre>
      ) : (
        // Always light, as the page inside it is.
        <iframe title="HTML version" sandbox="" srcDoc={doc} style={{ colorScheme: "light" }} className={cn("w-full rounded-md border border-line-raised bg-white", page ? "h-[480px]" : "h-72")} />
      )}
      {!code && missing ? <span className="text-xs text-muted-foreground">{missing}</span> : null}
    </>
  );
}
