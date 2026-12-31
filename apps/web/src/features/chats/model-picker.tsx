import { useMemo, useRef, useState, type RefObject } from "react";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Slider } from "@otterflo/ui/components/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, Settings01Icon, StarIcon, StarOffIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName } from "@/lib/agents";
import { EFFORTS, effortHints, effortLabels, type Effort } from "@/lib/effort";
import { ProviderLogo } from "@/features/settings/provider-logo";
import { BoxChevron, boxTrigger, useMenuPlace } from "./box-trigger";
import { isFavorite } from "./favorites";
import {
  boxModelName,
  contextLabel,
  dollars,
  keyOfValue,
  pickerGroups,
  priceLabel,
  rowValue,
  type PickerGroup,
  type PickerRow,
  type TriggerLabel,
} from "./model-list";

/*
 * The model in the message box: its name, on a ground of its own where the box is wide, and without a
 * logo. It opens one searchable list of agents and models (./model-list.ts has the list's rules), with
 * their logos, and a panel beside it for the highlighted row: what it is, its price per million
 * tokens (none for an included model), the built-in agent's effort, and favorites. The picked row has
 * the check, never another weight, in a place every row keeps free, so what is before it lines up. On narrow screens the panel folds under the list. ↑ ↓ move, ↵ picks and puts the focus
 * back in the message; ⇥ reaches the panel.
 */

/** How hard the built-in agent thinks (contracts/model-routing.md, "Effort"). */
export interface EffortChoice {
  value: Effort;
  onChange: (effort: Effort) => void;
}

