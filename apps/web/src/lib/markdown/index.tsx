import { Suspense } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { lazyPart } from "../lazy-part";
import type { MarkdownProps } from "./renderer";
import { MARKDOWN_BODY, markdownSize } from "./size";

/*
 * The app's one Markdown renderer for text people and agents write (./renderer.tsx has the
 * rules: no raw HTML, safe links, images only from our own origins). It loads on first use, so
 * react-markdown stays out of the main bundle; until then the text shows as it is.
 */

const Renderer = lazyPart(() => import("./renderer"));

export type { MarkdownProps };
export type { MarkdownSize } from "./size";
export { decideImage, imageOrigins, markdownUrlTransform, type ImageDecision, type ImagePolicy } from "./urls";

export function Markdown(props: MarkdownProps) {
  return (
    <Suspense
      fallback={
        <div className={cn("min-w-0 break-words whitespace-pre-wrap text-foreground", MARKDOWN_BODY[markdownSize(props)], props.className)}>
          {props.text}
        </div>
      }
    >
      <Renderer {...props} />
    </Suspense>
  );
}
