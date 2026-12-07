import { useTheme } from "next-themes";
import { RadioCard, RadioCardIndicator, RadioGroup } from "@otterflo/ui/components/radio-group";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FolderIcon } from "@/features/files/file-icon";
import { COLOR_THEMES, isColorTheme, themeAttribute, useColorTheme, type ColorTheme } from "@/lib/theme/color-theme";

/**
 * Settings › Account › Appearance, Theme (docs/design.md, "Themes"): Otterflo's own look and the
 * four color themes, each shown as a small window in its own colors, in the mode this device is in.
 * Arrow keys move between them; the choice is saved on this device.
 */
export function ColorThemeRow() {
  const [theme, setTheme] = useColorTheme();
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  return (
    <div className="flex flex-col gap-2.5 border-b border-border px-3.5 py-3 last:border-b-0">
      <div className="flex flex-col gap-px">
        <div id="color-theme-label" className="text-sm text-foreground">
          Theme
        </div>
        <div className="text-xs text-muted-foreground">Colors for Otterflo on this device, in light and dark.</div>
      </div>
      <RadioGroup
        aria-labelledby="color-theme-label"
        value={theme}
        onValueChange={(value) => {
          if (isColorTheme(value)) setTheme(value);
        }}
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5"
      >
        {COLOR_THEMES.map((item) => (
          <RadioCard key={item.id} value={item.id} className="gap-1.5 p-1.5">
            <ThemePreview theme={item.id} mode={mode} />
            <span className="flex items-center gap-1 px-0.5">
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{item.name}</span>
              <RadioCardIndicator className="flex">
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-primary" />
              </RadioCardIndicator>
            </span>
            <span className="truncate px-0.5 text-xs text-muted-foreground">{item.note}</span>
          </RadioCard>
        ))}
      </RadioGroup>
    </div>
  );
}

/** A small window in the theme's colors: the sidebar with a folder and a selected row, text, a button. */
function ThemePreview({ theme, mode }: { theme: ColorTheme; mode: "light" | "dark" }) {
  return (
    <div
      aria-hidden
      data-theme={themeAttribute(theme)}
      className={cn(mode, "flex h-16 w-full overflow-hidden rounded-md border border-border bg-background")}
    >
      <div className="flex w-[40%] flex-col gap-1 bg-sidebar p-1.5">
        <span className="flex items-center gap-1">
          <FolderIcon strokeWidth={2} className="size-2.5 shrink-0" />
          <span className="h-1 w-5 rounded-full bg-muted-foreground/40" />
        </span>
        <span className="flex h-2.5 items-center rounded-[3px] bg-tint px-1">
          <span className="h-1 w-6 rounded-full bg-tint-foreground" />
        </span>
        <span className="flex items-center gap-1">
          <FolderIcon strokeWidth={2} className="size-2.5 shrink-0" />
          <span className="h-1 w-4 rounded-full bg-muted-foreground/40" />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-1.5">
        <span className="h-1 w-4/5 rounded-full bg-foreground/70" />
        <span className="h-1 w-3/5 rounded-full bg-muted-foreground/40" />
        <span className="mt-auto h-2.5 w-7 self-end rounded-[3px] bg-primary" />
      </div>
    </div>
  );
}
