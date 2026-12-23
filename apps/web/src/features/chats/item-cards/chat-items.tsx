import { Children, type ComponentProps, type ComponentType, type ReactNode } from "react";
import type { Components, ExtraProps, Options } from "react-markdown";
import { useChatItems } from "./item-context";
import { itemFromHref } from "./item-links";
import { markItems, type MarkOptions } from "./item-marks";
import { LinkedItem, PathItem, TaskItem } from "./item-resolve";
import { recordListKey } from "./records/open-state";
import { parseTaskRange } from "./records/range";
import { RecordItem } from "./records/record-item";
import { RecordList } from "./records/record-list";
import { RecordRowWritten } from "./records/record-row";
import { TaskRangeRecord } from "./records/kinds/task-range-row";

/*
 * Records in chat answers: ChatMarkdown's override of the app's Markdown parts
 * (lib/markdown/renderer.tsx). The rehype step (./item-marks.ts) says where records are; these
 * parts draw a list of them as one card of rows that open in place (./records), a record named in
 * a sentence as a mention, and what was written for anything that isn't a record the person can
 * see. A task's comments get the mentions alone (MentionMarkdown, ../chat-markdown.tsx); pages and
 * task descriptions draw theirs in the editor (features/files/editor/page/smart-links.tsx).
 */

type Part<Tag extends "a" | "li" | "code" | "ul"> = ComponentType<ComponentProps<Tag> & ExtraProps>;

/** What the rehype step wrote on an element: `dataItem`, `dataRecordRow`… */
const mark = (props: ExtraProps, name: string): string | undefined => {
  const value = props.node?.properties?.[name];
  return typeof value === "string" ? value : undefined;
};

const MARKS = ["data-item", "data-item-key", "data-item-path", "data-record", "data-record-row", "data-record-end", "data-record-list", "data-record-key", "data-record-open"];

/** Props without the step's marks, for the app's own part. */
function unmarked<T extends object>(props: T): T {
  const rest = { ...props } as Record<string, unknown>;
  for (const key of MARKS) delete rest[key];
  return rest as T;
}

/** The rehype step for a workspace, with its teams' task prefixes. Keep the list stable per answer. */
export function itemPlugins(
  place: Parameters<typeof itemFromHref>[1],
  prefixes: ReadonlySet<string>,
  options: Pick<MarkOptions, "lists" | "tree"> = {},
): Options["rehypePlugins"] {
  const taskKey = (href: string) => {
    const item = itemFromHref(href, place);
    return item?.kind === "task" ? item.taskId : null;
  };
  return [[markItems, { isItem: (href: string) => itemFromHref(href, place) !== null, taskKey, prefixes, ...options }]] as Options["rehypePlugins"];
}

/** A link in a sentence: the record's mention, or the link as the app draws links. */
function ItemAnchor({ href, fallback }: { href: string | undefined; fallback: ReactNode }) {
  const items = useChatItems();
  const item = items ? itemFromHref(href, items.place) : null;
  if (!item) return fallback;
  return <LinkedItem item={item} shape="mention" fallback={fallback} />;
}

/** A task key or a path an agent wrote without a link: a mention, or the text as written. */
function FallbackMention({ taskKey, path, fallback }: { taskKey?: string; path?: string; fallback: ReactNode }) {
  const items = useChatItems();
  if (!items) return fallback;
  if (taskKey) return <TaskItem taskId={taskKey} shape="mention" fallback={fallback} />;
  if (path) return <PathItem path={path} shape="mention" fallback={fallback} />;
  return fallback;
}

/** A record list: one card, its open rows kept per answer (./records/open-state.ts). */
function AnswerRecordList({ links, openByDefault, children, fallback }: { links: string; openByDefault: boolean; children: ReactNode; fallback: ReactNode }) {
  const items = useChatItems();
  if (!items) return fallback;
  return (
    <RecordList stateKey={recordListKey(items.workspaceId, items.chatId, links)} openByDefault={openByDefault}>
      {children}
    </RecordList>
  );
}

/** A row of a record list: its record's row, or the link and note as written. */
function AnswerRecordRow({ href, end, children }: { href: string; end: string | undefined; children: ReactNode }) {
  const items = useChatItems();
  // The step gave the item two children: the link as written, then the note.
  const [head, ...rest] = Children.toArray(children);
  const note = rest.length ? rest : undefined;
  const fallback = <RecordRowWritten head={head} note={note} />;
  if (!items) return fallback;
  const rowId = end ? `${href} – ${end}` : href;
  if (end) {
    const first = itemFromHref(href, items.place);
    const last = itemFromHref(end, items.place);
    const range = first?.kind === "task" && last?.kind === "task" ? parseTaskRange(first.taskId, last.taskId) : null;
    if (range) return <TaskRangeRecord range={range} rowId={rowId} note={note} fallback={fallback} />;
  }
  const item = itemFromHref(href, items.place);
  return item ? <RecordItem item={item} rowId={rowId} note={note} fallback={fallback} /> : fallback;
}

/**
 * The parts with records: given the app's parts, the ones chat answers use. Stable (a module
 * function), so the renderer keeps its parts; what changes is read from ChatItemsContext.
 */
export function chatItemParts(parts: Components): Components {
  const A = parts.a as Part<"a">;
  const Li = parts.li as Part<"li">;
  const Code = parts.code as Part<"code">;
  // A list of either tag: the app's own part for it, or the record list.
  const list = (Tag: ComponentType<ComponentProps<"ul"> & ExtraProps>) => (props: ComponentProps<"ul"> & ExtraProps) => {
    const links = mark(props, "dataRecordKey");
    const plain = <Tag {...unmarked(props)} />;
    if (links === undefined) return plain;
    return (
      <AnswerRecordList links={links} openByDefault={mark(props, "dataRecordOpen") !== undefined} fallback={plain}>
        {props.children}
      </AnswerRecordList>
    );
  };
  return {
    ...parts,
    a: (props) => {
      const plain = <A {...unmarked(props)} />;
      return mark(props, "dataItem") === "mention" ? <ItemAnchor href={props.href} fallback={plain} /> : plain;
    },
    ul: list(parts.ul as Part<"ul">),
    ol: list(parts.ol as unknown as Part<"ul">) as Components["ol"],
    li: (props) => {
      const href = mark(props, "dataRecordRow");
      if (href === undefined) return <Li {...unmarked(props)} />;
      return (
        <AnswerRecordRow href={href} end={mark(props, "dataRecordEnd")}>
          {props.children}
        </AnswerRecordRow>
      );
    },
    code: (props) => {
      const taskKey = mark(props, "dataItemKey");
      const path = mark(props, "dataItemPath");
      const plain = <Code {...unmarked(props)} />;
      return taskKey || path ? <FallbackMention taskKey={taskKey} path={path} fallback={plain} /> : plain;
    },
    span: (props) => {
      const taskKey = mark(props, "dataItemKey");
      const path = mark(props, "dataItemPath");
      const { node: _node, ...rest } = unmarked(props);
      return taskKey || path ? <FallbackMention taskKey={taskKey} path={path} fallback={<>{props.children}</>} /> : <span {...rest} />;
    },
  };
}