export function ModelPicker({
  rows,
  picked,
  label,
  favorites,
  onToggleFavorite,
  effort,
  onPick,
  onManage,
  open,
  onOpenChange,
  returnFocus,
}: {
  rows: readonly PickerRow[];
  /** The row of the agent and model picked now. */
  picked: string | null;
  label: TriggerLabel;
  favorites: readonly string[];
  onToggleFavorite: (key: string) => void;
  /** The built-in agent's effort; null where it doesn't apply (the person's own plan). */
  effort: EffortChoice | null;
  onPick: (row: PickerRow) => void;
  /** Settings › agents. */
  onManage: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  // Open from outside (`open`), or on its own.
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const input = useRef<HTMLInputElement>(null);
  const menu = useMenuPlace(isOpen);
  const groups = useMemo(() => pickerGroups(rows, favorites, query), [rows, favorites, query]);
  const byKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const pickedRow = picked ? (byKey.get(picked) ?? null) : null;
  const shownRow = byKey.get(keyOfValue(active) ?? "") ?? pickedRow;
  // Until the person moves, the highlight starts on the picked row: the rows above it wait for ↑.
  const before = useMemo(() => {
    if (query.trim() || !picked) return new Set<string>();
    const values = groups.flatMap((group) => group.rows.map((row) => rowValue(row, group.key === "top" && !row.auto)));
    // A favorite picked is highlighted where it shows first, at the top.
    const favoriteAt = values.indexOf(rowValue({ key: picked } as PickerRow, true));
    const at = favoriteAt >= 0 ? favoriteAt : values.indexOf(picked);
    return new Set(at > 0 ? values.slice(0, at) : []);
  }, [groups, picked, query]);

  const changeOpen = (next: boolean) => {
    if (next) setQuery("");
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const pick = (row: PickerRow) => {
    onPick(row);
    changeOpen(false);
  };

  return (
    <Popover open={isOpen} onOpenChange={changeOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              ref={menu.trigger}
              aria-label={label.aria}
              className={cn(
                boxTrigger,
                "gap-2 px-1 font-medium text-foreground",
                "@min-[600px]/composer:gap-[5px] @min-[600px]/composer:bg-chip @min-[600px]/composer:px-[11px] @min-[600px]/composer:hover:bg-secondary-hover @min-[600px]/composer:focus-visible:bg-secondary-hover @min-[600px]/composer:aria-expanded:bg-secondary-hover",
                // The name is cut only once the rest gave up its room.
                "group-data-[hide~=effort]/box-row:min-w-0 group-data-[hide~=effort]/box-row:shrink",
              )}
            />
          }
        >
          <span className="max-w-[200px] min-w-0 truncate">{boxModelName(label)}</span>
          <BoxChevron />
        </TooltipTrigger>
        {/* The whole name, and the effort, which may have gone from the row. */}
        <TooltipContent>{label.text}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side={menu.side}
        align="end"
        initialFocus={input}
        finalFocus={returnFocus}
        style={menu.style}
        className="w-[min(40rem,calc(100vw-1.5rem))] overflow-hidden p-0"
      >
        <div className="flex min-h-0 flex-col sm:flex-row">
          <Command resetKey={query} onActiveChange={setActive} className="min-w-0 sm:w-[21rem] sm:flex-none sm:border-r sm:border-border">
            <CommandInput ref={input} aria-label="Search models and agents" placeholder="Search models and agents" value={query} onChange={(event) => setQuery(event.target.value)} />
            <CommandList aria-label="Models and agents" className="max-h-80 sm:max-h-none">
              {groups.length === 0 ? <CommandEmpty>No models or agents match “{query.trim()}”</CommandEmpty> : null}
              {groups.map((group, index) => (
                <Group key={group.key} group={group} first={index === 0} picked={picked} before={before} onPick={pick} />
              ))}
              {query.trim() === "" ? (
                <>
                  <CommandSeparator />
                  <CommandItem
                    value="manage"
                    icon={<HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />}
                    onSelect={() => {
                      changeOpen(false);
                      onManage();
                    }}
                  >
                    Manage agents
                  </CommandItem>
                </>
              ) : null}
            </CommandList>
          </Command>
          {shownRow ? (
            <Details
              row={shownRow}
              effort={effort}
              favorite={isFavorite(favorites, shownRow.key)}
              onToggleFavorite={() => onToggleFavorite(shownRow.key)}
            />
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Group({
  group,
  first,
  picked,
  before,
  onPick,
}: {
  group: PickerGroup;
  first: boolean;
  picked: string | null;
  before: ReadonlySet<string>;
  onPick: (row: PickerRow) => void;
}) {
  const heading = group.heading ? (
    <span className="flex items-center gap-1.5">
      {group.agent ? <AgentLogo agent={group.agent} size={16} /> : null}
      {group.heading}
    </span>
  ) : undefined;
  return (
    <>
      {first ? null : <CommandSeparator />}
      <CommandGroup heading={heading}>
        {group.rows.map((row) => {
          const value = rowValue(row, group.key === "top" && !row.auto);
          const selected = row.key === picked;
          const price = priceLabel(row.model?.price);
          return (
            <CommandItem
              key={value}
              value={value}
              passive={before.has(value)}
              disabled={row.unavailable !== null}
              title={row.unavailable?.full}
              // A price and the check's place take more than a row's note gets elsewhere.
              className="[&>span:last-child]:max-w-[55%]"
              icon={<RowLogo row={row} />}
              aria-current={selected || undefined}
              meta={
                <span className="flex items-center gap-1.5">
                  {row.unavailable ? (
                    row.unavailable.short
                  ) : (
                    <>
                      {row.model?.included ? (
                        <Badge variant="secondary" indicator={false}>
                          Included
                        </Badge>
                      ) : null}
                      {price ? <span className="tabular-nums">{price}</span> : null}
                    </>
                  )}
                  <span className="flex size-3.5 shrink-0">{selected ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Picked" className="size-3.5 text-foreground" /> : null}</span>
                </span>
              }
              onSelect={() => onPick(row)}
            >
              <span>{row.label}</span>
            </CommandItem>
          );
        })}
      </CommandGroup>
    </>
  );
}

/** A row's mark: the built-in agent's otter for Auto and agents, the provider's logo for a model. */
function RowLogo({ row, size = 16 }: { row: PickerRow; size?: 16 | 20 }) {
  if (row.provider) return <ProviderLogo provider={row.provider} size={size} />;
  return <AgentLogo agent={row.agent} size={size} />;
}

function Details({ row, effort, favorite, onToggleFavorite }: { row: PickerRow; effort: EffortChoice | null; favorite: boolean; onToggleFavorite: () => void }) {
  const price = row.model?.price ?? null;
  const context = contextLabel(row.model?.contextWindow);
  const facts: Array<[string, string]> = [];
  if (!row.auto) facts.push(["Agent", agentDisplayName(row.agent, { list: true })]);
  if (row.model && !row.auto && row.providerLabel) facts.push(["Provider", row.providerLabel]);
  if (context) facts.push(["Context", context]);
  if (price) {
    facts.push(["Input per 1M", dollars(price.input)]);
    facts.push(["Output per 1M", dollars(price.output)]);
  }
  const takesEffort = row.builtIn && effort !== null;
  return (
    <aside aria-label={`${row.label} details`} className="flex min-w-0 flex-1 flex-col gap-3 border-t border-border p-3 sm:border-t-0">
      <div className="flex min-w-0 items-center gap-2">
        <RowLogo row={row} size={20} />
        <span className="truncate text-sm font-medium text-foreground">{row.label}</span>
        {row.model?.included ? (
          <Badge variant="secondary" indicator={false} className="ml-auto">
            Included
          </Badge>
        ) : null}
      </div>
      {row.auto ? (
        <p className="text-xs text-muted-foreground">
          The agent picks the model for each thing it does: a quick one for a short question, a stronger one for a hard problem, one that sees images for a screenshot.
        </p>
      ) : !row.model ? (
        <p className="text-xs text-muted-foreground">
          {row.agent.personalSignIn ? "Works with your own account and plan, and picks its own model." : "Picks its own model."}
        </p>
      ) : null}
      {row.unavailable ? <p className="text-xs text-muted-foreground">{row.unavailable.full}</p> : null}
      {facts.length ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {facts.map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="truncate text-right text-foreground tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {takesEffort ? <EffortControl effort={effort} /> : null}
      {row.auto ? null : (
        <Button variant="outline" size="sm" className="mt-auto w-full" onClick={onToggleFavorite} aria-pressed={favorite}>
          <HugeiconsIcon icon={favorite ? StarOffIcon : StarIcon} strokeWidth={1.75} data-icon="inline-start" />
          {favorite ? "Remove from favorites" : "Add to favorites"}
        </Button>
      )}
    </aside>
  );
}

/** Effort's six steps on a slider, the level's name at the right; Ultra says what it does. */
function EffortControl({ effort }: { effort: EffortChoice }) {
  const index = Math.max(0, EFFORTS.indexOf(effort.value));
  const hint = effortHints[effort.value];
  return (
    <div className="flex flex-col gap-1.5 border-t border-border pt-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">Effort</span>
        <span className="text-foreground">{effortLabels[effort.value]}</span>
      </div>
      <Slider
        min={0}
        max={EFFORTS.length - 1}
        step={1}
        ticks
        value={index}
        onValueChange={(next) => {
          const level = EFFORTS[typeof next === "number" ? next : 0];
          if (level && level !== effort.value) effort.onChange(level);
        }}
        getAriaLabel={() => "Effort"}
        getAriaValueText={(_, value) => effortLabels[EFFORTS[value] ?? "medium"]}
      />
      <div className="flex justify-between text-2xs text-muted-foreground" aria-hidden>
        <span>{effortLabels.low}</span>
        <span>{effortLabels.ultra}</span>
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
