import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * An agent's answer (W04, W05): Markdown as reading text, 13px on a 20px line (docs/design.md),
 * with small headings, grey bullets, Geist Mono for code, and tables with 28px rows. Links open
 * in a new tab.
 */

const components: Components = {
  h1: ({ node: _node, className, ...props }) => <h3 className={cn("pt-1 text-md leading-5 font-semibold", className)} {...props} />,
  h2: ({ node: _node, className, ...props }) => <h4 className={cn("pt-1 text-sm font-semibold", className)} {...props} />,
  h3: ({ node: _node, className, ...props }) => <h5 className={cn("text-sm font-semibold", className)} {...props} />,
  h4: ({ node: _node, className, ...props }) => <h6 className={cn("text-sm font-semibold", className)} {...props} />,
  p: ({ node: _node, className, ...props }) => <p className={cn("text-sm leading-5", className)} {...props} />,
  strong: ({ node: _node, className, ...props }) => <strong className={cn("font-semibold", className)} {...props} />,
  a: ({ node: _node, className, ...props }) => (
    <a className={cn("text-link underline-offset-4 hover:underline", className)} target="_blank" rel="noreferrer noopener" {...props} />
  ),
  ul: ({ node: _node, className, ...props }) => (
    <ul className={cn("flex list-disc flex-col gap-1 pl-5 marker:text-muted-foreground", className)} {...props} />
  ),
  ol: ({ node: _node, className, ...props }) => (
    <ol className={cn("flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground", className)} {...props} />
  ),
  li: ({ node: _node, className, ...props }) => <li className={cn("text-sm leading-5", className)} {...props} />,
  blockquote: ({ node: _node, className, ...props }) => (
    <blockquote className={cn("border-l-2 border-border pl-3 text-muted-foreground", className)} {...props} />
  ),
  code: ({ node: _node, className, ...props }) => (
    <code
      className={cn(
        "rounded-[4px] border border-border bg-muted px-1 py-px font-mono text-xs [pre_&]:border-0 [pre_&]:bg-transparent [pre_&]:p-0",
        className,
      )}
      {...props}
    />
  ),
  pre: ({ node: _node, className, ...props }) => (
    <pre
      className={cn("overflow-x-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-[18px]", className)}
      {...props}
    />
  ),
  table: ({ node: _node, className, ...props }) => (
    <div className="overflow-x-auto">
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  ),
  th: ({ node: _node, className, ...props }) => (
    <th className={cn("h-7 border-b border-border px-2 text-left text-xs font-medium text-muted-foreground", className)} {...props} />
  ),
  td: ({ node: _node, className, ...props }) => <td className={cn("h-7 border-b border-border px-2", className)} {...props} />,
  hr: ({ node: _node, className, ...props }) => <hr className={cn("border-border", className)} {...props} />,
};

const plugins = [remarkGfm];

export const ChatMarkdown = memo(function ChatMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2.5 text-sm leading-5 break-words text-foreground", className)}>
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
