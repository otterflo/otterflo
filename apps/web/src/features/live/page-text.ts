import type { Node as PMNode } from "@tiptap/pm/model";
import { createBaseline, pageContent, parsePage, serializePage, type MarkdownKit, type PageBaseline } from "@/features/files/editor/page/markdown-model";
import { descriptionOf, splitTaskText, withDescription } from "@/features/tasks/task-text";
import type { PageBody } from "@/lib/live/protocol";

/*
 * A live page's text (contracts/live.md, "Flush"). The document holds the page's blocks: the
 * whole file, or a task file's description. Saving serializes it with the markdown model against
 * the room's version, so every block nobody touched keeps its exact bytes; a description goes back
 * under the front matter of that version.
 */

/** What the document holds of a file's text. */
export function contentOf(text: string, body: PageBody): string {
  return body === "description" ? descriptionOf(splitTaskText(text).body) : text;
}

/** The whole file again, from the version the content was based on. */
export function fileTextOf(baseText: string, content: string, body: PageBody): string {
  return body === "description" ? withDescription(baseText, content) : content;
}

export class PageText {
  readonly kit: MarkdownKit;
  /** Baselines by the content they were built from: the last few versions'. */
  readonly #baselines = new Map<string, PageBaseline>();

  constructor(kit: MarkdownKit) {
    this.kit = kit;
  }

  /** The document a content loads as: the markdown model's blocks. */
  docOf(content: string): PMNode {
    return this.kit.schema.nodeFromJSON(pageContent(parsePage(content, this.kit)));
  }

  /** The content of a document, keeping the bytes of untouched blocks of `baseContent`. */
  serialize(doc: PMNode, baseContent: string): string {
    return serializePage(this.#baseline(baseContent), doc, this.kit);
  }

  /** The whole file a document saves as, against a version's whole text. */
  fileText(doc: PMNode, baseText: string, body: PageBody): string {
    const baseContent = contentOf(baseText, body);
    return fileTextOf(baseText, this.serialize(doc, baseContent), body);
  }

  #baseline(content: string): PageBaseline {
    const cached = this.#baselines.get(content);
    if (cached) return cached;
    const source = parsePage(content, this.kit);
    const doc = this.kit.schema.nodeFromJSON(pageContent(source));
    // A document built from its own source always pairs with it.
    const baseline = createBaseline(source, doc)!;
    if (this.#baselines.size >= 4) this.#baselines.delete(this.#baselines.keys().next().value!);
    this.#baselines.set(content, baseline);
    return baseline;
  }
}
