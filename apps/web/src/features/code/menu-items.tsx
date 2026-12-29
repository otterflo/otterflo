import { DropdownMenuCheckboxItem, DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { GithubIcon, HugeiconsIcon, Link01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";

/* What every ··· in Code has: of a change, of a repository, and of a row that leads to one. */

export const itemIcon = (of: IconSvgElement) => <HugeiconsIcon icon={of} strokeWidth={1.5} aria-hidden />;

export function GithubItem({ url }: { url: string }) {
  return (
    <DropdownMenuItem render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
      {itemIcon(GithubIcon)}
      Open on GitHub
    </DropdownMenuItem>
  );
}

export function CopyLinkItem({ address }: { /** The page's whole address, asked for when it is copied. */ address: () => string }) {
  const copy = () => {
    void navigator.clipboard.writeText(address()).then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link"),
    );
  };
  return (
    <DropdownMenuItem onClick={copy}>
      {itemIcon(Link01Icon)}
      Copy link
    </DropdownMenuItem>
  );
}

/** Whether an agent goes on by itself when a check fails or somebody comments. */
export interface WatchChoice {
  on: boolean;
  /** Why it doesn't anymore. */
  stopped?: string | null;
  /** Left out for someone who can only read it. */
  onChange?: (on: boolean) => void;
}

export function WatchItem({ watch, disabled = false }: { watch: WatchChoice; disabled?: boolean }) {
  return (
    <DropdownMenuCheckboxItem checked={watch.on} disabled={disabled || !watch.onChange} className="py-1.5" onCheckedChange={(on) => watch.onChange?.(on)}>
      <span className="flex min-w-0 flex-col">
        Watch checks and comments
        {!watch.on && watch.stopped ? <span className="text-xs text-muted-foreground">{watch.stopped}</span> : null}
      </span>
    </DropdownMenuCheckboxItem>
  );
}
