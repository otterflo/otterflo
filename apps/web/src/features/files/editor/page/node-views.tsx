import { useQuery } from "@tanstack/react-query";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, Copy01Icon, HugeiconsIcon, Image01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { imageOrigins } from "@/lib/markdown/urls";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { fileBlobQuery, useObjectUrl } from "../../content";
import { fileRole } from "../../display-name";
import { MemoryCommentChip } from "@/features/memory/comment-chip";
import { commentDisplay } from "@/features/memory/page-plugins";
import { usePage } from "./page-context";
import { imageSource } from "./paths";

/*
 * Node views (W66c): code blocks with a language picker and copy, quiet read-only raw blocks
 * that open the Markdown source, raw inline atoms, and images read through storage.
 */

/** The languages the picker offers; anything else written in the file shows as written. */
const LANGUAGES: ReadonlyArray<readonly [string, string]> = [
  ["", "Plain text"],
  ["bash", "Bash"],
  ["css", "CSS"],
  ["diff", "Diff"],
  ["go", "Go"],
  ["html", "HTML"],
  ["java", "Java"],
  ["javascript", "JavaScript"],
  ["json", "JSON"],
  ["markdown", "Markdown"],
  ["python", "Python"],
  ["ruby", "Ruby"],
  ["rust", "Rust"],
  ["sql", "SQL"],
  ["toml", "TOML"],
  ["typescript", "TypeScript"],
  ["xml", "XML"],
  ["yaml", "YAML"],
];

const ALIASES: Record<string, string> = {
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  yml: "yaml",
  md: "markdown",
};

/** The language a code block's info string names: its first word. */
export function languageOf(info: string | null | undefined): string {
  return (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
}

export function languageLabel(info: string | null | undefined): string {
  const language = languageOf(info);
  const known = LANGUAGES.find(([id]) => id === (ALIASES[language] ?? language));
  return known ? known[1] : language || "Plain text";
}

/** The info string with its first word swapped for `language` (the rest, like `title=…`, stays). */
export function withLanguage(info: string | null | undefined, language: string): string | null {
  const rest = (info ?? "").trim().split(/\s+/).slice(1).join(" ");
  const next = [language, rest].filter(Boolean).join(" ");
  return next || null;
}

export function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  // The page's context, not `editor.isEditable`: it re-renders node views when that changes.
  const { editable } = usePage();
  const info = node.attrs.language as string | null;
  const current = ALIASES[languageOf(info)] ?? languageOf(info);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(node.textContent);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy");
    }
  };
  return (
    <NodeViewWrapper className="page-code">
      <div className="flex h-5.5 items-center justify-between" contentEditable={false}>
        {editable ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Language"
                  className="h-5.5 gap-1 bg-background pr-1 pl-1.5 text-muted-foreground hover:bg-background hover:text-foreground focus-visible:bg-background focus-visible:text-foreground aria-expanded:bg-background aria-expanded:text-foreground"
                />
              }
            >
              {languageLabel(info)}
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className="size-3" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="max-h-72 w-44">
              <DropdownMenuRadioGroup
                value={LANGUAGES.some(([id]) => id === current) ? current : "__other"}
                onValueChange={(value) => {
                  if (value !== "__other") updateAttributes({ language: withLanguage(info, String(value)) });
                }}
              >
                {LANGUAGES.map(([id, label]) => (
                  <DropdownMenuRadioItem key={id || "plain"} value={id}>
                    {label}
                  </DropdownMenuRadioItem>
                ))}
                {LANGUAGES.some(([id]) => id === current) ? null : (
                  <DropdownMenuRadioItem value="__other">{languageLabel(info)}</DropdownMenuRadioItem>
                )}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="flex h-5.5 items-center rounded-sm bg-background px-1.5 text-xs font-medium text-muted-foreground">
            {languageLabel(info)}
          </span>
        )}
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copy code" onClick={() => void copy()} />}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Copy code</TooltipContent>
        </Tooltip>
      </div>
      <pre spellCheck={false}>
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

const RAW_LABELS: Record<string, string> = {
  html: "HTML",
  footnote: "Footnote",
  math: "Math",
  definition: "Link reference",
  unknown: "Markdown",
};

