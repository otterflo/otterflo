import { DesignToolButton, DesignToolbar } from "@otterflo/ui/components/first-light";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, HugeiconsIcon, MinusSignIcon, TextBoldIcon, TextItalicIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { useLayoutEffect, useState } from "react";
import type { DesignApi } from "../extensions";
import { selectedLayer, setStyles, type Selected } from "../inspector/selected";
import { px, pxNumber } from "../inspector/style-values";
import type { CanvasController } from "./canvas-controller";

type ToolbarApi = Pick<DesignApi, "design" | "selection" | "tool" | "readOnly" | "apply">;
type TextStyle = { size: number | null; bold: boolean; italic: boolean };
type TextAction = "smaller" | "larger" | "bold" | "italic";

export function textStyleOf(style: Pick<CSSStyleDeclaration, "fontSize" | "fontWeight" | "fontStyle">): TextStyle {
  const size = pxNumber(style.fontSize);
  return {
    size: size !== null ? Math.round(size * 100) / 100 : null,
    bold: style.fontWeight === "bold" || Number(style.fontWeight) >= 700,
    italic: /^(italic|oblique)/.test(style.fontStyle),
  };
}

export function textStyleChange(style: TextStyle, action: TextAction): Record<string, string> | null {
  if (action === "bold") return { "font-weight": style.bold ? "400" : "700" };
  if (action === "italic") return { "font-style": style.italic ? "normal" : "italic" };
  if (style.size === null || (action === "smaller" && style.size <= 1)) return null;
  return { "font-size": px(Math.max(1, style.size + (action === "smaller" ? -1 : 1))) };
}

/** Only offer quick edits for a single text layer. The inspector handles mixed selections. */
export function SelectionToolbar({ api, controller }: { api: ToolbarApi; controller: CanvasController }) {
  if (api.readOnly || api.tool !== "move" || api.selection.oids.length !== 1) return null;
  const selected = selectedLayer(api);
  if (!selected || selected.node.kind !== "text") return null;
  return <TextControls key={`${selected.artboard.id}/${selected.node.oid}`} selected={selected} api={api} controller={controller} />;
}

function TextControls({ selected, api, controller }: { selected: Selected; api: ToolbarApi; controller: CanvasController }) {
  const { artboard, node } = selected;
  const [style, setStyle] = useState<TextStyle>(() =>
    textStyleOf({
      fontSize: node.styles["font-size"] ?? "",
      fontWeight: node.styles["font-weight"] ?? "",
      fontStyle: node.styles["font-style"] ?? "",
    }),
  );

  // A text layer can inherit its typography or refer to brand variables. Read the drawn layer
  // after each redraw (including undo) so stepping starts at the size on the artboard.
  useLayoutEffect(() => {
    const refresh = () => {
      const element = controller.element(artboard.id, node.oid);
      if (!element) return;
      const next = textStyleOf(getComputedStyle(element));
      setStyle((old) => old.size === next.size && old.bold === next.bold && old.italic === next.italic ? old : next);
    };
    refresh();
    return controller.onRendered(refresh);
  }, [controller, artboard.id, node.oid]);

  function button(action: TextAction, label: string, icon: IconSvgElement, pressed?: boolean) {
    const styles = textStyleChange(style, action);
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <DesignToolButton
              size="icon"
              aria-label={label}
              aria-pressed={pressed}
              disabled={!styles}
              onClick={() => styles && setStyles(api, selected, styles)}
              className="aria-pressed:bg-tint aria-pressed:text-tint-foreground"
            />
          }
        >
          <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <DesignToolbar
      label={node.label}
      className="pointer-events-auto flex-nowrap [&>span:first-child]:max-w-36 @max-[280px]/canvas:[&>span:first-child]:hidden"
    >
      {button("smaller", "Decrease size", MinusSignIcon)}
      <span aria-live="polite" className="min-w-10 shrink-0 text-center text-xs tabular-nums">
        {style.size === null ? "Auto" : `${style.size} px`}
      </span>
      {button("larger", "Increase size", Add01Icon)}
      <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
      {button("bold", "Bold", TextBoldIcon, style.bold)}
      {button("italic", "Italic", TextItalicIcon, style.italic)}
    </DesignToolbar>
  );
}

