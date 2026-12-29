/*
 * What becomes of HTML in what an agent writes. None of it is ever drawn as HTML. A tag that only says
 * how words look goes, and its words stay; `<br>` is a new line. Any other tag is something the agent
 * says, "the <Header> renders twice", "put <your-name> there", so it shows as it was written instead
 * of leaving a hole in the sentence.
 */

/** Only as much of Markdown's tree as this needs. */
interface Node {
  type: string;
  value?: string;
  children?: Node[];
}

const LOOKS = new Set(
  "a abbr b big blockquote br center cite dd del details dfn div dl dt em figcaption figure font hr i img ins kbd li mark ol p picture q s samp small source span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var wbr".split(" "),
);
const COMMENT_OR_TAG = /<!--[\s\S]*?(?:-->|$)|<\/?([a-z][\w.:-]*)[^>]*>/gi;

/** The words of a piece of HTML: without comments and tags for looks, with all the others. */
const wordsOf = (html: string): string => html.replace(COMMENT_OR_TAG, (piece, tag?: string) => (!tag || LOOKS.has(tag.toLowerCase()) ? "" : piece));

const isBreak = (html: string) => /^<br\s*\/?>$/i.test(html.trim());

/** Where HTML stands on lines of its own, not in a sentence. */
const HOLDS_BLOCKS = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);

function visit(node: Node): void {
  node.children = node.children?.flatMap((child): Node[] => {
    if (child.type !== "html") {
      visit(child);
      return [child];
    }
    const html = child.value ?? "";
    const words = wordsOf(html);
    if (HOLDS_BLOCKS.has(node.type)) return words.trim() ? [{ type: "paragraph", children: [{ type: "text", value: words.trim() }] }] : [];
    if (isBreak(html)) return [{ type: "break" }];
    return words ? [{ type: "text", value: words }] : [];
  });
}

/** The remark plugin. */
export function remarkHtmlWords() {
  return (tree: unknown) => visit(tree as Node);
}
