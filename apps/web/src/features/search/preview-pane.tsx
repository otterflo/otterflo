import { useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useEffect, useMemo, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { Markdown } from "@/lib/markdown";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { fileTextQuery } from "@/features/files/content";
import { fileKind } from "@/features/files/file-kinds";
import { findSkillFile } from "@/features/files/display-name";
import { designOf, skillOf } from "@/features/files/open-node";
import { AnyDesignPreview } from "@/features/design/kinds/kind-preview";
import { splitFrontMatter } from "@/features/tasks/project-files";
import { taskQuery } from "@/features/tasks/queries";
import { SourceIcon } from "./answer-panel";
import type { AnswerSource } from "./answers-api";
import { ResultIcon } from "./kind-icon";
import { passageRange, showPassage } from "./passage";
import { folderLabel, resultTitle } from "./search-state";
import type { SearchResult } from "./api";

/*
 * The preview pane (W140, right; idea 4), beside the ⌘K palette's rows in a wide window: the
 * highlighted result, or the source of a picked citation,
 * as the thing reads — a Markdown file or a task's description rendered, other text as text, a
 * design by its preview (its artboards and facts), anything else by its passage — with the cited
 * passage (or the result's snippet) highlighted and scrolled to. Open (↵) opens it where it lives.
 */

/** What the pane shows: a result the keys selected, or a source an answer cites. */
export type PreviewTarget = { kind: "result"; result: SearchResult } | { kind: "source"; source: AnswerSource };

/** Text files this size and smaller load in the pane; larger ones show their passage. */
const MAX_PREVIEW_BYTES = 512 * 1024;

interface PreviewItem {
  kind: AnswerSource["kind"];
  title: string;
  path: string | null;
  nodeId: string | null;
  taskId: string | null;
  teamId: string | null;
  status: string | null;
  /** What to highlight: the cited passage, or the result's snippet. */
  passage: string;
}

function itemOf(target: PreviewTarget): PreviewItem {
  if (target.kind === "source") {
    const { source } = target;
    return { kind: source.kind, title: source.title, path: source.path, nodeId: source.nodeId, taskId: source.taskId, teamId: source.teamId, status: source.status, passage: source.passage };
  }
  const { result } = target;
  return {
    kind: result.kind,
    title: resultTitle(result),
    path: result.path,
    nodeId: result.nodeId,
    taskId: result.taskId,
    teamId: result.teamId,
    status: result.status,
    passage: result.snippet.map((part) => part.text).join("").replace(/…/g, " "),
  };
}

/** The passage, as a quote: for what the pane can't show whole. */
function PassageBlock({ passage, note }: { passage: string; note?: string }) {
  return (
    <div className="flex flex-col gap-2">
      {passage.trim() ? (
        <blockquote className="rounded-l-[4px] rounded-r-md border-l-2 border-primary bg-tint px-3 py-2 text-sm leading-5 break-words whitespace-pre-wrap text-foreground">
          {passage.trim()}
        </blockquote>
      ) : null}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

function Loading() {
  return (
    <div aria-hidden className="flex flex-col gap-2.5">
      <Skeleton className="h-3 w-56" />
      <Skeleton className="h-2.5 w-[90%]" />
      <Skeleton className="h-2.5 w-[80%]" />
      <Skeleton className="h-2.5 w-[86%]" />
    </div>
  );
}

/**
 * A file: Markdown rendered, text as text, a design (or a file inside one) by its preview, a skill
 * by its SKILL.md, anything else by its passage.
 */
function FileBody({ item }: { item: PreviewItem }) {
  const tree = useTreeState();
  const design = item.nodeId ? designOf(tree, item.nodeId) : null;
  if (design) return <AnyDesignPreview node={design} embedded />;
  const skill = item.nodeId && tree.nodes.get(item.nodeId)?.kind === "folder" ? skillOf(tree, item.nodeId) : null;
  const page = skill ? findSkillFile(tree, skill.id) : undefined;
  return <TextBody item={page ? { ...item, nodeId: page.id } : item} />;
}

function TextBody({ item }: { item: PreviewItem }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  const node = item.nodeId ? tree.nodes.get(item.nodeId) : undefined;
  const kind = node ? fileKind(node.name, node.mediaType) : null;
  const readable = !!node && (kind === "markdown" || kind === "text" || kind === "csv" || kind === "tsv") && (node.size ?? 0) <= MAX_PREVIEW_BYTES;
  const text = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, item.nodeId ?? "", node?.version ?? null),
    enabled: Boolean(session) && readable,
  });
  const body = useMemo(() => (text.data ? (kind === "markdown" ? splitFrontMatter(text.data.text).body : text.data.text) : null), [text.data, kind]);
  if (!readable) return <PassageBlock passage={item.passage} note="Open it to see all of it." />;
  if (text.isPending) return <Loading />;
  if (body === null) return <PassageBlock passage={item.passage} note="It couldn't be read here. Open it to see it." />;
  if (kind === "markdown") return <Markdown text={body} />;
  return <pre className="font-sans text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{body}</pre>;
}

