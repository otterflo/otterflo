import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { Markdown } from "@/lib/markdown";
import { Group, Specimen, ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { openingHref } from "@/shell/open-item";
import { chatItemParts, itemPlugins } from "./chat-items";
import { type ChatItems, ChatItemsContext } from "./item-context";
import { ItemCardSkeleton, ItemChipSkeleton } from "./item-card";
import { itemUrls, itemsTree, NOW, seedItems, seedMissingTask, SLUG, TEAMS, WORKSPACE_ID } from "./fixtures";

/*
 * Development only (`/dev/chat-items`, registered only in dev builds): items in chat answers, every
 * kind as a card and as a chip, the fallbacks for agents that don't link, loading and missing, in
 * light and dark, with Acme's made-up items (./fixtures.ts). Nothing here reaches the API: the
 * items are in a query cache of the gallery's own, and clicks only say where they would go.
 */

const ORIGIN = globalThis.location?.origin ?? "http://localhost";
const URLS = itemUrls(ORIGIN);
const PREFIXES = new Set(TEAMS.map((team) => team.key));

const CARDS = [
  `[MKT-1 Find 10 social media videos for marketing inspiration](${URLS.task})`,
  `[Spring launch](${URLS.project})`,
  `[Social posts](${URLS.design})`,
  `[Launch plan.md](${URLS.file})`,
  `[campaigns](${URLS.folder})`,
  `[Q4 renewals](${URLS.chat})`,
  `[Weekly digest](${URLS.routine})`,
  `[Prod database](${URLS.plugin})`,
  `[hello@acme.example](${URLS.account})`,
  `[public.contacts](${URLS.table})`,
].join("\n");

const CHIPS = [
  `It's [MKT-1 Find 10 social media videos](${URLS.task}) in [Spring launch](${URLS.project}), with its design [Social posts](${URLS.design}).`,
  `The plan is [Launch plan.md](${URLS.file}) in [campaigns](${URLS.folder}); we talked about it in [Q4 renewals](${URLS.chat}).`,
  `[Weekly digest](${URLS.routine}) reads [public.contacts](${URLS.table}) from [Prod database](${URLS.plugin}) and mails from [hello@acme.example](${URLS.account}).`,
].join("\n\n");

const FALLBACKS =
  "It's MKT-1, in `/Marketing/Tasks/MKT-1 Find 10 social media videos for marketing inspiration.md`. " +
  "The project is `/Marketing/Projects/Spring launch`, its design `/Marketing/Projects/Spring launch/Social posts`, and the plan `/Marketing/campaigns/Launch plan.md`.";

const MISSING =
  `[MKT-404 Gone](${URLS.missing}) and [Old notes.md](${URLS.missingFile}) aren't there, so they stay links. ` +
  "MKT-404, FIN-7 and `/Marketing/old/plan.md` aren't items either, so they stay text. " +
  `[Acme Labs' task](${ORIGIN}/w/acme-labs/tasks/MKT-1) is another workspace's, and [the docs](https://acme.example/docs) another site.`;

function Answer({ text }: { text: string }) {
  return <Markdown text={text} components={chatItemParts} rehypePlugins={itemPlugins({ origin: ORIGIN, slug: SLUG }, PREFIXES)} />;
}

function Board({ theme, opened }: { theme: GalleryTheme; opened: string | null }) {
  return (
    <div className="flex flex-col gap-8" data-shot={`chat-items-${theme}`}>
      <Group title="Cards" note="A link alone on its line or in its list item: one title line and one meta line, the whole card one link.">
        <Answer text={CARDS} />
      </Group>
      <Group title="Chips" note="A link inside a sentence: the item's icon and name.">
        <Answer text={CHIPS} />
      </Group>
      <Group title="Fallbacks" note="A task key with a team's prefix, and inline code that is a path in the workspace.">
        <Answer text={FALLBACKS} />
      </Group>
      <Group title="Loading" note="The shape's size, until the item is read.">
        <Specimen label="Card">
          <ItemCardSkeleton />
        </Specimen>
        <Specimen label="Chip">
          <p className="text-sm leading-5">
            See <ItemChipSkeleton /> for the brief.
          </p>
        </Specimen>
      </Group>
      <Group title="Missing, no access, elsewhere" note="Never an error: what the answer said.">
        <Answer text={MISSING} />
      </Group>
      <p className="text-xs text-muted-foreground">{opened ? `Last click opens ${opened}` : "Click an item: this line says where it opens."}</p>
    </div>
  );
}

function Provide({ children, onGo }: { children: ReactNode; onGo: (path: string) => void }) {
  const items = useMemo<ChatItems>(
    () => ({
      workspaceId: WORKSPACE_ID,
      place: { origin: ORIGIN, slug: SLUG },
      chatId: null,
      open: (opening) => onGo(openingHref(SLUG, opening)),
      now: NOW,
      tree: itemsTree(),
    }),
    [onGo],
  );
  return <ChatItemsContext value={items}>{children}</ChatItemsContext>;
}

export function ChatItemsGallery() {
  const [client] = useState(() => {
    // The gallery's own cache, never stale, so nothing asks the API.
    const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    seedItems(made);
    seedMissingTask(made, "MKT-404");
    seedMissingTask(made, "FIN-7");
    return made;
  });
  const [opened, setOpened] = useState<string | null>(null);
  // `?theme=light` or `?theme=dark` shows one panel, for a screenshot of each.
  const only = new URLSearchParams(globalThis.location?.search ?? "").get("theme");
  const themes: GalleryTheme[] = only === "light" || only === "dark" ? [only] : ["light", "dark"];
  return (
    <QueryClientProvider client={client}>
      <Provide onGo={setOpened}>
        <div className={cn("min-h-svh px-8 py-8", themes.length > 1 ? "bg-muted/40" : [themes[0], "bg-muted text-foreground"])}>
          <div className={cn("mx-auto flex flex-col gap-4", themes.length > 1 ? "max-w-[1240px]" : "max-w-[640px]")}>
            <h1 className="text-lg font-semibold">Items in chat answers</h1>
            <div className={cn("grid gap-4", themes.length > 1 && "grid-cols-2")}>
              {themes.map((theme) => (
                <ThemePanel key={theme} theme={theme}>
                  <Board theme={theme} opened={opened} />
                </ThemePanel>
              ))}
            </div>
          </div>
        </div>
      </Provide>
    </QueryClientProvider>
  );
}
