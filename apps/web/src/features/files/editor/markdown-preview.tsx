import { memo, type ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { markdownComponents } from "@/lib/markdown/renderer";
import { imageOrigins, markdownUrlTransform } from "@/lib/markdown/urls";
import type { TextHunk } from "../diff";

/*
 * Markdown preview (W04, document): 13px body at 18px, H1 20, H2 15, H3 13 semibold; tables with
 * 28px rows and a grey 12px header; bullets in grey. Blocks an agent changed sit on the agent
 * tint with an orange line at the left, as the "Risks" section on the board.
 *
 * Files hold text agents write, so the app's Markdown rules hold here too (lib/markdown): raw
 * HTML is ignored, links keep the URL check, and images load only from the app and storage. An
 * image from anywhere else is a link showing its host, so opening a file can't send data out.
 * The editor loads this module on first use, which keeps react-markdown out of the main bundle.
 */

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start: { line: number }; end: { line: number } };
}

/** Wraps runs of top-level blocks that touch a hunk in one tinted section. */
function rehypeAgentChanges(options: { hunks: readonly TextHunk[] }) {
  const { hunks } = options;
  const hunkFor = (node: HastNode): number => {
    if (!node.position) return -1;
    const { start, end } = node.position;
    return hunks.findIndex((hunk) => {
      const last = hunk.start + Math.max(hunk.lines, 1) - 1;
      return hunk.start <= end.line && last >= start.line;
    });
  };
  return (tree: HastNode) => {
    if (hunks.length === 0 || !tree.children) return;
    const out: HastNode[] = [];
    let group: { hunk: number; nodes: HastNode[] } | null = null;
    const flush = () => {
      if (!group) return;
      out.push({
        type: "element",
        tagName: "section",
        properties: { dataAgentChange: "", dataHunkIndex: String(group.hunk) },
        children: group.nodes,
      });
      group = null;
    };
    for (const child of tree.children) {
      const isSpace = child.type === "text" && !child.value?.trim();
      if (isSpace && group) {
        group.nodes.push(child);
        continue;
      }
      const hunk = child.type === "element" ? hunkFor(child) : -1;
      if (hunk === -1) {
        flush();
        out.push(child);
      } else {
        if (!group) group = { hunk, nodes: [] };
        group.nodes.push(child);
      }
    }
    flush();
    tree.children = out;
  };
}

const documentParts: Components = {
  h1: ({ node: _node, className, ...props }) => (
    <h1 className={cn("text-[20px] leading-[26px] font-semibold tracking-[-0.01em]", className)} {...props} />
  ),
  h2: ({ node: _node, className, ...props }) => (
    <h2 className={cn("pt-1.5 text-md leading-[22px] font-semibold", className)} {...props} />
  ),
  h3: ({ node: _node, className, ...props }) => <h3 className={cn("pt-1 text-sm font-semibold", className)} {...props} />,
  h4: ({ node: _node, className, ...props }) => <h4 className={cn("text-sm font-semibold", className)} {...props} />,
  p: ({ node: _node, className, ...props }) => <p className={cn("text-sm", className)} {...props} />,
  ul: ({ node: _node, className, ...props }) => (
    <ul className={cn("flex flex-col gap-1.5 [&_ul]:pt-1.5 [&_ul]:pl-5", className)} {...props} />
  ),
  ol: ({ node: _node, className, ...props }) => (
    <ol className={cn("flex list-decimal flex-col gap-1.5 pl-5 marker:text-muted-foreground", className)} {...props} />
  ),
  li: ({ node: _node, className, children, ...props }) => (
    <li
      className={cn(
        "relative [ul>&]:pl-[18px] [ul>&]:before:absolute [ul>&]:before:left-0 [ul>&]:before:text-muted-foreground [ul>&]:before:content-['•'] [&.task-list-item]:pl-0 [&.task-list-item]:before:content-none",
        className,
      )}
      {...props}
    >
      {children}
    </li>
  ),
  blockquote: ({ node: _node, className, ...props }) => (
    <blockquote className={cn("border-l-2 border-border pl-3 text-muted-foreground", className)} {...props} />
  ),
  hr: ({ node: _node, className, ...props }) => <hr className={cn("border-border", className)} {...props} />,
  pre: ({ node: _node, className, ...props }) => (
    <pre
      className={cn(
        "overflow-x-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-5 [&_code]:bg-transparent [&_code]:p-0",
        className,
      )}
      {...props}
    />
  ),
  code: ({ node: _node, className, ...props }) => (
    <code className={cn("rounded-[4px] bg-muted px-1 py-px font-mono text-[12px]", className)} {...props} />
  ),
  table: ({ node: _node, className, ...props }) => (
    <div className="overflow-x-auto">
      <table className={cn("w-full border-collapse border-t border-border text-left", className)} {...props} />
    </div>
  ),
  th: ({ node: _node, className, ...props }) => (
    <th className={cn("h-7 border-b border-border pr-3 text-xs font-medium text-muted-foreground", className)} {...props} />
  ),
  td: ({ node: _node, className, ...props }) => (
    <td className={cn("h-7 border-b border-border pr-3 text-sm", className)} {...props} />
  ),
  input: ({ node: _node, className, ...props }) => (
    <input className={cn("mr-1.5 translate-y-px accent-primary", className)} {...(props as ComponentProps<"input">)} />
  ),
  section: ({ node: _node, className, ...props }) => (
    <section
      className={cn(
        "-mx-3 flex flex-col gap-1.5 rounded-r-md border-l-2 border-agent bg-agent-tint px-3 pt-2.5 pb-3 scroll-my-12",
        className,
      )}
      {...props}
    />
  ),
};

function pageOrigin(): string {
  const origin = globalThis.location?.origin;
  return origin && origin !== "null" ? origin : "http://localhost";
}

let parts: Components | null = null;

/** The document's look, with lib/markdown's safe links and images. */
function components(): Components {
  if (!parts) {
    const base = pageOrigin();
    const safe = markdownComponents({ policy: { origins: imageOrigins([base, env.storageUrl]) }, base });
    parts = { ...documentParts, a: safe.a, img: safe.img };
  }
  return parts;
}

/** A Markdown document. `hunks` marks what an agent changed (W05 review). */
export const MarkdownPreview = memo(function MarkdownPreview({
  text,
  hunks = [],
  className,
}: {
  text: string;
  hunks?: readonly TextHunk[];
  className?: string;
}) {
  return (
    <article className={cn("flex flex-col gap-3.5 text-sm leading-[18px] text-foreground", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={hunks.length ? [[rehypeAgentChanges, { hunks }]] : []}
        components={components()}
        urlTransform={markdownUrlTransform}
        skipHtml
      >
        {text}
      </ReactMarkdown>
    </article>
  );
});
