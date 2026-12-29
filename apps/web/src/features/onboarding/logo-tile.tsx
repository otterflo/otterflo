import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Delete02Icon, HugeiconsIcon, PencilEdit01Icon, Upload01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useApiImage } from "@/features/desktop/api-image";
import { ACCENT_CHOICES, onSheet, squareLetters, textOn } from "./brand";
import { LOGO_TYPES, logoFileProblem } from "./company";
import { useLogoGround } from "./logo-ground";

/**
 * The company's square: its logo, or its letters on its main color until it has one. A click picks a
 * file, or opens a menu when there is a logo to take away; a file can be dropped on it too.
 */
export function LogoTile({
  name,
  color,
  picture,
  found,
  onPick,
  onRemove,
  className,
}: {
  name: string;
  /** The main color, or null without one. */
  color: string | null;
  /** The logo's address, or null for the letters. */
  picture: string | null;
  /** Where it was found, read out with it. */
  found?: string | null;
  onPick: (file: File) => void;
  onRemove: () => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = useApiImage(picture);
  const [broken, setBroken] = useState<string | null>(null);
  const logo = picture && picture !== broken && shown !== null;

  async function pick(file: File | undefined) {
    if (!file) return;
    const issue = logoFileProblem(file) ?? ((await isPicture(file)) ? null : "That file can't be read. Try another.");
    setProblem(issue);
    if (!issue) onPick(file);
  }

  const square = (props: ComponentProps<"button">) => (
    <button
      type="button"
      aria-label={logo ? "Change the logo" : "Upload a logo"}
      aria-description={found ?? undefined}
      {...props}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void pick(event.dataTransfer.files[0]);
      }}
      className={cn("group/logo relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-[20px] outline-none [container-type:inline-size]", over && "brightness-90")}
    >
      {logo ? <Picture src={shown} brand={color ?? ACCENT_CHOICES[0]} onBroken={() => setBroken(picture)} /> : <Letters name={name} color={color ?? ACCENT_CHOICES[0]} />}
      <span className="absolute right-[6.76%] bottom-[6.76%] flex size-[26px] items-center justify-center rounded-full border border-line-raised bg-card text-muted-foreground transition-colors group-hover/logo:text-foreground group-focus-visible/logo:border-border-focus group-focus-visible/logo:text-foreground group-aria-expanded/logo:text-foreground">
        <HugeiconsIcon icon={PencilEdit01Icon} strokeWidth={1.75} aria-hidden className="size-[13px]" />
      </span>
    </button>
  );

  return (
    <div className={className}>
      {logo ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={(props) => square(props as ComponentProps<"button">)} />
          <DropdownMenuContent className="w-44">
            <DropdownMenuItem onClick={() => input.current?.click()}>
              <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.5} />
              Upload another
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setProblem(null);
                onRemove();
              }}
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        square({ onClick: () => input.current?.click() })
      )}
      <input
        ref={input}
        type="file"
        accept={LOGO_TYPES.join(",")}
        aria-label="The logo's file"
        tabIndex={-1}
        className="hidden"
        onChange={(event) => {
          void pick(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <Problem>{problem}</Problem>
    </div>
  );
}

/** Whether the browser can show it. A file can be named like a picture and be something else. */
function isPicture(file: File): Promise<boolean> {
  const url = URL.createObjectURL(file);
  return new Promise<boolean>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

/** Kept in the page, so that a screen reader hears what comes into it. */
function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="pt-1.5 text-xs text-destructive empty:hidden">
      {children}
    </p>
  );
}

function Letters({ name, color }: { name: string; color: string }) {
  const { text, size } = squareLetters(name);
  return (
    <span aria-hidden className="flex size-full items-center justify-center rounded-[inherit] border forced-color-adjust-none" style={{ ...onSheet(color), color: textOn(color) }}>
      {/* As large in the square as it was drawn, however large the square is. */}
      <span dir="auto" className="leading-[1.2] font-bold tracking-[-0.045em] whitespace-nowrap" style={{ fontSize: `${(size / 148) * 100}cqw` }}>
        {text}
      </span>
    </span>
  );
}

/** Its ground is known a moment after the picture is there: until then the square is gray, so that no color flashes. */
function Picture({ src, brand, onBroken }: { src: string | undefined; brand: string; onBroken: () => void }) {
  const ground = useLogoGround(src ?? null, brand);
  return (
    <span aria-hidden className={cn("flex size-full items-center justify-center overflow-hidden rounded-[inherit] border forced-color-adjust-none", !ground && "border-transparent bg-muted")} style={ground ? onSheet(ground.color) : undefined}>
      {src ? <img src={src} alt="" draggable={false} onError={onBroken} className={cn("size-full object-contain", ground ? "" : "opacity-0", ground?.full ? "" : "p-[16%]")} /> : null}
    </span>
  );
}