/** A block the page keeps exactly as written. A click opens the Markdown source. */
export function RawBlockView({ node, selected }: NodeViewProps) {
  const page = usePage();
  const kind = String(node.attrs.kind);
  // An HTML comment on lines of its own (a memory file's header): Markdown never shows comments,
  // and the page keeps it as written.
  if (String(node.attrs.raw).startsWith("<!--")) return <NodeViewWrapper className="page-raw-comment-block" aria-hidden />;
  const body = (
    <div
      contentEditable={false}
      onClick={page.editable ? page.openSource : undefined}
      className={cn(
        "flex flex-col gap-1 rounded-md border border-dashed border-border px-3 py-2 text-muted-foreground",
        page.editable && "cursor-pointer hover:border-border-focus",
        selected && "border-border-focus bg-muted",
      )}
    >
      <span className="text-xs font-medium">{RAW_LABELS[kind] ?? RAW_LABELS.unknown}</span>
      <pre className="overflow-x-auto font-mono text-xs leading-5 whitespace-pre-wrap">{String(node.attrs.raw)}</pre>
    </div>
  );
  return (
    <NodeViewWrapper className="page-raw" data-raw-kind={kind}>
      {page.editable ? (
        <Tooltip>
          <TooltipTrigger render={body} />
          <TooltipContent>Kept as written. Edit it in Markdown, ⇧⌘M</TooltipContent>
        </Tooltip>
      ) : (
        body
      )}
    </NodeViewWrapper>
  );
}

/**
 * Inline HTML, `[^1]`, `$x$` or `[[Page]]`, kept as written. `<br>` shows as a line break. An HTML
 * comment shows nothing (Markdown never shows comments), though it stays in the file: the caret
 * steps over it, and deleting the line deletes it. In a memory file a fact's metadata comment
 * shows as a quiet chip instead (contracts/memory.md, "In the editor").
 */
export function RawInlineView({ node }: NodeViewProps) {
  const raw = String(node.attrs.raw);
  const tree = useTreeState();
  const page = usePage();
  if (raw.startsWith("<!--")) {
    const chip = commentDisplay(raw, page.node.kind === "file" && fileRole(page.node, tree) === "memory") === "chip";
    return (
      <NodeViewWrapper as="span" className="page-raw-comment" aria-hidden={chip ? undefined : true}>
        {chip ? <MemoryCommentChip raw={raw} editable={page.editable} saveNow={page.saveNow} /> : null}
      </NodeViewWrapper>
    );
  }
  if (/^<br\s*\/?>$/i.test(raw)) {
    return (
      <NodeViewWrapper as="span" className="page-raw-inline-break">
        <br />
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper as="span" className="page-raw-inline" title="Kept as written">
      {raw}
    </NodeViewWrapper>
  );
}

function pageOrigin(): string {
  const origin = globalThis.location?.origin;
  return origin && origin !== "null" ? origin : "http://localhost";
}

/** An image: a file in the workspace through storage, an allowed URL, or a link to elsewhere. */
export function ImageView({ node, selected }: NodeViewProps) {
  const page = usePage();
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const { workspace } = useActiveWorkspace();
  const src = String(node.attrs.src ?? "");
  const alt = String(node.attrs.alt ?? "");
  const source = useMemo(() => {
    const base = pageOrigin();
    return imageSource(src, page.filePath, tree, { origins: imageOrigins([base, env.storageUrl]) }, base);
  }, [src, page.filePath, tree]);
  const fileId = source.kind === "file" ? source.node.id : "";
  const blob = useQuery({
    ...fileBlobQuery(session?.storage as never, workspace.id, fileId, null),
    enabled: Boolean(session) && source.kind === "file",
  });
  const objectUrl = useObjectUrl(blob.data?.blob);
  const url = source.kind === "url" ? source.src : objectUrl;

  let content;
  if (url) {
    content = (
      <img
        src={url}
        alt={alt}
        draggable={false}
        referrerPolicy="no-referrer"
        className={cn("page-image-img", selected && "is-selected")}
      />
    );
  } else if (source.kind === "link") {
    content = (
      <a href={source.href} target="_blank" rel="noreferrer noopener" title={source.href} className="page-image-link">
        <HugeiconsIcon icon={Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{alt || "Image"}</span>
        <span className="shrink-0 text-muted-foreground">{source.host}</span>
      </a>
    );
  } else {
    const missing = source.kind === "missing" || blob.isError;
    content = (
      <span className={cn("page-image-missing", selected && "is-selected")}>
        <HugeiconsIcon icon={Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{missing ? `${alt || "Image"} not found` : alt || "Loading image"}</span>
      </span>
    );
  }
  // The Markdown title (`![alt](photo.png "Caption")`) is the image's caption, under a picture
  // that shows. The alt text stays for screen readers: it is often a file name, not a caption.
  const caption = url ? imageCaption(node.attrs.title) : "";
  return (
    <NodeViewWrapper as="span" className="page-image" data-drag-handle="">
      {content}
      {caption ? (
        <span className="page-image-caption" contentEditable={false}>
          {caption}
        </span>
      ) : null}
    </NodeViewWrapper>
  );
}

/** An image's caption: its Markdown title, trimmed; empty when it has none. */
export function imageCaption(title: unknown): string {
  return typeof title === "string" ? title.trim() : "";
}
