import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, AgentSparkleIcon, AiChipIcon, Clock01Icon, CloudIcon, ComputerIcon, Delete02Icon, HugeiconsIcon, Mic01Icon, SquareLock02Icon, StarIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { AUTO_DETAIL } from "@/lib/effort";
import { EffortSelect } from "@/features/chats/effort-select";
import { CloudBanners } from "@/features/cloud/banners";
import { isApiError } from "@/lib/http/errors";
import {
  automaticFastModel,
  budgetKey,
  budgetLabel,
  budgetOptions,
  defaultModelOptions,
  isCompatible,
  modelKey,
  modelName,
  modelOptions,
  parseModelList,
  PROVIDER_KINDS,
  PROVIDER_NAMES,
  providerKeyState,
  providerErrorField,
  providerLine,
  type ModelOption,
  type ProviderField,
} from "./agent-rules";
import {
  agentSettingsQuery,
  dictationEnginesQuery,
  modelProvidersQuery,
  useAddProvider,
  useRemoveProvider,
  useSetDictationEngine,
  useUpdateAgentSettings,
  type AgentSettingsInput,
  type CloudModels,
  type ModelProvider,
  type ModelProviderKind,
  type ModelRef,
} from "./api";
import { allowanceMonth, allowancePercent, cloudModelsRow, cloudRowLine, modelDotClass, ownProviders } from "./cloud-models";
import {
  activeLine,
  AUTOMATIC_ENGINE,
  engineChoices,
  engineLine,
  engineName,
  formatPerMinute,
  isSpeechProvider,
  SPEECH_PROVIDER_KINDS,
  SPEECH_PROVIDER_NAMES,
  type DictationEngine,
  type DictationEngines,
  type SpeechProviderKind,
} from "./dictation-engines";
import { ProviderLogo } from "./provider-logo";
import { canManageWorkspace } from "./permissions";
import {
  EmptyBox,
  LoadError,
  RowMenuButton,
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SkeletonRows,
} from "./settings-page";

/**
 * W22, Models: the providers whose keys agents run on, and the workspace's defaults (the
 * model, a fast model for small steps, and each run's budget). Owners and admins change them.
 * With no provider of its own on a server linked to Otterflo Cloud, the workspace runs on the
 * cloud's models: one read-only row, what changes when it adds one, and its notes (W133).
 */
