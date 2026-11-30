import { HugeiconsIcon, PauseIcon } from "@otterflo/ui/lib/icons";

/**
 * A suspended workspace (contracts/product-api.md, "Suspended workspaces"), across the top of every
 * page: agents can't start runs, and the files are as they were. Never why, or by whom: that's the
 * server's admins'.
 */
export function SuspendedBanner({ name }: { name: string }) {
  return (
    <div role="status" className="flex min-h-9 shrink-0 items-center gap-3 border-b border-border bg-warning/6 px-4 py-1.5">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-warning/14 text-warning">
        <HugeiconsIcon icon={PauseIcon} strokeWidth={2} aria-hidden className="size-3" />
      </span>
      <p className="min-w-0 text-sm">
        <span className="font-semibold">{name} is suspended.</span>{" "}
        <span className="text-muted-foreground">Agents can't start runs; your files are as they were.</span>
      </p>
    </div>
  );
}
