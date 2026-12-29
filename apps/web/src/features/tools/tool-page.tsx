import type { ComponentProps, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { menuIcon } from "@/features/icons/drawings";
import { at } from "@/lib/links";
import { PageTop } from "@/shell/page-top";

/** One place in a page's top row: its icon, its name and what a click on it does. */
export type PagePlace = ComponentProps<typeof Crumbs>["items"][number];

const PLUGINS: PagePlace = { icon: <ColorIcon name={menuIcon("plugins")} size={16} />, label: "Plugins", render: <Link {...at.plugins()} /> };

/**
 * A page under Plugins about something that isn't an app: a database, Built-in Lookups, Skills, Runners. Its
 * top row says where it is, and its keys work on it alone. What scrolls under that is the page's own, mostly a
 * `PageBody`.
 */
export function ToolPage({ places, actions, children }: { /** What comes after "Plugins". */ places: readonly PagePlace[]; actions?: ReactNode; children: ReactNode }) {
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PageTop actions={actions}>
        <Crumbs items={[PLUGINS, ...places]} />
      </PageTop>
      {children}
    </ShortcutScope>
  );
}

/** The page's words couldn't be read. It stands under its top row, which still leads back. */
export function DidNotLoad({ icon, title, error, onRetry }: { icon: ReactNode; /** "This database didn't load". */ title: string; error: unknown; onRetry: () => void }) {
  return (
    <EmptyState
      icon={icon}
      as="h1"
      title={title}
      note={error instanceof Error ? error.message : undefined}
      action={
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}
