import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Add01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ACCENT_CHOICES, normalizeHex, onSheet, textOn } from "./brand";

/** What a company keeps at most. */
const MOST = 6;

const isChoice = (color: string) => (ACCENT_CHOICES as readonly string[]).includes(color);

const SQUARE = "flex size-[38px] shrink-0 items-center justify-center rounded-[11px] border outline-none forced-color-adjust-none transition-[filter] hover:brightness-95 focus-visible:brightness-90 aria-expanded:brightness-90 max-sm:size-11";

/**
 * The company's colors, the main one first: a click on one changes it, makes it the main one or takes
 * it away. Without any, a few to choose the main color from, which stay for as long as it is one of
 * them (`choose`). `onChange` gets all of them.
 */
export function ColorRow({
  colors,
  choose,
  onChange,
  onRemove,
  children,
}: {
  colors: readonly string[];
  /** The one that is taken until another is picked, or null for none. */
  choose: string | null;
  onChange: (colors: string[]) => void;
  /** Takes one away: the caller keeps the way back. */
  onRemove: (index: number) => void;
  children?: ReactNode;
}) {
  const choosing = colors.length === 0 || (choose !== null && colors.length === 1 && isChoice(colors[0]!));
  const picked = colors[0] ?? choose;
  return (
    <div role={choosing ? "radiogroup" : "group"} aria-label={choosing ? "Main color" : "Colors"} className="flex flex-wrap gap-2">
      {choosing
        ? ACCENT_CHOICES.map((color) => (
            <button key={color} type="button" role="radio" aria-checked={color === picked} aria-label={color} onClick={() => onChange([color])} className={SQUARE} style={onSheet(color)}>
              {color === picked ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} aria-hidden className="size-4" style={{ color: textOn(color) }} /> : null}
            </button>
          ))
        : colors.map((color, index) => (
            <ColorMenu
              // By place, not by color: it stays open while its color is being changed.
              key={index}
              color={color}
              main={index === 0}
              onChange={(next) => (colors.includes(next) ? undefined : onChange(colors.map((other, at) => (at === index ? next : other))))}
              onMain={() => onChange([color, ...colors.filter((_, at) => at !== index)])}
              onRemove={() => onRemove(index)}
            />
          ))}
      {choosing || colors.length < MOST ? (
        <AddColor onAdd={(color) => onChange(choosing ? [color] : colors.includes(color) ? [...colors] : [...colors, color])} />
      ) : null}
      {children}
    </div>
  );
}

function ColorMenu({ color, main, onChange, onMain, onRemove }: { color: string; main: boolean; onChange: (color: string) => void; onMain: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const close = (then: () => void) => () => {
    setOpen(false);
    then();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={main ? `${color}, the main color` : color} className={SQUARE} style={onSheet(color)} />
      <PopoverContent align="start" className="w-56 gap-0.5" aria-label={`Change ${color}`}>
        <HexField value={color} onChange={onChange} onEnter={() => setOpen(false)} />
        <span className="h-1" />
        {main ? null : (
          <Button variant="ghost" className="h-[30px] justify-start px-2 text-sm font-normal max-sm:h-11" onClick={close(onMain)}>
            Make it the main color
          </Button>
        )}
        <Button variant="ghost" className="h-[30px] justify-start px-2 text-sm font-normal max-sm:h-11" onClick={close(onRemove)}>
          Remove
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function AddColor({ onAdd }: { onAdd: (color: string) => void }) {
  const [open, setOpen] = useState(false);
  const [color, setColor] = useState<string | null>(null);
  const add = () => {
    if (!color) return;
    onAdd(color);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setColor(null);
      }}
    >
      <PopoverTrigger
        aria-label="Add a color"
        className="flex size-[38px] shrink-0 items-center justify-center rounded-[11px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground max-sm:size-11"
      >
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56" aria-label="Add a color">
        <div className="flex items-center gap-1.5">
          <HexField value={color} onChange={setColor} onEnter={add} />
          <Button disabled={!color} onClick={add} className="h-8 max-sm:h-11">
            Add
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A color picked by eye, or typed as its six digits. It counts as soon as it is one. */
function HexField({ value, onChange, onEnter }: { value: string | null; onChange: (color: string) => void; onEnter: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? value ?? "";
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <input
        type="color"
        aria-label="Pick a color"
        value={(value ?? ACCENT_CHOICES[1]).toLowerCase()}
        onChange={(event) => {
          setTyped(null);
          onChange(event.target.value.toUpperCase());
        }}
        className={cn(
          "size-8 shrink-0 cursor-pointer appearance-none rounded-lg border border-line-raised bg-transparent p-0 outline-none focus-visible:border-border-focus max-sm:size-11",
          "[&::-moz-color-swatch]:rounded-[7px] [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-[7px] [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0",
        )}
      />
      <Input
        aria-label="The color's six digits"
        autoFocus
        size="lg"
        spellCheck={false}
        autoComplete="off"
        placeholder="#6D48D6"
        maxLength={7}
        value={text}
        onChange={(event) => {
          setTyped(event.target.value);
          const color = normalizeHex(event.target.value);
          if (color) onChange(color);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          onEnter();
        }}
        className="max-sm:h-11 max-sm:text-md"
      />
    </div>
  );
}
