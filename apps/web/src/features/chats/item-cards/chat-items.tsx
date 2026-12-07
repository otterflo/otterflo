import type { ComponentProps, ComponentType, ReactNode } from "react";
import type { Components, ExtraProps, Options } from "react-markdown";
import { cn } from "@otterflo/ui/lib/utils";
import { useChatItems } from "./item-context";
import type { ItemShape } from "./item-card";
import { itemFromHref } from "./item-links";
import { markItems } from "./item-marks";
import { LinkedItem, PathItem, TaskItem } from "./item-resolve";

/*
 * Item cards in chat answers: ChatMarkdown's override of the app's Markdown parts
 * (lib/markdown/renderer.tsx). The rehype step (./item-marks.ts) says where an item may be; these
 * parts draw a card or a chip there when it is one the person can see, and what was written
 * otherwise. Other Markdown (task descriptions, comments) never gets them.
 */

type Part<Tag extends "a" | "p" | "li" | "code"> = ComponentType<ComponentProps<Tag> & ExtraProps>;

/** What the rehype step wrote on an element: `dataItem`, `dataItemKey`… */
const mark = (props: ExtraProps, name: string): string | undefined => {
  const value = props.node?.properties?.[name];
  return typeof value === "string" ? value : undefined;
};

/** Props without the step's marks, for the app's own part. */
function unmarked<T extends object>(props: T): T {
  const rest = { ...props } as Record<string, unknown>;
  for (const key of ["data-item", "data-item-holder", "data-item-key", "data-item-path"]) delete rest[key];
  return rest as T;
}

/** The rehype step for a workspace, with its teams' task prefixes. Keep the list stable per answer. */
export function itemPlugins(place: Parameters<typeof itemFromHref>[1], prefixes: ReadonlySet<string>): Options["rehypePlugins"] {
  return [[markItems, { isItem: (href: string) => itemFromHref(href, place) !== null, prefixes }]] as Options["rehypePlugins"];
}

/** A marked link: the item's card or chip, or the link as the app draws links. */
function ItemAnchor({ shape, href, fallback }: { shape: ItemShape; href: string | undefined; fallback: ReactNode }) {
  const items = useChatItems();
  const item = items ? itemFromHref(href, items.place) : null;
  if (!item) return fallback;
  return <LinkedItem item={item} shape={shape} fallback={fallback} />;
}

/** A task key or a path an agent wrote without a link: a chip, or the text as written. */
function FallbackChip({ taskKey, path, fallback }: { taskKey?: string; path?: string; fallback: ReactNode }) {
  const items = useChatItems();
  if (!items) return fallback;
  if (taskKey) return <TaskItem taskId={taskKey} shape="chip" fallback={fallback} />;
  if (path) return <PathItem path={path} shape="chip" fallback={fallback} />;
  return fallback;
}

/**
 * The parts with item cards: given the app's parts, the ones chat answers use. Stable (a module
 * function), so the renderer keeps its parts; what changes is read from ChatItemsContext.
 */
export function chatItemParts(parts: Components): Components {
  const A = parts.a as Part<"a">;
  const P = parts.p as Part<"p">;
  const Li = parts.li as Part<"li">;
  const Code = parts.code as Part<"code">;
  return {
    ...parts,
    a: (props) => {
      const shape = mark(props, "dataItem");
      const plain = <A {...unmarked(props)} />;
      if (shape !== "card" && shape !== "chip") return plain;
      return <ItemAnchor shape={shape} href={props.href} fallback={plain} />;
    },
    // A paragraph of cards is a block: cards are not phrasing content.
    p: (props) =>
      mark(props, "dataItemHolder") !== undefined ? (
        <div className={cn("flex flex-col items-start gap-1.5 text-sm leading-5", props.className)}>{props.children}</div>
      ) : (
        <P {...props} />
      ),
    // A bullet holding a card loses its bullet; a numbered item keeps its number.
    li: (props) =>
      mark(props, "dataItemHolder") === "ul" ? (
        <li className={cn("-ml-5 list-none text-sm leading-5", props.className)}>{props.children}</li>
      ) : (
        <Li {...unmarked(props)} />
      ),
    code: (props) => {
      const taskKey = mark(props, "dataItemKey");
      const path = mark(props, "dataItemPath");
      const plain = <Code {...unmarked(props)} />;
      return taskKey || path ? <FallbackChip taskKey={taskKey} path={path} fallback={plain} /> : plain;
    },
    span: (props) => {
      const taskKey = mark(props, "dataItemKey");
      const { node: _node, ...rest } = unmarked(props);
      return taskKey ? <FallbackChip taskKey={taskKey} fallback={<>{props.children}</>} /> : <span {...rest} />;
    },
  };
}