/** A task: its description, rendered. */
function TaskBody({ item }: { item: PreviewItem }) {
  const { workspace } = useActiveWorkspace();
  const task = useQuery({ ...taskQuery(workspace.id, item.taskId ?? ""), enabled: Boolean(item.taskId) });
  if (!item.taskId) return <FileBody item={item} />;
  if (task.isPending) return <Loading />;
  const description = task.data?.description?.trim();
  if (!description) return <PassageBlock passage={item.passage} />;
  return <Markdown text={description} />;
}

function Body({ item }: { item: PreviewItem }) {
  if (item.kind === "file") return <FileBody item={item} />;
  if (item.kind === "task") return <TaskBody item={item} />;
  return <PassageBlock passage={item.passage} note={item.kind === "chat" ? "From the chat. Open it to read it all." : undefined} />;
}

export function PreviewPane({
  target,
  teamsById,
  onOpen,
  canOpen,
}: {
  target: PreviewTarget | null;
  teamsById: ReadonlyMap<string, Team>;
  onOpen: () => void;
  canOpen: boolean;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const item = target ? itemOf(target) : null;
  const passage = item?.passage ?? "";
  const itemKey = target
    ? target.kind === "source"
      ? `s:${target.source.n}:${target.source.nodeId ?? target.source.chatId ?? target.source.userId}`
      : `r:${target.result.kind}:${target.result.taskId ?? target.result.nodeId ?? target.result.chatId}`
    : "";

  // Highlight the passage once the body has drawn it, and again when it draws more (Markdown loads late).
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !passage.trim()) {
      showPassage(null);
      return;
    }
    let scrolled = false;
    const mark = () => {
      const range = passageRange(body, passage);
      showPassage(range);
      if (range && !scrolled) {
        scrolled = true;
        range.startContainer.parentElement?.scrollIntoView({ block: "center" });
      }
    };
    mark();
    const observer = new MutationObserver(() => mark());
    observer.observe(body, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      showPassage(null);
    };
  }, [itemKey, passage]);

  if (!item || !target) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <p className="text-xs text-muted-foreground">Highlight a file, task or chat to see it here.</p>
      </div>
    );
  }
  const team = item.teamId ? (teamsById.get(item.teamId) ?? null) : null;
  const status = item.kind === "task" && item.status && item.status in taskStatusLabels ? taskStatusLabels[item.status as TaskStatus] : null;
  const place = item.kind === "person" ? item.passage : item.kind === "chat" ? "Chat" : [folderLabel(item.path), status].filter(Boolean).join(" · ");
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border pr-3 pl-4">
        {target.kind === "source" ? <SourceIcon source={target.source} className="size-4" /> : <ResultIcon result={target.result} />}
        <span className="min-w-0 truncate text-sm font-semibold text-foreground">
          {item.kind === "task" && item.taskId ? <span className="mr-1.5 font-normal text-muted-foreground">{item.taskId}</span> : null}
          {item.kind === "file" && target.kind === "result" ? resultTitle(target.result) : item.title}
        </span>
        {team ? <TeamFolderSquare team={team} size={12} plain /> : null}
        {place ? <span className="min-w-0 shrink-[2] truncate text-xs text-muted-foreground">{place}</span> : null}
        <span className="flex-1" />
        {canOpen ? (
          <Button size="sm" onClick={onOpen} className={target.kind === "result" ? "pr-[5px]" : undefined}>
            Open
            {/* ↵ in the palette's field opens the highlighted row, which is this one: the chip says so, without binding a second key. */}
            {target.kind === "result" ? (
              <Kbd variant="inverse" size="xs" aria-hidden>
                ↵
              </Kbd>
            ) : null}
          </Button>
        ) : null}
      </div>
      <div ref={bodyRef} className={cn("min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-10")}>
        {item.kind === "person" ? <p className="text-sm text-foreground">{item.title}</p> : <Body key={itemKey} item={item} />}
      </div>
    </div>
  );
}
