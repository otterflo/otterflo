import { createContext, use, useMemo, type ComponentType, type HTMLAttributes } from "react";
import type { Components, ExtraProps } from "react-markdown";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import { cn } from "@otterflo/ui/lib/utils";
import { changedLines, type TextHunk } from "@/features/files/diff";
import { Markdown } from "@/lib/markdown";
import { typedLines } from "./typed-lines";

/*
 * What people wrote for their agents, to read: 16 on 26, each line as it was typed, and the bar beside
 * what changed last.
 */

/** What changed last in a text: its lines, and who and when in the bar's words. */
export interface TextMark {
  hunks: readonly TextHunk[];
  label: string;
}

export interface GuideTextProps {
  text: string;
  mark?: TextMark | null;
  /** From a file, where a line that ends isn't a line of its own. */
  isFile?: boolean;
}

export function GuideText({ text, mark = null, isFile = false }: GuideTextProps) {
  const lines = useMemo(() => (isFile ? null : typedLines(text)), [text, isFile]);
  const components = useMemo(() => guideParts(lines ? text : null, lines?.lineOf ?? null, mark), [text, lines, mark]);
  return <Markdown text={lines?.text ?? text} components={components} className="gap-1 text-[16px] leading-[26px] wrap-anywhere" />;
}

type Element = NonNullable<ExtraProps["node"]>;
type PartProps = HTMLAttributes<HTMLElement> & ExtraProps;

/** Where a part of the text stands: in how many lists, and whether what holds it has the bar already. */
const Spot = createContext({ lists: 0, marked: false });

/** How far each list moves its items in. */
const LIST = 20;

/** An empty line was typed before it. A heading has that room already. */
const APART = "mt-2 first:mt-0 [:is(h3,h4,h5,h6)+&]:mt-0";

/** The first and the last line of an element, without the lists inside an item. */
function linesOf({ position, tagName, children }: Element): [number, number] | null {
  if (!position) return null;
  const inner = tagName === "li" ? children.find((child) => child.type === "element" && (child.tagName === "ul" || child.tagName === "ol")) : undefined;
  const { start, end } = position;
  return [start.line, inner?.position ? Math.max(start.line, inner.position.start.line - 1) : end.line];
}

/**
 * The parts of such a text. `typed` is what was typed, where an empty line sets paragraphs apart, and
 * `lineOf` where each line of the Markdown came from; both null for a file. Exported for its tests.
 */
export function guideParts(typed: string | null, lineOf: readonly number[] | null, mark: TextMark | null) {
  const changed = changedLines(mark?.hunks ?? []);
  const typedAt = (line: number) => lineOf?.[line - 1] ?? line;
  const empty = new Set(typed?.split(/\r?\n/).flatMap((line, index) => (line.trim() ? [] : [index + 1])));

  const isChanged = (node: Element | undefined) => {
    const lines = node && linesOf(node);
    if (!lines) return false;
    for (let line = lines[0]; line <= lines[1]; line++) if (changed.has(typedAt(line))) return true;
    return false;
  };
  /** An empty line came before it, so it stands a little further from what is above. In a file every paragraph has one. */
  const isApart = (node: Element | undefined) => {
    const at = node?.position ? typedAt(node.position.start.line) : 1;
    return at > 1 && (typed === null || empty.has(at - 1));
  };

  return (parts: Components): Components => {
    const part = (name: "p" | "li" | "h1" | "h2" | "h3" | "h4" | "pre" | "blockquote" | "table", look: string) => {
      const Part = parts[name] as ComponentType<PartProps>;
      // What scrolls sideways would cut the bar off.
      const isBoxed = name === "pre" || name === "blockquote" || name === "table";
      const spaced = !name.startsWith("h") && name !== "li";
      return function GuidePart({ node, className, children, ...props }: PartProps) {
        const spot = use(Spot);
        const hasBar = !spot.marked && isChanged(node);
        const bar = hasBar && mark ? <ChangedBar label={mark.label} className="absolute inset-y-0.5" style={{ left: -14 - LIST * spot.lists }} /> : null;
        const apart = spaced && spot.lists === 0 && !spot.marked && isApart(node) && APART;
        const inner = hasBar && !spot.marked ? { ...spot, marked: true } : spot;
        if (isBoxed)
          return (
            <Spot value={{ ...inner, marked: true }}>
              <div className={cn("relative", apart)}>
                {bar}
                <Part node={node} className={cn(look, className)} {...props}>
                  {children}
                </Part>
              </div>
            </Spot>
          );
        return (
          <Spot value={inner}>
            <Part node={node} className={cn("relative", look, apart, className)} {...props}>
              {bar}
              {children}
            </Part>
          </Spot>
        );
      };
    };
    const list = (name: "ul" | "ol") => {
      const Part = parts[name] as ComponentType<PartProps>;
      return function GuideList({ node, className, ...props }: PartProps) {
        const spot = use(Spot);
        return (
          <Spot value={{ lists: spot.lists + 1, marked: false }}>
            <Part node={node} className={cn(spot.lists === 0 && isApart(node) && APART, className)} {...props} />
          </Spot>
        );
      };
    };
    const words = "text-[16px] leading-[26px]";
    return {
      ...parts,
      p: part("p", words),
      li: part("li", words),
      ul: list("ul"),
      ol: list("ol"),
      h1: part("h1", "pt-3 text-[18px] leading-[26px] first:pt-0"),
      h2: part("h2", "pt-3 text-[16px] leading-[26px] first:pt-0"),
      h3: part("h3", "pt-2 text-[16px] leading-[26px] font-medium first:pt-0"),
      h4: part("h4", "pt-2 text-[16px] leading-[26px] font-medium first:pt-0"),
      pre: part("pre", ""),
      blockquote: part("blockquote", words),
      table: part("table", ""),
    };
  };
}
