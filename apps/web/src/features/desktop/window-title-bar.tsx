import { topRowStyle } from "@/shell/window-chrome";

/**
 * A window's own title bar in the Otterflo app (D10): on the sidebar gray, as high as every page's
 * top row (the traffic lights sit at the same height in both), the Mac's traffic lights at
 * the left, the title in the middle. Dragging it moves the window, and a double-click zooms it, as
 * the app's `data-tauri-drag-region` handling does.
 */
export function WindowTitleBar({ title }: { title: string }) {
  return (
    <header data-tauri-drag-region="deep" style={topRowStyle()} className="flex h-(--top-row) shrink-0 items-center justify-center border-b border-border bg-sidebar px-[84px] select-none">
      <span className="truncate text-sm font-semibold">
        {title}
      </span>
    </header>
  );
}