export function ModelsPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const providers = useQuery(modelProvidersQuery(workspace.id));
  const settings = useQuery(agentSettingsQuery(workspace.id));
  const update = useUpdateAgentSettings(workspace.id);
  const engines = useQuery(dictationEnginesQuery(workspace.id));
  const [adding, setAdding] = useState<"models" | "speech" | null>(null);
  const [removing, setRemoving] = useState<RemovedProvider | null>(null);
  const cloud = cloudModelsRow(providers.data);

  function save(input: AgentSettingsInput, what: string) {
    update.mutate(input, {
      onSuccess: () => toast.success(`${what} saved`),
      onError: (error) => toast.error(`Couldn't save the ${what.toLowerCase()}`, { description: error.message }),
    });
  }

  return (
    <SettingsPage
      title="Models"
      description={`The models ${workspace.name}’s agents run on.`}
      action={
        manage ? (
          <Button variant="outline" shortcut="mod+enter" onClick={() => setAdding("models")} className="h-8 pr-3 pl-2.5">
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
            Add provider
          </Button>
        ) : null
      }
    >
      <CloudBanners place="models" />
      <SettingsSection
        title="Providers"
        count={cloud ? undefined : providers.data?.length}
        aside={cloud && ownProviders(providers.data).length === 0 ? `None of ${workspace.name}’s own yet` : undefined}
      >
        {providers.isPending ? (
          <SkeletonRows rows={2} height="h-[57px]" />
        ) : providers.isError ? (
          <LoadError error={providers.error} onRetry={() => void providers.refetch()} />
        ) : providers.data.length === 0 ? (
          <EmptyBox icon={AiChipIcon}>No providers yet. Agents use the server's own key, if it has one.</EmptyBox>
        ) : cloud ? (
          <CloudModelsCard row={cloud} workspaceName={workspace.name} />
        ) : (
          <SettingsCard>
            {providers.data.map((provider) => (
              <ProviderRow
                key={provider.id}
                provider={provider}
                manage={manage}
                busy={update.isPending}
                onMakeDefault={(model) => save({ defaultModel: model }, "Default model")}
                onRemove={() => setRemoving({ id: provider.id, name: providerName(provider), speech: false })}
              />
            ))}
          </SettingsCard>
        )}
      </SettingsSection>

      {cloud ? <WhenOwnProvider workspaceName={workspace.name} /> : null}

      <DictationSection
        query={engines}
        workspaceId={workspace.id}
        manage={manage}
        onAdd={() => setAdding("speech")}
        onRemove={(engine) => setRemoving({ id: engine.id, name: engineName(engine), speech: true })}
      />

      <SettingsSection title="Defaults">
        {settings.isPending ? (
          <SkeletonRows rows={3} />
        ) : settings.isError ? (
          <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
        ) : (
          <>
            <SettingsCard>
              <SettingsRow label="Default model" labelId="default-model-label">
                <ModelSelect
                  labelId="default-model-label"
                  value={settings.data.defaultModel}
                  options={defaultModelOptions(modelOptions(providers.data ?? [], [settings.data.defaultModel]), settings.data.defaultModel)}
                  disabled={!manage || update.isPending}
                  onChange={(model) => model && save({ defaultModel: model }, "Default model")}
                />
              </SettingsRow>
              <SettingsRow label="Effort" description="How hard the agent thinks by default" labelId="effort-label">
                <EffortSelect
                  labelId="effort-label"
                  value={settings.data.defaultEffort ?? null}
                  disabled={!manage || update.isPending}
                  onChange={(effort) => effort && save({ defaultEffort: effort }, "Effort")}
                />
              </SettingsRow>
              <SettingsRow label="Fast model" description="For quick, small steps" labelId="fast-model-label">
                <ModelSelect
                  labelId="fast-model-label"
                  value={settings.data.fastModel ?? null}
                  options={modelOptions(providers.data ?? [], [settings.data.fastModel])}
                  // None set: runs use their provider's small model (contracts/agent-runs.md, "Fast model").
                  automatic={automaticFastModel(settings.data.defaultModel)}
                  disabled={!manage || update.isPending}
                  onChange={(model) => save({ fastModel: model }, "Fast model")}
                />
              </SettingsRow>
              <SettingsRow label="Budget per run" labelId="budget-label">
                <Select
                  value={budgetKey(settings.data.defaultBudget)}
                  disabled={!manage || update.isPending}
                  onValueChange={(value) => {
                    const budget = budgetOptions(settings.data.defaultBudget).find((item) => budgetKey(item) === value);
                    if (budget) save({ defaultBudget: budget }, "Budget");
                  }}
                  items={Object.fromEntries(budgetOptions(settings.data.defaultBudget).map((b) => [budgetKey(b), budgetLabel(b)]))}
                >
                  <SelectTrigger aria-labelledby="budget-label" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {budgetOptions(settings.data.defaultBudget).map((budget) => (
                      <SelectItem key={budgetKey(budget)} value={budgetKey(budget)}>
                        {budgetLabel(budget)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsRow>
            </SettingsCard>
            {cloud ? (
              <CloudNotes workspaceName={workspace.name} />
            ) : (
              <p className="flex items-center gap-1.5 px-1 pt-1 text-xs text-muted-foreground">
                <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" />
                Keys are encrypted, and no one can see them again after saving.
              </p>
            )}
            {!manage ? <p className="px-1 text-xs text-muted-foreground">Only owners and admins can change these.</p> : null}
          </>
        )}
      </SettingsSection>

      {manage ? (
        <AddProviderDialog open={adding !== null} mode={adding ?? "models"} onOpenChange={(open) => !open && setAdding(null)} workspaceId={workspace.id} />
      ) : null}
      <RemoveProviderDialog provider={removing} workspaceId={workspace.id} onClose={() => setRemoving(null)} />
    </SettingsPage>
  );
}

function ProviderRow({
  provider,
  manage,
  busy,
  onMakeDefault,
  onRemove,
}: {
  provider: ModelProvider;
  manage: boolean;
  busy: boolean;
  onMakeDefault: (model: ModelRef) => void;
  onRemove: () => void;
}) {
  const compatible = isCompatible(provider.provider);
  const line = providerLine(provider);
  const state = providerKeyState(provider);
  const firstModel = provider.models[0];
  return (
    <div className="flex items-center gap-3 border-b border-border px-3.5 py-3 last:border-b-0">
      <ProviderLogo provider={provider.provider} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">
            {provider.included ? "Otterflo's models" : compatible ? provider.label : PROVIDER_NAMES[provider.provider]}
            {compatible && !provider.included ? <span className="font-normal text-muted-foreground"> · OpenAI-compatible</span> : null}
          </span>
          {provider.included ? (
            <Badge variant="secondary" className="rounded-[5px]">
              Included
            </Badge>
          ) : null}
          {provider.isDefault ? (
            <Badge variant="tint" className="rounded-[5px]">
              Default
            </Badge>
          ) : null}
        </div>
        {line ? <span className={cn("truncate text-xs text-muted-foreground", compatible && !provider.included && "font-mono")}>{line}</span> : null}
      </div>
      <span className="flex w-[150px] shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {state.locked ? <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" /> : null}
        {state.text}
      </span>
      <div className="flex w-6 shrink-0 justify-center">
        {/* The included row is the deployment's: read only, never removed. */}
        {manage && !provider.included ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowMenuButton label={`More for ${provider.label}`} />} />
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                disabled={provider.isDefault || !firstModel || busy}
                onClick={() => firstModel && onMakeDefault({ provider: provider.provider, id: firstModel })}
              >
                <HugeiconsIcon icon={StarIcon} strokeWidth={1.5} />
                Make default
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Dictation (contracts/product-api.md, "Dictation"): the engines that turn the composer's
 * microphone into text here, in the order they go when none is picked, which one goes first, and
 * what transcribes now. Speech providers are added and removed here; an OpenAI key or an
 * OpenAI-compatible server comes from Providers above.
 */
function DictationSection({
  query,
  workspaceId,
  manage,
  onAdd,
  onRemove,
}: {
  query: { isPending: boolean; isError: boolean; error: Error | null; data?: DictationEngines; refetch: () => unknown };
  workspaceId: string;
  manage: boolean;
  onAdd: () => void;
  onRemove: (engine: DictationEngine) => void;
}) {
  const pick = useSetDictationEngine(workspaceId);
  const data = query.data;
  const add = manage ? (
    <Button variant="outline" size="sm" onClick={onAdd} className="pr-3 pl-2.5">
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
      Add speech provider
    </Button>
  ) : undefined;
  return (
    <SettingsSection title="Dictation" count={data?.engines.length} aside="The composer’s microphone">
      {query.isPending ? (
        <SkeletonRows rows={1} height="h-[57px]" />
      ) : query.isError || !data ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {data.engines.length === 0 ? (
            <EmptyBox icon={Mic01Icon} action={add}>
              No engine of its own yet. Add ElevenLabs, AssemblyAI or Deepgram, best quality per dollar first, or an OpenAI key in Providers.
            </EmptyBox>
          ) : (
            <SettingsCard>
              {data.engines.map((engine) => (
                <EngineRow key={engine.id} engine={engine} inUse={data.active?.id === engine.id} manage={manage} onRemove={() => onRemove(engine)} />
              ))}
            </SettingsCard>
          )}
          {data.engines.length >= 2 ? (
            <SettingsCard>
              <SettingsRow label="Engine" description="The one that transcribes first" labelId="dictation-engine-label">
                <EngineSelect
                  labelId="dictation-engine-label"
                  data={data}
                  disabled={pick.isPending}
                  onChange={(engine) =>
                    pick.mutate(engine, {
                      onSuccess: () => toast.success("Dictation engine saved"),
                      onError: (error) => toast.error("Couldn't save the dictation engine", { description: error.message }),
                    })
                  }
                />
              </SettingsRow>
            </SettingsCard>
          ) : null}
          <div className="flex flex-col gap-1.5 px-1 pt-1">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Mic01Icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" />
              {activeLine(data.active, data.engines)}
            </p>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" />
              Recordings go to the engine to be turned into text. Otterflo never stores them.
            </p>
          </div>
          {data.engines.length > 0 && add ? <div className="flex px-1">{add}</div> : null}
        </>
      )}
    </SettingsSection>
  );
}

/** One engine: its mark, name and model, its price a minute, "In use" for the one transcribing now, and Remove for a speech provider. */
function EngineRow({ engine, inUse, manage, onRemove }: { engine: DictationEngine; inUse: boolean; manage: boolean; onRemove: () => void }) {
  const speech = isSpeechProvider(engine.provider);
  return (
    <div className="flex items-center gap-3 border-b border-border px-3.5 py-3 last:border-b-0">
      <ProviderLogo provider={engine.provider} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{engineName(engine)}</span>
          {inUse ? (
            <Badge variant="tint" className="rounded-[5px]">
              In use
            </Badge>
          ) : null}
        </div>
        <span className="truncate text-xs text-muted-foreground">{engineLine(engine)}</span>
      </div>
      <span className="w-[150px] shrink-0 text-xs text-muted-foreground tabular-nums">{formatPerMinute(engine.dollarsPerMinute)}</span>
      <div className="flex w-6 shrink-0 justify-center">
        {manage && speech ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowMenuButton label={`More for ${engineName(engine)}`} />} />
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}

/** The engine picker: Automatic, then each engine; off, with why, for members who can't pick. */
function EngineSelect({ labelId, data, disabled, onChange }: { labelId: string; data: DictationEngines; disabled: boolean; onChange: (engine: string | null) => void }) {
  const select = (
    <Select
      value={data.pick ?? AUTOMATIC_ENGINE}
      disabled={disabled || !data.canPick}
      onValueChange={(value) => {
        const next = value === AUTOMATIC_ENGINE ? null : String(value);
        if (next !== data.pick) onChange(next);
      }}
      items={engineChoices(data.engines)}
    >
      <SelectTrigger aria-labelledby={labelId} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AUTOMATIC_ENGINE}>
          <AutoMark />
          {engineChoices([])[AUTOMATIC_ENGINE]}
        </SelectItem>
        {data.engines.map((engine) => (
          <SelectItem key={engine.id} value={engine.id}>
            <ProviderLogo provider={engine.provider} size={16} />
            {engineChoices([engine])[engine.id]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (data.canPick) return select;
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className="flex w-full outline-none" />}>{select}</TooltipTrigger>
      <TooltipContent>Only owners and admins can pick the engine.</TooltipContent>
    </Tooltip>
  );
}

/** The fast model picker's first choice: none set, so runs use this model. */
const AUTOMATIC = "automatic";

/**
 * A model picker: the provider's logo and the model's name, 300 wide. With `automatic`, its first
 * choice is no model at all (`onChange(null)`), shown as the model runs get then.
 */
function ModelSelect({
  labelId,
  value,
  options,
  automatic,
  disabled,
  onChange,
}: {
  labelId: string;
  value: ModelRef | null | undefined;
  options: ModelOption[];
  automatic?: ModelRef | null;
  disabled: boolean;
  onChange: (model: ModelRef | null) => void;
}) {
  const byKey = new Map(options.map((option) => [option.key, option]));
  const auto = automatic !== undefined;
  const autoLabel = automatic ? `Automatic · ${automatic.provider === "openai-compatible" ? automatic.id : modelName(automatic.id)}` : "Automatic";
  return (
    <Select
      value={value ? modelKey(value) : auto ? AUTOMATIC : null}
      disabled={disabled || (options.length === 0 && !auto)}
      onValueChange={(key) => {
        if (key === AUTOMATIC) return onChange(null);
        const option = byKey.get(String(key));
        if (option) onChange(option.model);
      }}
      items={{ ...(auto ? { [AUTOMATIC]: autoLabel } : {}), ...Object.fromEntries(options.map((option) => [option.key, option.label])) }}
    >
      <SelectTrigger aria-labelledby={labelId} className="w-full">
        <SelectValue placeholder="None">
          {(key: string | null) => {
            const option = key ? byKey.get(key) : undefined;
            if (key === AUTOMATIC) {
              return (
                <span className="flex min-w-0 items-center gap-2">
                  {automatic ? <ProviderLogo provider={automatic.provider} size={16} /> : null}
                  <span className="truncate">{autoLabel}</span>
                </span>
              );
            }
            return option ? <OptionLabel option={option} /> : (
              <span className="text-muted-foreground">None</span>
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {auto ? (
          <SelectItem value={AUTOMATIC}>
            {automatic ? <ProviderLogo provider={automatic.provider} size={16} /> : null}
            {autoLabel}
          </SelectItem>
        ) : null}
        {options.map((option) => (
          <SelectItem key={option.key} value={option.key}>
            {option.source === "auto" ? <AutoMark /> : option.source === "cloud" ? <ModelDot provider={option.provider} /> : <ProviderLogo provider={option.provider} size={16} />}
            {option.label}
            {option.source === "cloud" ? <span className="ml-auto pl-2 text-xs text-muted-foreground">Otterflo Cloud</span> : null}
            {option.source === "auto" ? <span className="ml-auto pl-2 text-xs text-muted-foreground">{AUTO_DETAIL}</span> : null}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A chosen model in its select: the provider's logo and the name; a cloud model's dot, its name and "Otterflo Cloud" (W133). */
function OptionLabel({ option }: { option: ModelOption }) {
  if (option.source === "auto") {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <AutoMark />
        <span className="truncate">{option.label}</span>
      </span>
    );
  }
  if (option.source === "cloud") {
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <ModelDot provider={option.provider} />
        <span className="min-w-0 flex-1 truncate">{option.label}</span>
        <span className="shrink-0 text-xs text-muted-foreground">Otterflo Cloud</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ProviderLogo provider={option.provider} size={16} />
      <span className="truncate">{option.label}</span>
    </span>
  );
}

/** Auto's mark in a model select: the agent sparkle, where a provider's logo goes. */
function AutoMark() {
  return <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

/** A cloud model's provider as a small dot (W133): 10 in selects, 12 in the row's chips. */
function ModelDot({ provider, size = 10 }: { provider: string; size?: 10 | 12 }) {
  return <span aria-hidden className={cn("shrink-0", size === 12 ? "size-3 rounded-[4px]" : "size-2.5 rounded-[3px]", modelDotClass(provider))} />;
}

/** Otterflo Cloud's mark: the cloud in white on the primary tile, 28 in the row and 22 in the explainer. */
function CloudTile({ size = 28 }: { size?: 22 | 28 }) {
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center bg-primary text-primary-foreground", size === 28 ? "size-7 rounded-[7px]" : "size-[22px] rounded-sm")}
    >
      <HugeiconsIcon icon={CloudIcon} strokeWidth={size === 28 ? 1.8 : 2} className={size === 28 ? "size-4" : "size-[13px]"} />
    </span>
  );
}

/**
 * W133's row: Otterflo Cloud, Default while it serves the default model, this month's use of the
 * plan's allowance, "Set by the server", then its models in chips. Its state replaces the gray
 * line when the allowance is used up or the cloud can't be reached.
 */
export function CloudModelsCard({ row, workspaceName, now = new Date() }: { row: ModelProvider & { cloud: CloudModels }; workspaceName: string; now?: Date }) {
  const { cloud } = row;
  const line = cloudRowLine(cloud, workspaceName, now);
  const percent = allowancePercent(cloud.allowance);
  const used = cloud.state === "plan_limit";
  return (
    <section aria-label="Otterflo Cloud" className="flex flex-col overflow-hidden rounded-lg border border-border">
      <div className="flex items-center gap-3 px-4 py-3.5">
        <CloudTile />
        <div className="flex min-w-0 flex-1 basis-0 flex-col gap-px">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">Otterflo Cloud</span>
            {row.isDefault ? (
              <Badge variant="tint" className="h-4.5 rounded-[4px] px-1.5 text-2xs font-medium text-primary">
                Default
              </Badge>
            ) : null}
          </div>
          <span className={cn("truncate text-xs", line.tone === "warning" ? "text-warning" : "text-muted-foreground")}>{line.text}</span>
        </div>
        {percent !== null || used ? (
          <div className="flex w-50 shrink-0 flex-col gap-1.25">
            <div className="flex items-baseline justify-end gap-1.25 text-xs">
              <span className="font-semibold text-foreground tabular-nums">{used ? 100 : percent}%</span>
              <span className="text-muted-foreground">{used ? "of the allowance" : `of ${allowanceMonth(now)}’s allowance`}</span>
            </div>
            <div
              role="meter"
              aria-label={`${allowanceMonth(now)}’s model allowance used`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={used ? 100 : (percent ?? 0)}
              className="flex h-1 shrink-0 overflow-hidden rounded-[2px] bg-border"
            >
              <span className={cn("h-1 rounded-[2px]", used ? "bg-warning" : "bg-primary")} style={{ width: `${used ? 100 : percent}%` }} />
            </div>
          </div>
        ) : null}
        <span className="flex h-6 shrink-0 items-center gap-1.25 px-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
          Set by the server
        </span>
      </div>
      {cloud.models.length ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-sidebar py-2.5 pr-4 pl-14">
          {cloud.models.map((model) => (
            <span key={`${model.provider}:${model.id}`} className="flex h-6.5 items-center gap-1.5 rounded-sm border border-border bg-background px-2">
              <ModelDot provider={model.provider} size={12} />
              <span className="text-xs font-medium text-foreground">{model.name}</span>
              {model.fast ? <span className="text-2xs text-muted-foreground">fast</span> : null}
            </span>
          ))}
          <span className="text-xs text-muted-foreground">The list comes from Otterflo Cloud</span>
        </div>
      ) : null}
    </section>
  );
}

/** W133's explainer: Otterflo Cloud runs the agents now; once the workspace adds a key of its own, that runs them instead. */
function WhenOwnProvider({ workspaceName }: { workspaceName: string }) {
  return (
    <section aria-label={`When ${workspaceName} adds a provider of its own`} className="flex flex-col gap-3.5 rounded-lg border border-border bg-sidebar px-5 pt-4 pb-4.5">
      <h2 className="text-xs font-medium text-muted-foreground">When {workspaceName} adds a provider of its own</h2>
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 basis-0 flex-col rounded-lg border border-border bg-background">
          <ExplainerRow mark={<CloudTile size={22} />} name="Otterflo Cloud" state={`Runs ${workspaceName}’s agents`} on />
        </div>
        <div aria-hidden className="flex shrink-0 flex-col items-center gap-1">
          <span className="flex h-5.5 shrink-0 items-center gap-1.25 rounded-[11px] border border-border bg-background px-2">
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2.4} className="size-[11px] text-foreground" />
            <span className="text-2xs font-medium text-foreground">Anthropic key</span>
          </span>
          <svg width="80" height="12" viewBox="0 0 80 12" fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 6H76M72 2L76 6L72 10" />
          </svg>
        </div>
        <div className="flex min-w-0 flex-1 basis-0 flex-col rounded-lg border border-border bg-background">
          <ExplainerRow
            mark={
              <span aria-hidden className="flex size-[22px] shrink-0 items-center justify-center rounded-sm bg-[#FBEFE9]">
                <span className="size-2.5 rounded-[3px] bg-[#D97757]" />
              </span>
            }
            name={`Anthropic · ${workspaceName}’s key`}
            state={`Runs ${workspaceName}’s agents`}
            on
            className="border-b border-border"
          />
          <ExplainerRow mark={<CloudTile size={22} />} name="Otterflo Cloud" state="Not used here" className="opacity-55" />
        </div>
      </div>
    </section>
  );
}

function ExplainerRow({ mark, name, state, on = false, className }: { mark: ReactNode; name: string; state: string; on?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5 px-3 py-2.5", className)}>
      {mark}
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{name}</span>
      <span className={cn("shrink-0 text-2xs font-medium", on ? "text-success" : "text-muted-foreground")}>{state}</span>
    </div>
  );
}

/** W133's two notes under Defaults: cloud runs count in budgets, and never run on a Mac or a remote runner. */
function CloudNotes({ workspaceName }: { workspaceName: string }) {
  return (
    <div className="flex flex-col gap-1.5 px-1 pt-1">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0" />
        Cloud model runs count in {workspaceName}’s budgets at Otterflo Cloud’s prices. Only people with a verified email can start them.
      </p>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <HugeiconsIcon icon={ComputerIcon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0" />
        Runs on a person’s own computer or a remote runner need a provider of {workspaceName}’s own.
      </p>
    </div>
  );
}

type ProviderErrors = Partial<Record<ProviderField, string>>;

type ProviderChoice = ModelProviderKind | SpeechProviderKind;

/** Every provider's name, model and speech providers alike. */
const ANY_PROVIDER_NAMES: Record<ProviderChoice, string> = { ...PROVIDER_NAMES, ...SPEECH_PROVIDER_NAMES };

/**
 * Add a provider (no board yet: the kit's dialog with the fields the lead listed). `speech`: the
 * same dialog for a speech provider (dictation): a key, and a base URL only for a proxy or a
 * regional address.
 */
function AddProviderDialog({
  open,
  mode,
  onOpenChange,
  workspaceId,
}: {
  open: boolean;
  mode: "models" | "speech";
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
}) {
  const add = useAddProvider(workspaceId);
  const speech = mode === "speech";
  const kinds: readonly ProviderChoice[] = speech ? SPEECH_PROVIDER_KINDS : PROVIDER_KINDS;
  const [chosen, setKind] = useState<ProviderChoice>("anthropic");
  // A dialog opened for the other mode starts on its own first kind.
  const kind: ProviderChoice = kinds.includes(chosen) ? chosen : kinds[0]!;
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [models, setModels] = useState("");
  const [errors, setErrors] = useState<ProviderErrors>({});
  const compatible = !isSpeechProvider(kind) && isCompatible(kind);

  function reset() {
    setKind(kinds[0]!);
    setLabel("");
    setApiKey("");
    setBaseUrl("");
    setModels("");
    setErrors({});
  }

  async function submit() {
    const problems: ProviderErrors = {};
    if (!compatible && !apiKey.trim()) problems.apiKey = `Paste your ${ANY_PROVIDER_NAMES[kind]} key.`;
    if (compatible && !baseUrl.trim()) problems.baseUrl = "Enter the endpoint's address.";
    else if ((compatible || speech) && baseUrl.trim() && !/^https?:\/\/\S+$/i.test(baseUrl.trim())) problems.baseUrl = "Use an http or https address.";
    if (Object.keys(problems).length) {
      setErrors(problems);
      return;
    }
    setErrors({});
    try {
      const provider = await add.mutateAsync({
        provider: kind,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(compatible || (speech && baseUrl.trim()) ? { baseUrl: baseUrl.trim() } : {}),
        ...(compatible && parseModelList(models).length ? { models: parseModelList(models) } : {}),
      });
      toast.success(`Added ${compatible ? provider.label : ANY_PROVIDER_NAMES[provider.provider as ProviderChoice]}`);
      onOpenChange(false);
      reset();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't add the provider. Try again.";
      setErrors({ [isApiError(error, "invalid") ? providerErrorField(message) : "form"]: message });
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{speech ? "Add speech provider" : "Add provider"}</DialogTitle>
          <DialogDescription>
            {speech ? "It turns the composer’s microphone into text. Recordings go to it and Otterflo never stores them." : "Agents in this workspace run on its models."}
          </DialogDescription>
        </DialogHeader>
        <form
          id="add-provider"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel id="provider-kind-label">Provider</FieldLabel>
              <Select
                value={kind}
                onValueChange={(value) => {
                  setKind(value as ProviderChoice);
                  setErrors({});
                }}
                items={Object.fromEntries(kinds.map((item) => [item, ANY_PROVIDER_NAMES[item]]))}
              >
                <SelectTrigger aria-labelledby="provider-kind-label" className="w-full">
                  <SelectValue>
                    {(value: ProviderChoice) => (
                      <span className="flex min-w-0 items-center gap-2">
                        <ProviderLogo provider={value} size={16} />
                        <span className="truncate">{ANY_PROVIDER_NAMES[value]}</span>
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {kinds.map((item) => (
                    <SelectItem key={item} value={item}>
                      <ProviderLogo provider={item} size={16} />
                      {ANY_PROVIDER_NAMES[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="provider-label">Name</FieldLabel>
              <Input
                id="provider-label"
                autoComplete="off"
                maxLength={80}
                placeholder={compatible ? "Local models" : ANY_PROVIDER_NAMES[kind]}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="provider-key">API key{compatible ? " (optional)" : ""}</FieldLabel>
            <Input
              id="provider-key"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              maxLength={500}
              placeholder={compatible ? "If the endpoint needs one" : "Paste the key"}
              value={apiKey}
              aria-invalid={errors.apiKey ? true : undefined}
              onChange={(event) => {
                setApiKey(event.target.value);
                if (errors.apiKey) setErrors((previous) => ({ ...previous, apiKey: undefined }));
              }}
              className="font-mono"
            />
            <FieldError>{errors.apiKey}</FieldError>
          </Field>

          {speech ? (
            <Field>
              <FieldLabel htmlFor="provider-url">Base URL (optional)</FieldLabel>
              <Input
                id="provider-url"
                type="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="Its own address"
                value={baseUrl}
                aria-invalid={errors.baseUrl ? true : undefined}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  if (errors.baseUrl) setErrors((previous) => ({ ...previous, baseUrl: undefined }));
                }}
                className="font-mono"
              />
              {errors.baseUrl ? <FieldError>{errors.baseUrl}</FieldError> : <FieldDescription>Only for a proxy or a regional address.</FieldDescription>}
            </Field>
          ) : null}

          {compatible ? (
            <>
              <Field>
                <FieldLabel htmlFor="provider-url">Base URL</FieldLabel>
                <Input
                  id="provider-url"
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="http://localhost:11434/v1"
                  value={baseUrl}
                  aria-invalid={errors.baseUrl ? true : undefined}
                  onChange={(event) => {
                    setBaseUrl(event.target.value);
                    if (errors.baseUrl) setErrors((previous) => ({ ...previous, baseUrl: undefined }));
                  }}
                  className="font-mono"
                />
                <FieldError>{errors.baseUrl}</FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor="provider-models">Models</FieldLabel>
                <Input
                  id="provider-models"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="llama3.3:70b, qwen3:32b"
                  value={models}
                  aria-invalid={errors.models ? true : undefined}
                  onChange={(event) => {
                    setModels(event.target.value);
                    if (errors.models) setErrors((previous) => ({ ...previous, models: undefined }));
                  }}
                  className="font-mono"
                />
                {errors.models ? (
                  <FieldError>{errors.models}</FieldError>
                ) : (
                  <FieldDescription>The model IDs it serves, separated by commas.</FieldDescription>
                )}
              </Field>
            </>
          ) : null}
          {errors.form ? <FieldError>{errors.form}</FieldError> : null}
        </form>
        <DialogFooter>
          <span className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
            Stored encrypted
          </span>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" form="add-provider" shortcut="mod+enter" loading={add.isPending}>
            {speech ? "Add speech provider" : "Add provider"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What Remove removes: a model provider, or a speech provider (dictation). */
interface RemovedProvider {
  id: string;
  name: string;
  speech: boolean;
}

/** A model provider's name as its row shows it. */
const providerName = (provider: ModelProvider) => (isCompatible(provider.provider) ? provider.label : PROVIDER_NAMES[provider.provider]);

function RemoveProviderDialog({
  provider,
  workspaceId,
  onClose,
}: {
  provider: RemovedProvider | null;
  workspaceId: string;
  onClose: () => void;
}) {
  const remove = useRemoveProvider(workspaceId);
  const shown = useRef<RemovedProvider | null>(null);
  if (provider) shown.current = provider;
  const current = provider ?? shown.current;
  const name = current?.name ?? "";
  return (
    <AlertDialog open={provider !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {current?.speech ? "Its key is deleted, and dictation stops using it." : "Its key is deleted, and agents stop using its models."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={remove.isPending}
            onClick={() => {
              if (!provider) return;
              remove.mutate(provider.id, {
                onSuccess: () => {
                  toast.success(`Removed ${name}`);
                  onClose();
                },
                onError: (error) => toast.error(`Couldn't remove ${name}`, { description: error.message }),
              });
            }}
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

