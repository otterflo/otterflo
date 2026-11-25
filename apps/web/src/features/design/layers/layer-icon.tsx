import type { ParsedNode } from "@otterflo/design";
import {
  HashtagIcon,
  HugeiconsIcon,
  Image01Icon,
  LayoutTwoRowIcon,
  PenTool02Icon,
  SquareIcon,
  TextIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { isAutoLayout } from "./layer-tree";

/** The mark for each kind of layer (W105): frames and artboards a grid, auto layout its rows, text a T. */
export function layerIcon(node: Pick<ParsedNode, "kind" | "styles">): IconSvgElement {
  switch (node.kind) {
    case "text":
      return TextIcon;
    case "image":
      return Image01Icon;
    case "vector":
      return PenTool02Icon;
    case "shape":
      return SquareIcon;
    case "frame":
      return isAutoLayout(node) ? LayoutTwoRowIcon : HashtagIcon;
    case "artboard":
      return HashtagIcon;
  }
}

export function LayerIcon({ node, className }: { node: Pick<ParsedNode, "kind" | "styles">; className?: string }) {
  return <HugeiconsIcon icon={layerIcon(node)} strokeWidth={1.5} aria-hidden className={className} />;
}
