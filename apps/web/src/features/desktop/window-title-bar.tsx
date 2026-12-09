/**
 * A window's own title bar in the Otterflo app (D10): 40 high on the sidebar gray, as high as the
 * workbench's top row (the traffic lights sit at the same height in both), the Mac's traffic
 * lights at the left, the title in the middle. Dragging it moves the window, and a
 * double-click zooms it, as the app's `data-tauri-drag-region` handling does.
 */
export function WindowTitleBar({ title }: { title: string }) {
  return (
    <header data-tauri-drag-region="deep" className="flex h-10 shrink-0 items-center justify-center border-b border-border bg-sidebar px-[84px] select-none">
      <span className="truncate text-sm font-semibold">
        {title}
      </span>
    </header>
  );
}

/** Room for the traffic lights at the left of a 40 px title bar: 14 + 3 × 12 + 2 × 8, and a gap. */
export const TRAFFIC_LIGHTS_WIDTH = 78;
