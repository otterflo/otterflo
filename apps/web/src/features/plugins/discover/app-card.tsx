import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ConnectCard } from "@otterflo/ui/components/connect-card";
import { Tag } from "@otterflo/ui/components/tag";
import { useView } from "@/lib/theme/view";
import { ProviderTile } from "../provider-tile";
import type { CatalogEntry, ConnectedRow } from "../types";
import { appSummary, type CardState, connectedHow, toolsLine } from "./marketplace";
import { discoverAt } from "./routes";

/**
 * An app among the others: its logo, its name, what it is, and at its right how it stands here or the one
 * button that brings it here. A click anywhere else opens its page. With More detail it also says how many
 * tools it has and how people are signed in.
 */
export function AppCard({ entry, row, state, onAct }: { entry: CatalogEntry; row?: ConnectedRow; state: CardState; /** Connects it, or asks for it. */ onAct: () => void }) {
  const detailed = useView() === "detailed";
  const facts = [detailed ? toolsLine(entry) : appSummary(entry), detailed && row ? connectedHow(row, entry.connected) : null, state.words];
  const act = state.action === "ask" ? "Ask for it" : "Connect";
  return (
    <ConnectCard
      data-app={entry.provider}
      picture={<ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={34} />}
      name={entry.name}
      line={facts.filter(Boolean).join(" · ")}
      state={state.tag ? <Tag tone={state.tag.tone}>{state.tag.label}</Tag> : null}
      action={
        state.action ? (
          <Button size="sm" variant="outline" aria-label={state.action === "ask" ? `Ask for ${entry.name}` : `Connect ${entry.name}`} onClick={onAct}>
            {act}
          </Button>
        ) : null
      }
      render={<Link {...discoverAt.app(entry.provider)} />}
    />
  );
}
