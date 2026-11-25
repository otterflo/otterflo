import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDown01Icon,
  CodeIcon,
  HugeiconsIcon,
  Link04Icon,
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  Unlink04Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { BLOCKS, currentBlock, turnInto, type BlockId } from "./blocks";

/*
 * The selection toolbar (W64): B I S, code and link (⌘K), then "Turn into ▾". It shows over a
 * text selection, and ⌘K opens its link field. Focus stays in the page except while the link
 * field or the "Turn into" menu is open.
 */

/** Opens the link field from ⌘K (the page's keymap calls it). */
export class LinkRequest {
  #listener: (() => void) | null = null;
  listen(listener: () => void) {
    this.#listener = listener;
    return () => {
      if (this.#listener === listener) this.#listener = null;
    };
  }
  open(): boolean {
    if (!this.#listener) return false;
    this.#listener();
    return true;
  }
}

/** ⌘K: a link needs some text, or the caret in a link (which it then selects). */
export function prepareLink(editor: Editor): boolean {
  if (!editor.isEditable || editor.isActive("codeBlock")) return false;
  if (!editor.state.selection.empty) return !(editor.state.selection instanceof NodeSelection);
  if (!editor.isActive("link")) return false;
  editor.chain().extendMarkRange("link").run();
  return true;
}

function MarkButton({
  label,
  keys,
  icon,
  active,
  onClick,
}: {
  label: string;
  keys: string;
  icon: IconSvgElement;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={active}
            onClick={onClick}
            className="size-6.5 rounded-sm text-foreground aria-pressed:bg-accent"
          />
        }
      >
        <HugeiconsIcon icon={icon} strokeWidth={active ? 2.25 : 1.75} />
      </TooltipTrigger>
      <TooltipContent>
        {label}
        <Kbd keys={keys} />
      </TooltipContent>
    </Tooltip>
  );
}

export function SelectionToolbar({ editor, links }: { editor: Editor; links: LinkRequest }) {
  const [linking, setLinking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const holding = useRef(false);
  holding.current = linking || menuOpen;

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      strike: current.isActive("strike"),
      code: current.isActive("code"),
      link: current.isActive("link"),
      href: (current.getAttributes("link").href as string | undefined) ?? "",
      block: currentBlock(current),
    }),
  });

  useEffect(
    () =>
      links.listen(() => {
        setLinking(true);
      }),
    [links],
  );

  const chain = () => editor.chain().focus();

  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top-start", offset: 8, flip: true }}
      shouldShow={({ editor: current, state: view, from, to }) => {
        if (holding.current) return true;
        if (!current.isEditable || from === to) return false;
        if (view.selection instanceof NodeSelection) return false;
        if (current.isActive("codeBlock")) return false;
        return current.view.hasFocus();
      }}
      className="z-30"
    >
      <div
        role="toolbar"
        aria-label="Format"
        className="flex h-8 items-center gap-px rounded-md bg-background p-0.75 text-foreground shadow-[0_8px_24px_#0e0f121a,0_0_0_1px_#0e0f1214] dark:bg-popover dark:shadow-[0_8px_24px_#0000004d,0_0_0_1px_#ffffff1a]"
      >
        {linking ? (
          <LinkField
            initial={state.href}
            onDone={(href) => {
              setLinking(false);
              if (href === null) {
                chain().run();
                return;
              }
              if (!href) chain().extendMarkRange("link").unsetLink().run();
              else chain().extendMarkRange("link").setLink({ href }).run();
            }}
          />
        ) : (
          <>
            <MarkButton label="Bold" keys="mod+b" icon={TextBoldIcon} active={state.bold} onClick={() => chain().toggleBold().run()} />
            <MarkButton label="Italic" keys="mod+i" icon={TextItalicIcon} active={state.italic} onClick={() => chain().toggleItalic().run()} />
            <MarkButton
              label="Strikethrough"
              keys="shift+mod+s"
              icon={TextStrikethroughIcon}
              active={state.strike}
              onClick={() => chain().toggleStrike().run()}
            />
            <MarkButton label="Code" keys="mod+e" icon={CodeIcon} active={state.code} onClick={() => chain().toggleCode().run()} />
            <MarkButton label="Link" keys="mod+k" icon={Link04Icon} active={state.link} onClick={() => setLinking(true)} />
            <div className="flex h-6.5 w-2.25 shrink-0 items-center justify-center">
              <div className="h-4 w-px bg-border" />
            </div>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="h-6.5 gap-1 rounded-sm pr-1.5 pl-2" />}>
                Turn into
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className="size-3 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-48" align="start">
                <DropdownMenuRadioGroup value={state.block ?? ""} onValueChange={(value) => turnInto(editor, value as BlockId)}>
                  {BLOCKS.filter((block) => block.turnInto).map((block) => (
                    <DropdownMenuRadioItem key={block.id} value={block.id}>
                      <HugeiconsIcon icon={block.icon} strokeWidth={1.5} />
                      {block.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}

/** The link field: ↵ applies, Esc cancels, an empty link removes it. */
function LinkField({ initial, onDone }: { initial: string; onDone: (href: string | null) => void }): ReactNode {
  const [value, setValue] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <form
      className="flex items-center gap-1 pl-1"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(value.trim());
      }}
    >
      <Input
        ref={field}
        aria-label="Link"
        placeholder="Paste or type a link"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onDone(null);
          }
        }}
        className="h-6.5 w-60 border-0 bg-transparent px-1 shadow-none"
      />
      {initial ? (
        <Tooltip>
          <TooltipTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Remove link" onClick={() => onDone("")} />}>
            <HugeiconsIcon icon={Unlink04Icon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Remove link</TooltipContent>
        </Tooltip>
      ) : null}
      <Button type="submit" size="sm" variant="ghost" className="h-6.5 gap-1.5 pr-[5px]">
        Apply
        <Kbd aria-hidden variant="quiet" size="xs" keys="enter" />
      </Button>
    </form>
  );
}
