import * as React from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { PortalContainerProvider } from "@otterflo/ui/lib/portal-container";
import { themeAttribute, useColorTheme } from "@/lib/theme/color-theme";

export type GalleryTheme = "light" | "dark";

export const GalleryThemeContext = React.createContext<GalleryTheme>("light");
/** The comparison boards pin menus and dialogs open. In an interactive gallery they open on demand. */
export const PinnedExamplesContext = React.createContext(true);

/** The theme of the panel a specimen sits in. */
export function useGalleryTheme(): GalleryTheme {
  return React.useContext(GalleryThemeContext);
}

/**
 * One theme's copy of a board. Overlays (menus, selects, tooltips) render inside it, so they
 * keep its theme. It shows the color theme this device picked (Settings, or "Use the … theme"),
 * light or dark: a `light` or `dark` element shows a theme only with its own `data-theme`.
 */
export function ThemePanel({ theme, children }: { theme: GalleryTheme; children: React.ReactNode }) {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  const [colorTheme] = useColorTheme();
  return (
    <GalleryThemeContext.Provider value={theme}>
      <div
        className={cn(theme, "relative min-w-0 rounded-xl border border-border bg-background text-sm text-foreground")}
        data-gallery-theme={theme}
        data-theme={themeAttribute(colorTheme)}
      >
        <div className="overflow-x-auto px-6 pt-5 pb-8">
          {container ? <PortalContainerProvider container={container}>{children}</PortalContainerProvider> : null}
        </div>
        <div ref={setContainer} data-slot="gallery-portal" />
      </div>
    </GalleryThemeContext.Provider>
  );
}

/** A board, shown twice: light on the left, dark on the right, or light above dark when `stacked` (a whole page). */
export function BoardPair({
  id,
  number,
  title,
  board: Board,
  stacked = false,
}: {
  id: string;
  number: string;
  title: string;
  board: React.ComponentType;
  stacked?: boolean;
}) {
  return (
    <section id={id} className="flex scroll-mt-16 flex-col gap-3">
      <h2 className="flex items-baseline gap-2 px-1 text-md font-semibold tracking-[-0.01em]">
        <span className="text-xs font-normal text-muted-foreground">{number}</span>
        {title}
      </h2>
      <div className={cn("grid gap-4", stacked ? "grid-cols-1" : "grid-cols-2")}>
        <ThemePanel theme="light">
          <Board />
        </ThemePanel>
        <ThemePanel theme="dark">
          <Board />
        </ThemePanel>
      </div>
    </section>
  );
}

/** A group on a board: its name and one line from Paper, then the specimens. */
export function Group({
  title,
  note,
  children,
  className,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-4 border-t border-border pt-5 first:border-t-0 first:pt-0", className)}>
      <div className="flex flex-col gap-0.5">
        <div className="text-sm font-semibold">{title}</div>
        {note ? <div className="max-w-[60ch] text-xs text-muted-foreground">{note}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** A board's groups, stacked with room between them. */
export function BoardBody({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-8">{children}</div>;
}

/** A small gray caption over a specimen, as on the Paper boards. */
export function Caption({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("text-xs font-medium text-muted-foreground", className)}>{children}</div>;
}

/** A labeled specimen. */
export function Specimen({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Caption>{label}</Caption>
      {children}
    </div>
  );
}

/**
 * A gray stage for dialogs, sheets and toasts. It is their containing block, so a "fixed"
 * dialog centers on the stage instead of the window.
 */
export function Stage({
  children,
  height = 420,
  className,
}: {
  children: React.ReactNode;
  height?: number;
  className?: string;
}) {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  return (
    <div
      className={cn("relative w-full overflow-hidden rounded-xl border border-border bg-background", className)}
      style={{ height, transform: "translateZ(0)" }}
    >
      {container ? <PortalContainerProvider container={container}>{children}</PortalContainerProvider> : null}
      <div ref={setContainer} data-slot="gallery-stage-portal" />
    </div>
  );
}

/** The computed value of a CSS variable where `ref` sits, so swatches show the real token. */
export function useCssVar(ref: React.RefObject<HTMLElement | null>, name: string): string {
  const [value, setValue] = React.useState("");
  React.useEffect(() => {
    if (ref.current) setValue(getComputedStyle(ref.current).getPropertyValue(name).trim());
  }, [ref, name]);
  return value;
}
