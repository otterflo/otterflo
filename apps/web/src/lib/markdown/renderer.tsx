import { memo, useContext, useLayoutEffect, useMemo, useRef, type ComponentProps } from "react";
import ReactMarkdown, { type Components, type ExtraProps, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { HugeiconsIcon, Image01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { AppLinksContext, isPlainClick } from "./app-links";
import { remarkHtmlWords } from "./html-words";
import { MARKDOWN_BODY, markdownSize, type MarkdownSize } from "./size";
import { decideImage, imageOrigins, markdownUrlTransform, type ImagePolicy } from "./urls";

/*
 * Markdown that people and agents write, made safe to show: agent answers in chats, task
 * descriptions and comments. Reading text at 13px on a 20px line (docs/design.md), small
 * headings, gray bullets, the system monospace for code blocks, 28px table rows.
 *
 * - Raw HTML is ignored (in a chat its words stay: ./html-words.ts), and links keep react-markdown's
 *   URL check (no `javascript:`); they open
 *   in a new tab with no referrer, except links to the workspace's items inside a workspace,
 *   which open in this tab where they open from the activity it shows (./app-links.ts).
 * - Images load only from the app, the storage service, `data:` and `blob:` (./urls.ts). Any
 *   other image is a link showing its host, so text can't make the browser call out on its own.
 * - Checklist items (`- [ ]`) draw the kit checkbox where the bullet would be. It ticks only
 *   when the caller passes `onToggleTask`; otherwise the list is read-only.
 * - Keyboard focus is one shade darker, never a browser ring.
 *
 * Load it through `Markdown` (./index.tsx), which keeps react-markdown out of the main bundle.
 */

export interface MarkdownProps {
  text: string;
  className?: string;
  /** Origins images may load from. Default: the app's and the storage service's. */
  imageOrigins?: readonly string[];
  /** Resolves relative URLs. Default: the page's own address. */
  base?: string;
  /**
   * Makes checklist items tickable: called with the item's 1-based line in `text`, for the caller
   * to flip `[ ]` and `[x]` there. Without it, checklists are read-only.
   */
  onToggleTask?: (line: number) => void;
  /**
   * Draws some elements another way (chat answers' item cards, features/chats/item-cards): given
   * the app's parts, returns the parts to use. Keep it stable: a new one redraws every element.
   */
  components?: (parts: Components) => Components;
  /** Rehype plugins that run before the parts draw, such as marking item links. Keep the list stable. */
  rehypePlugins?: Options["rehypePlugins"];
  /** How large it reads (./size.ts); `compact` without it. */
  size?: MarkdownSize;
  /** The same as `size="reading"`. */
  reading?: boolean;
}

type HastElement = NonNullable<ExtraProps["node"]>;
type HastChild = HastElement["children"][number];

const isElement = (child: HastChild | undefined, tagName: string): child is HastElement =>
  child?.type === "element" && child.tagName === tagName;

/** The GFM checkbox of a checklist item: first in the item, or in its first paragraph. */
function taskCheckbox(item: HastElement): HastElement | null {
  const first = item.children.find((child) => child.type === "element");
  const holder = isElement(first, "p") ? first.children : item.children;
  const input = holder.find((child): child is HastElement => isElement(child, "input"));
  return input && input.properties.type === "checkbox" ? input : null;
}

/** The item's own words, without its nested lists: the checkbox's name. */
function itemText(node: HastChild): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element" || node.tagName === "ul" || node.tagName === "ol") return "";
  return node.children.map(itemText).join("");
}

const linkClassName =
  "rounded-[2px] text-link underline-offset-4 outline-none hover:underline focus-visible:underline focus-visible:decoration-2";

function pageOrigin(): string {
  const origin = globalThis.location?.origin;
  return origin && origin !== "null" ? origin : "http://localhost";
}

/** A link: the workspace's items open in this tab (./app-links.ts), anything else in a new one. */
function MarkdownLink({ className, href, children, ...props }: ComponentProps<"a">) {
  const app = useContext(AppLinksContext);
  // A link whose URL was removed (`javascript:` and the like) stays as its text.
  if (!href) return <span className={className}>{children}</span>;
  if (app?.opens(href)) {
    return (
      <a
        className={cn(linkClassName, className)}
        href={href}
        {...props}
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          app.open(href);
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a className={cn(linkClassName, className)} href={href} target="_blank" rel="noreferrer noopener" {...props}>
      {children}
    </a>
  );
}

/** A section heading of a whole text (## and a lone bold line): 18/26 semibold, 28px before it (12 gap + 16). */
const SECTION_HEADING = "pt-4 text-[18px] leading-[26px] font-semibold tracking-[-0.01em] text-foreground first:pt-0 [&>strong]:font-semibold";

type HastLike = { type: string; tagName?: string; value?: string; children?: HastLike[] };

/**
 * A paragraph that is a section's name written in bold: its only content is one strong element of
 * plain text, at most 80 characters, not ending like a sentence (". ! ?"). "**Setup**" is;
 * "**Don't push on Fridays.**" and "**Note:** text" aren't.
 */
export function isBoldHeading(node: HastLike): boolean {
  const kids = (node.children ?? []).filter((child) => !(child.type === "text" && !child.value?.trim()));
  if (kids.length !== 1) return false;
  const strong = kids[0]!;
  if (strong.type !== "element" || strong.tagName !== "strong") return false;
  const parts = strong.children ?? [];
  if (!parts.length || parts.some((part) => part.type !== "text")) return false;
  const text = parts.map((part) => part.value ?? "").join("").trim();
  return text.length > 0 && text.length <= 80 && !/[.!?]$/.test(text);
}

export interface ComponentOptions {
  policy: ImagePolicy;
  base: string;
  onToggleTask?: (line: number) => void;
  size?: MarkdownSize;
  reading?: boolean;
}

/** A table's cell with more than a few words in it: wide enough to read, however many columns there are. */
const WORDY = 24;

const lengthOf = (node: HastLike): number =>
  node.type === "text" ? (node.value ?? "").trim().length : (node.children ?? []).reduce((sum, child) => sum + lengthOf(child), 0);

/** How each Markdown element draws. Exported for the tests. */
export function markdownComponents({ policy, base, onToggleTask, ...options }: ComponentOptions): Components {
  const size = markdownSize(options);
  const body = MARKDOWN_BODY[size];
  const chat = size === "chat";
  // A whole text, with headings that stand out: not a list's or a card's.
  const whole = size !== "compact";
  // An item's bullet and a quote's line stand where its own words begin.
  const dir = chat ? "auto" : undefined;
  // A cell breaks between words, so a table with many columns scrolls and none is a letter wide.
  const cell = (node: HastLike | undefined) => (chat ? cn("wrap-break-word", node && lengthOf(node) > WORDY && "min-w-32") : undefined);
  return {
    // A whole text: a section's heading clearly above the text, with 28px before it (the 12px gap
    // and 16 of its own) and none at the top.
    h1: ({ node: _node, className, ...props }) => (
      <h3 className={cn(whole ? "pt-4 text-xl leading-7 font-semibold tracking-[-0.01em] first:pt-0" : "pt-1 text-md leading-5 font-semibold", className)} {...props} />
    ),
    h2: ({ node: _node, className, ...props }) => <h4 className={cn(whole ? SECTION_HEADING : "pt-1 text-sm font-semibold", className)} {...props} />,
    h3: ({ node: _node, className, ...props }) => (
      <h5 className={cn(whole ? "pt-2 font-semibold first:pt-0" : "text-sm font-semibold", size === "reading" && "text-[15px] leading-[22px]", chat && "text-[16px] leading-6", className)} {...props} />
    ),
    h4: ({ node: _node, className, ...props }) => <h6 className={cn(whole ? body : "text-sm", "font-semibold", className)} {...props} />,
    p: ({ node, className, ...props }) =>
      whole && node && isBoldHeading(node) ? (
        // A short line that is all bold ("**Setup**"), as models often write a section's name: read as one.
        <p className={cn(SECTION_HEADING, className)} {...props} />
      ) : (
        <p className={cn(body, className)} {...props} />
      ),
    strong: ({ node: _node, className, ...props }) => <strong className={cn("font-semibold", className)} {...props} />,
    a: ({ node: _node, ...props }) => <MarkdownLink {...props} />,
    img: ({ node: _node, src, alt, title }) => {
      const decision = decideImage(typeof src === "string" ? src : null, policy, base);
      if (decision.load) {
        return (
          <img
            src={decision.src}
            alt={alt ?? ""}
            title={title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="max-h-96 max-w-full rounded-md border border-border"
          />
        );
      }
      const label = alt?.trim() || "Image";
      if (!decision.href) return <span className="text-muted-foreground">{label}</span>;
      // An image from elsewhere: the person can open it, but nothing loads by itself.
      return (
        <a
          href={decision.href}
          target="_blank"
          rel="noreferrer noopener"
          title={decision.href}
          className={cn(linkClassName, "inline-flex max-w-full items-center gap-1 align-bottom")}
        >
          <HugeiconsIcon icon={Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
          <span className="shrink-0 text-muted-foreground">{decision.host}</span>
        </a>
      );
    },
    ul: ({ node: _node, className, ...props }) => (
      <ul className={cn("flex list-disc flex-col gap-1 marker:text-muted-foreground", !chat && "ps-5", whole && "[&_ul]:list-[circle] [&_ul]:pt-1", className)} {...props} />
    ),
    ol: ({ node: _node, className, ...props }) => (
      <ol className={cn("flex list-decimal flex-col gap-1 marker:text-muted-foreground", !chat && "ps-5", whole && "[&_ol]:pt-1 [&_ul]:pt-1", className)} {...props} />
    ),
    li: ({ node, className, children, ...props }) => {
      const checkbox = node ? taskCheckbox(node) : null;
      if (!node || !checkbox) {
        return (
          <li dir={dir} className={cn(body, chat && "ms-5", className)} {...props}>
            {children}
          </li>
        );
      }
      // A checklist item: the box takes the bullet's place (the list's 20px inset), so its text
      // lines up with the other items'.
      const line = node.position?.start.line;
      const toggle = onToggleTask && line ? () => onToggleTask(line) : undefined;
      return (
        <li dir={dir} className={cn("flex list-none items-start gap-1.5", body, chat && "ms-5", className)} {...props}>
          <Checkbox
            checked={checkbox.properties.checked === true}
            disabled={!toggle}
            onCheckedChange={toggle}
            aria-label={itemText(node).replace(/\s+/g, " ").trim() || "Checklist item"}
            className={cn("-ms-5 size-3.5 rounded-[4px]", size === "compact" && "mt-[3px]", size === "reading" && "mt-[4px]", chat && "mt-[5px]")}
          />
          <div className="min-w-0 flex-1">{children}</div>
        </li>
      );
    },
    // GFM's own checkbox: the item above draws the kit's instead.
    input: () => null,
    blockquote: ({ node: _node, className, ...props }) => (
      <blockquote dir={dir} className={cn("border-s-2 border-border ps-3 text-muted-foreground", whole && "flex flex-col gap-2", className)} {...props} />
    ),
    code: ({ node: _node, className, ...props }) => (
      <code
        className={cn(
          "rounded-[4px] border border-border bg-muted px-1 py-px [pre_&]:border-0 [pre_&]:font-mono [pre_&]:bg-transparent [pre_&]:p-0",
          size === "compact" && "text-xs",
          size === "reading" && "text-[13px]",
          // A step below the words it stands in, a heading's too.
          chat && "text-[0.93em]",
          "[pre_&]:text-code",
          className,
        )}
        {...props}
      />
    ),
    pre: ({ node: _node, className, ...props }) => (
      <pre
        className={cn("overflow-x-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-code", className)}
        {...props}
      />
    ),
    table: ({ node: _node, className, ...props }) => (
      <div className="overflow-x-auto">
        <table className={cn("w-full border-collapse text-sm", className)} {...props} />
      </div>
    ),
    th: ({ node, className, ...props }) => (
      <th className={cn("h-7 border-b border-border px-2 text-start text-xs font-medium text-muted-foreground", cell(node), className)} {...props} />
    ),
    td: ({ node, className, ...props }) => <td className={cn("h-7 border-b border-border px-2", chat && "py-1", cell(node), className)} {...props} />,
    hr: ({ node: _node, className, ...props }) => <hr className={cn("border-border", className)} {...props} />,
  };
}

const plugins: Options["remarkPlugins"] = [remarkGfm];
/** In a chat nothing of what was written goes missing. */
const chatPlugins: Options["remarkPlugins"] = [remarkGfm, remarkHtmlWords];

/** The Markdown tree with the app's rules. Exported for the tests. */
export function markdownElement(text: string, parts: Components, rehypePlugins?: Options["rehypePlugins"], size: MarkdownSize = "compact") {
  return (
    <ReactMarkdown remarkPlugins={size === "chat" ? chatPlugins : plugins} rehypePlugins={rehypePlugins} components={parts} urlTransform={markdownUrlTransform} skipHtml>
      {text}
    </ReactMarkdown>
  );
}

const MarkdownRenderer = memo(function MarkdownRenderer({
  text,
  className,
  imageOrigins: origins,
  base,
  onToggleTask,
  components,
  rehypePlugins,
  ...options
}: MarkdownProps) {
  const size = markdownSize(options);
  const page = base ?? pageOrigin();
  // The newest handler, read when a box is ticked. The parts depend only on whether ticking is
  // on: new parts would remount every element and drop the focus on the box just ticked.
  const toggleTask = useRef(onToggleTask);
  useLayoutEffect(() => {
    toggleTask.current = onToggleTask;
  });
  const tickable = Boolean(onToggleTask);
  const parts = useMemo(() => {
    const own = markdownComponents({
      policy: { origins: origins ?? imageOrigins([pageOrigin(), env.storageUrl]) },
      base: page,
      onToggleTask: tickable ? (line) => toggleTask.current?.(line) : undefined,
      size,
    });
    return components ? components(own) : own;
  }, [origins, page, tickable, components, size]);
  return (
    <div className={cn("flex min-w-0 flex-col break-words text-foreground", size === "compact" ? "gap-2.5" : "gap-3", MARKDOWN_BODY[size], className)}>
      {markdownElement(text, parts, rehypePlugins, size)}
    </div>
  );
});

export default MarkdownRenderer;
