import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Add01Icon, HugeiconsIcon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { lookupAnswerersQuery } from "./api";
import { answererLine, answererName, priceWords } from "./format";
import { answeredBy, answererOptions, NOBODY, OTTERFLO, takesAnswerer, type AnswerPick } from "./model";
import { lookupsAt } from "./routes";
import type { LookupAnswerers, LookupRow } from "./types";

/** "Answered by Otterflo", "Answered by Acme HubSpot", "Not answered". */
export function answerWords(row: Pick<LookupRow, "on" | "answeredBy">): string {
  const by = answeredBy(row);
  if (by === OTTERFLO) return "Answered by Otterflo";
  return by === NOBODY ? "Not answered" : `Answered by ${by.name}`;
}

/** The same on a page: without room only the name stays. */
function AnswerWords({ row }: { row: Pick<LookupRow, "on" | "answeredBy"> }) {
  const by = answeredBy(row);
  if (by === NOBODY) return answerWords(row);
  return (
    <>
      <span className="@max-[620px]/page:hidden">Answered by </span>
      {by === OTTERFLO ? "Otterflo" : by.name}
    </>
  );
}

/**
 * Who answers a lookup, and the menu that changes it: Otterflo itself, an account of a connected app, or
 * nobody. Someone who can't change it reads only what isn't as it usually is.
 */
export function AnsweredBy({
  workspaceId,
  row,
  canManage,
  onPick,
  defaultOpen = false,
}: {
  workspaceId: string;
  row: LookupRow;
  canManage: boolean;
  onPick: (pick: AnswerPick) => void;
  /** The dev gallery shows the menu. */
  defaultOpen?: boolean;
}) {
  if (!takesAnswerer(row)) return null;
  const by = answeredBy(row);
  const logo = by !== OTTERFLO && by !== NOBODY ? <ProviderTile provider={by.provider} size={14} /> : undefined;
  if (!canManage) {
    if (!logo) return null;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        {logo}
        <span className="truncate">
          <AnswerWords row={row} />
        </span>
      </span>
    );
  }
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger
        render={
          <ChoiceButton variant="ghost" icon={logo} aria-label={`${row.title}: ${answerWords(row)}`}>
            <AnswerWords row={row} />
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align="end" className="w-80 max-w-(--available-width)">
        <Choices workspaceId={workspaceId} row={row} onPick={onPick} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Choices({ workspaceId, row, onPick }: { workspaceId: string; row: LookupRow; onPick: (pick: AnswerPick) => void }) {
  const answerers = useQuery(lookupAnswerersQuery(workspaceId, row.id));
  const navigate = useNavigate();
  const by = answeredBy(row);
  const value = by === OTTERFLO || by === NOBODY ? by : by.accountId;
  const options = answerers.data ? answererOptions(answerers.data) : [];
  const connect = (data: LookupAnswerers | undefined) => {
    const provider = data?.connectProviders[0];
    void navigate(provider ? { ...lookupsAt.discoverApp(provider), search: {} } : { ...lookupsAt.discover(), search: {} });
  };
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Who answers “{row.title}”</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label={`Who answers “${row.title}”`}
          value={value}
          onValueChange={(next: string) => {
            if (next === value) return;
            const account = options.find((option) => option.accountId === next);
            onPick(account ?? (next === OTTERFLO ? OTTERFLO : NOBODY));
          }}
        >
          <Choice value={OTTERFLO} picture={<OtterFace size={20} />} name="Otterflo" line={["Built in", priceWords(row.price)].filter(Boolean).join(", ")} />
          {answerers.isPending ? (
            <div aria-busy="true" aria-label="Loading your apps" className="flex h-11 items-center gap-2 px-1.5">
              <Skeleton className="size-5 rounded-[5px]" />
              <Skeleton className="h-2.5 w-36" />
            </div>
          ) : null}
          {options.map((answerer) => (
            <Choice
              key={answerer.accountId}
              value={answerer.accountId}
              picture={<ProviderTile provider={answerer.provider} size={20} />}
              name={answerer.name}
              title={answererName(answerer)}
              line={answererLine(answerer)}
            />
          ))}
          <Choice
            value={NOBODY}
            picture={<HugeiconsIcon icon={UnavailableIcon} strokeWidth={1.5} className="size-[18px]!" />}
            name="Nobody"
            line="Agents skip it and say it's off"
          />
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      {answerers.isError ? (
        <DropdownMenuItem closeOnClick={false} onClick={() => void answerers.refetch()}>
          Your apps didn’t load. Try again
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={() => connect(answerers.data)}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
        Connect another app
      </DropdownMenuItem>
    </>
  );
}

function Choice({ value, picture, name, title, line }: { value: string; picture: ReactNode; name: string; title?: string; line: string }) {
  return (
    <DropdownMenuRadioItem value={value} closeOnClick title={title} className="items-start py-1.5">
      <span aria-hidden className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
        {picture}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        <span className="block text-[12px] leading-4 wrap-anywhere text-muted-foreground">{line}</span>
      </span>
    </DropdownMenuRadioItem>
  );
}
