import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Element, ElementContent, Root as HastRoot, RootContent as HastContent } from "hast";
import type { Heading, List, Paragraph, Root as MdRoot, RootContent } from "mdast";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { site } from "@/lib/site";

/** The Markdown files in content/legal, by page. */
export type LegalSlug = "terms" | "privacy" | "bot";

export type TocItem = { id: string; text: string };
export type ContactLine = { email: string; label: string };

export type LegalDoc = {
  slug: LegalSlug;
  title: string;
  /** "Last updated November 25, 2026", as written. */
  updated: string | null;
  /** The summary paragraph under the title, as HTML. */
  leadHtml: string | null;
  /** Plain text of the summary, for the page description. */
  leadText: string | null;
  bodyHtml: string;
  /** The H2 sections, in order, for "On this page". */
  toc: TocItem[];
  /** The final "Contact" section's addresses, drawn as the board's contact card. */
  contact: ContactLine[] | null;
};

const contentDir = path.join(process.cwd(), "content", "legal");

function mdText(node: RootContent | MdRoot): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  if ("children" in node) return (node.children as RootContent[]).map(mdText).join("");
  return "";
}

function hastText(node: HastContent | ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(hastText).join("");
  return "";
}

function isHeading(node: RootContent | undefined, depth: number): node is Heading {
  return node?.type === "heading" && node.depth === depth;
}

/** Reads "Label: someone@otterflo.com" list items. Returns null unless every item has that form. */
function contactLines(nodes: RootContent[]): ContactLine[] | null {
  const lists = nodes.filter((node): node is List => node.type === "list");
  if (lists.length !== 1) return null;
  const lines: ContactLine[] = [];
  for (const item of lists[0].children) {
    const text = mdText(item).trim();
    const match = /^(.+?):\s*([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\.?$/.exec(text);
    if (!match) return null;
    lines.push({ label: match[1].trim(), email: match[2] });
  }
  return lines.length > 0 ? lines : null;
}

/** Links, tables and the table of contents, after remark-rehype and rehype-slug. */
function rehypeLegal(toc: TocItem[]) {
  return () => (tree: HastRoot) => {
    const visit = (parent: HastRoot | Element) => {
      parent.children = parent.children.map((child) => {
        if (child.type !== "element") return child;
        if (child.tagName === "h2" && typeof child.properties.id === "string") {
          toc.push({ id: child.properties.id, text: hastText(child) });
        }
        if (child.tagName === "a" && typeof child.properties.href === "string") {
          const href = child.properties.href;
          // Links to otterflo.com stay on this site, whichever host serves it.
          if (href === site.url || href.startsWith(`${site.url}/`) || href.startsWith("https://otterflo.com/")) {
            child.properties.href = href.replace(/^https:\/\/[^/]+/, "") || "/";
          } else if (/^https?:\/\//.test(href)) {
            child.properties.rel = ["noopener", "noreferrer"];
          }
        }
        if (child.tagName === "table") {
          const firstRow = child.children
            .filter((section): section is Element => section.type === "element")
            .flatMap((section) => section.children)
            .find((row): row is Element => row.type === "element" && row.tagName === "tr");
          const columns = firstRow?.children.filter((cell) => cell.type === "element").length ?? 0;
          child.properties.className = [`cols-${columns}`];
          visit(child);
          return {
            type: "element",
            tagName: "div",
            properties: { className: ["table-wrap"] },
            children: [child],
          } satisfies Element;
        }
        visit(child);
        return child;
      });
    };
    visit(tree);
  };
}

async function toHtml(nodes: RootContent[], toc: TocItem[]): Promise<string> {
  const processor = unified()
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeLegal(toc))
    .use(rehypeStringify);
  const hast = await processor.run({ type: "root", children: nodes });
  return processor.stringify(hast as HastRoot);
}

/**
 * Reads content/legal/<slug>.md: a title, a "Last updated" line and a summary paragraph, then H2
 * sections. The last "Contact" section, a list of "Label: address" lines, becomes the contact card.
 */
export async function loadLegalDoc(slug: LegalSlug): Promise<LegalDoc> {
  const markdown = await readFile(path.join(contentDir, `${slug}.md`), "utf8");
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown) as MdRoot;
  const nodes = [...tree.children];

  let title = site.name;
  if (isHeading(nodes[0], 1)) title = mdText(nodes.shift()!).trim();

  let updated: string | null = null;
  if (nodes[0]?.type === "paragraph" && /^last updated/i.test(mdText(nodes[0]).trim())) {
    updated = mdText(nodes.shift()!).trim();
  }

  let lead: Paragraph | null = null;
  if (nodes[0]?.type === "paragraph") lead = nodes.shift() as Paragraph;

  let contact: ContactLine[] | null = null;
  const contactIndex = nodes.findLastIndex((node) => isHeading(node, 2) && mdText(node).trim() === "Contact");
  if (contactIndex !== -1) {
    const rest = nodes.slice(contactIndex + 1);
    const end = rest.findIndex((node) => node.type === "heading" && node.depth <= 2);
    const section = end === -1 ? rest : rest.slice(0, end);
    contact = contactLines(section);
    if (contact) nodes.splice(contactIndex, section.length + 1);
  }

  const toc: TocItem[] = [];
  const bodyHtml = await toHtml(nodes, toc);
  if (contact) toc.push({ id: "contact", text: "Contact" });

  return {
    slug,
    title,
    updated,
    leadHtml: lead ? await toHtml([lead], []) : null,
    leadText: lead ? mdText(lead).trim() : null,
    bodyHtml,
    toc,
    contact,
  };
}
