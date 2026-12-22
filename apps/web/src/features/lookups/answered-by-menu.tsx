import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Add01Icon, ArrowRight01Icon, HugeiconsIcon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { lookupAnswerersQuery } from "./api";
import { answererLine, answererName } from "./format";
import { answererOptions } from "./model";
import { lookupsAt } from "./routes";
import type { Answerer, LookupAnswerers } from "./types";

const NOTHING = "nothing";

/**
 * P11: what agents use when a lookup is off. Nothing ("Agents skip it and say it's off"), each
 * connected plugin account that can answer it (the suggested ones first), and Connect another
 * plugin, which opens Discover on the first provider that could.
 */
export function AnsweredByMenu({
  workspaceId,
  lookup,
  title,
  current,
  onPick,
  open,
  onOpenChange,
  trigger,
}: {
  workspaceId: string;
  lookup: string;
  title: string;
  /** The account answering it now, or null. */
  current: string | null;
  onPick: (answerer: Answerer | null) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="end" className="w-[360px] gap-0 p-1.5">
        {open ? <AnsweredByOptions workspaceId={workspaceId} lookup={lookup} title={title} current={current} onPick={onPick} onClose={() => onOpenChange(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}

function AnsweredByOptions({
  workspaceId,
  lookup,
  title,
  current,
  onPick,
  onClose,
}: {
  workspaceId: string;
  lookup: string;
  title: string;
  current: string | null;
  onPick: (answerer: Answerer | null) => void;
  onClose: () => void;
}) {
  const answerers = useQuery(lookupAnswerersQuery(workspaceId, lookup));
  const navigate = useNavigate();
  return (
    <AnsweredByList
      title={title}
      current={current}
      answerers={answerers.data ?? null}
      loading={answerers.isPending}
      failed={answerers.isError}
      onPick={(answerer) => {
        onPick(answerer);
        onClose();
      }}
      onConnect={(provider) => {
        onClose();
        void navigate(provider ? { ...lookupsAt.discoverApp(provider), search: {} } : { ...lookupsAt.discover(), search: {} });
      }}
    />
  );
}

/** The menu's content on data: tests and the dev gallery render it open. */
export function AnsweredByList({
  title,
  current,
  answerers,
  loading = false,
  failed = false,
  onPick,
  onConnect,
}: {
  title: string;
  current: string | null;
  answerers: LookupAnswerers | null;
  loading?: boolean;
  failed?: boolean;
  onPick: (answerer: Answerer | null) => void;
  onConnect: (provider: string | null) => void;
}) {
  const options = answerers ? answererOptions(answerers) : [];
  const value = current ?? NOTHING;
  return (
    <div className="flex flex-col" data-slot="answered-by-menu">
      <div className="flex flex-col gap-0.5 px-2.5 pt-2 pb-2.5">
        <p className="text-[13px] leading-[18px] font-semibold text-foreground">When {title} is off</p>
        <p className="text-xs text-muted-foreground">Agents use what you pick here instead</p>
      </div>
      <RadioGroup
        aria-label={`When ${title} is off`}
        value={value}
        onValueChange={(next) => onPick(next === NOTHING ? null : (options.find((option) => option.accountId === next) ?? null))}
        className="gap-0"
      >
        <Option value={NOTHING} selected={value === NOTHING} title="Nothing" line="Agents skip it and say it's off">
          <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted">
            <HugeiconsIcon icon={UnavailableIcon} strokeWidth={2} className="size-3.5 text-muted-foreground" />
          </span>
        </Option>
        {loading ? (
          <div className="flex h-12 items-center gap-2.5 px-2.5">
            <Skeleton className="size-4 rounded-full" />
            <Skeleton className="size-6 rounded-md" />
            <Skeleton className="h-3 w-40" />
          </div>
        ) : null}
        {options.map((answerer) => (
          <Option
            key={answerer.accountId}
            value={answerer.accountId}
            selected={value === answerer.accountId}
            title={answerer.name}
            tooltip={answererName(answerer)}
            line={answererLine(answerer)}
          >
            <ProviderTile provider={answerer.provider} size={24} className="overflow-hidden rounded-md" />
          </Option>
        ))}
      </RadioGroup>
      {failed ? <p className="px-2.5 py-2 text-xs text-muted-foreground">Your plugins didn't load. Try again in a moment.</p> : null}
      <div aria-hidden className="my-1.5 h-px bg-border" />
      <button
        type="button"
        onClick={() => onConnect(answerers?.connectProviders[0] ?? null)}
        className="flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <span aria-hidden className="w-4 shrink-0" />
        <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-md border border-dashed border-border">
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2.4} className="size-3 text-primary" />
        </span>
        <span className="flex-1 text-[13px] leading-[18px] font-medium text-primary">Connect another plugin</span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2.2} aria-hidden className="size-3 text-muted-foreground" />
      </button>
    </div>
  );
}

function Option({ value, selected, title, tooltip, line, children }: { value: string; selected: boolean; title: string; tooltip?: string; line: string; children: ReactNode }) {
  return (
    // The radio inside is the label's control.
    <label title={tooltip} className={cn("flex h-12 cursor-default items-center gap-2.5 rounded-lg px-2.5 hover:bg-accent has-focus-visible:bg-accent", selected && "bg-tint hover:bg-tint-hover has-focus-visible:bg-tint-hover")}>
      <RadioGroupItem value={value} />
      {children}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] leading-[18px] font-medium text-foreground">{title}</span>
        <span className="truncate text-xs text-muted-foreground">{line}</span>
      </span>
    </label>
  );
}
