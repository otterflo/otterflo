import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { at } from "@/lib/links";
import { teamIconFor } from "@/lib/teams/team-icons";
import type { TeamspaceCard } from "./teamspaces";

/*
 * "Your teamspaces" on Home (3QSS-0's "Your clients"): the teamspaces the person is in, each with
 * its current project and a plain status line. A card opens the teamspace's page. Four show; See
 * all shows the rest here.
 */

const FIRST = 4;

export function TeamspacesSection({ cards }: { cards: readonly TeamspaceCard[] }) {
  const [all, setAll] = useState(false);
  if (cards.length === 0) return null;
  const shown = all ? cards : cards.slice(0, FIRST);
  return (
    <section aria-labelledby="home-teamspaces" className="flex flex-col gap-3.5">
      <div className="flex h-6 items-center justify-between">
        <h2 id="home-teamspaces" className="text-[15px] leading-5 font-semibold text-foreground">
          Your teamspaces
        </h2>
        {cards.length > FIRST ? (
          <button type="button" onClick={() => setAll((previous) => !previous)} className="text-[13px] font-medium text-primary outline-none hover:underline focus-visible:underline">
            {all ? "Show fewer" : "See all"}
          </button>
        ) : null}
      </div>
      <ul className="grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-4">
        {shown.map((card) => (
          <li key={card.team.id} className="min-w-0">
            <Link
              {...at.teamspace({ id: card.team.id, name: card.team.name })}
              className="flex min-w-0 flex-col gap-3.5 rounded-xl bg-sidebar p-4 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <TeamSquare color={card.team.color} icon={teamIconFor(card.team)} size={28} label={card.team.name} />
                <span className="truncate text-[15px] leading-5 font-semibold text-foreground">{card.team.name}</span>
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] leading-[19px] text-foreground">{card.project?.name ?? "No projects yet"}</span>
                <span className="truncate text-xs leading-[17px] text-muted-foreground">{card.status}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
