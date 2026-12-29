import { createContext, useContext, useMemo, type ComponentProps, type ComponentType } from "react";
import type { Components, ExtraProps, Options } from "react-markdown";
import { Markdown } from "@/lib/markdown";
import { RecordComing } from "./record-bits";
import { parseRecord, RECORD_LANGUAGE } from "./record-parse";
import { RecordBlock } from "./record-block";

/*
 * Records in chat answers: a fenced block whose language is `record` (```record) draws as a
 * record card (./record-block.tsx) instead of code. This composes with the other parts chat
 * answers use (item cards, ../item-cards/chat-items.tsx): it wraps them and changes only `pre`.
 * A block that isn't a valid record, and any other code block, is drawn by the part it wraps.
 *
 * A record's body (and a row's text) goes through the same renderer with the wrapped parts, as the
 * answer around it: so a record inside a record's body stays code.
 */

type HastNode = NonNullable<ExtraProps["node"]>;
type HastChild = HastNode["children"][number];

const textOf = (node: HastChild): string =>
  node.type === "text" ? node.value : node.type === "element" ? node.children.map(textOf).join("") : "";

/** The text of a `pre` holding a ```record block, or null for any other. */
export function recordBlockText(node: HastNode | undefined): string | null {
  if (!node || node.tagName !== "pre") return null;
  const code = node.children.find((child): child is HastNode => child.type === "element");
  if (!code || code.tagName !== "code") return null;
  const classes: unknown = code.properties.className;
  const list = Array.isArray(classes) ? classes.map(String) : typeof classes === "string" ? classes.split(/\s+/) : [];
  if (!list.includes(`language-${RECORD_LANGUAGE}`)) return null;
  return code.children.map(textOf).join("").trim();
}

/** The answer is being written and ends inside a record's block: the card's place is kept until all of it is there. */
export const RecordComingContext = createContext(false);

type Pre = ComponentType<ComponentProps<"pre"> & ExtraProps>;

function RecordPre({ props, Fallback, inner, rehypePlugins }: { props: ComponentProps<"pre"> & ExtraProps; Fallback: Pre | "pre"; inner?: (parts: Components) => Components; rehypePlugins?: Options["rehypePlugins"] }) {
  const text = recordBlockText(props.node);
  const record = useMemo(() => (text === null ? null : parseRecord(text)), [text]);
  const coming = useContext(RecordComingContext);
  if (text !== null && !record && coming) return <RecordComing />;
  if (text === null || !record) {
    if (Fallback === "pre") {
      const { node: _node, ...rest } = props;
      return <pre {...rest} />;
    }
    return <Fallback {...props} />;
  }
  return <RecordBlock record={record} text={text} renderBody={(body) => <Markdown text={body} components={inner} rehypePlugins={rehypePlugins} size="chat" />} />;
}

/**
 * The parts with record cards, over `inner` (the parts chat answers use otherwise) and the rehype
 * plugins they need for a record's body. Make it once per set of plugins: the renderer redraws
 * every element when its parts change.
 */
export function withRecordParts(inner?: (parts: Components) => Components, rehypePlugins?: Options["rehypePlugins"]): (parts: Components) => Components {
  return (parts) => {
    const own = inner ? inner(parts) : parts;
    const Fallback = (own.pre ?? "pre") as Pre | "pre";
    return { ...own, pre: (props) => <RecordPre props={props} Fallback={Fallback} inner={inner} rehypePlugins={rehypePlugins} /> };
  };
}

/** Record cards over the app's own parts, for answers outside a workspace. */
export const recordParts = withRecordParts();
