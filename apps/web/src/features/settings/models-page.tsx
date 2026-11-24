import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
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
import { Add01Icon, AiChipIcon, Delete02Icon, HugeiconsIcon, SquareLock02Icon, StarIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  automaticFastModel,
  budgetKey,
  budgetLabel,
  budgetOptions,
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
  modelProvidersQuery,
  useAddProvider,
  useRemoveProvider,
  useUpdateAgentSettings,
  type AgentSettingsInput,
  type ModelProvider,
  type ModelProviderKind,
  type ModelRef,
} from "./api";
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
 */
export function ModelsPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const providers = useQuery(modelProvidersQuery(workspace.id));
  const settings = useQuery(agentSettingsQuery(workspace.id));
  const update = useUpdateAgentSettings(workspace.id);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ModelProvider | null>(null);

  function save(input: AgentSettingsInput, what: string) {
    update.mutate(input, {
      onSuccess: () => toast.success(`${what} saved`),
      onError: (error) => toast.error(`Couldn't save the ${what.toLowerCase()}`, { description: error.message }),
    });
  }

  return (
    <SettingsPage
      title="Models"
      action={
        manage ? (
          <Button shortcut="mod+enter" onClick={() => setAdding(true)}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            Add provider
          </Button>
        ) : null
      }
    >
      <SettingsSection title="Providers" count={providers.data?.length}>
        {providers.isPending ? (
          <SkeletonRows rows={2} height="h-[57px]" />
        ) : providers.isError ? (
          <LoadError error={providers.error} onRetry={() => void providers.refetch()} />
        ) : providers.data.length === 0 ? (
          <EmptyBox icon={AiChipIcon}>No providers yet. Agents use the server's own key, if it has one.</EmptyBox>
        ) : (
          <SettingsCard>
            {providers.data.map((provider) => (
              <ProviderRow
                key={provider.id}
                provider={provider}
                manage={manage}
                busy={update.isPending}
                onMakeDefault={(model) => save({ defaultModel: model }, "Default model")}
                onRemove={() => setRemoving(provider)}
              />
            ))}
          </SettingsCard>
        )}
      </SettingsSection>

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
                  options={modelOptions(providers.data ?? [], [settings.data.defaultModel])}
                  disabled={!manage || update.isPending}
                  onChange={(model) => model && save({ defaultModel: model }, "Default model")}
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
            <p className="flex items-center gap-1.5 px-1 pt-1 text-xs text-muted-foreground">
              <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0" />
              Keys are encrypted, and no one can see them again after saving.
            </p>
            {!manage ? <p className="px-1 text-xs text-muted-foreground">Only owners and admins can change these.</p> : null}
          </>
        )}
      </SettingsSection>

      {manage ? <AddProviderDialog open={adding} onOpenChange={setAdding} workspaceId={workspace.id} /> : null}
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
            return option ? (
              <span className="flex min-w-0 items-center gap-2">
                <ProviderLogo provider={option.provider} size={16} />
                <span className="truncate">{option.label}</span>
              </span>
            ) : (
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
            <ProviderLogo provider={option.provider} size={16} />
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type ProviderErrors = Partial<Record<ProviderField, string>>;

/** Add a provider (no board yet: the kit's dialog with the fields the lead listed). */
function AddProviderDialog({
  open,
  onOpenChange,
  workspaceId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
}) {
  const add = useAddProvider(workspaceId);
  const [kind, setKind] = useState<ModelProviderKind>("anthropic");
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [models, setModels] = useState("");
  const [errors, setErrors] = useState<ProviderErrors>({});
  const compatible = isCompatible(kind);

  function reset() {
    setKind("anthropic");
    setLabel("");
    setApiKey("");
    setBaseUrl("");
    setModels("");
    setErrors({});
  }

  async function submit() {
    const problems: ProviderErrors = {};
    if (!compatible && !apiKey.trim()) problems.apiKey = `Paste your ${PROVIDER_NAMES[kind]} key.`;
    if (compatible) {
      if (!baseUrl.trim()) problems.baseUrl = "Enter the endpoint's address.";
      else if (!/^https?:\/\/\S+$/i.test(baseUrl.trim())) problems.baseUrl = "Use an http or https address.";
    }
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
        ...(compatible ? { baseUrl: baseUrl.trim() } : {}),
        ...(compatible && parseModelList(models).length ? { models: parseModelList(models) } : {}),
      });
      toast.success(`Added ${compatible ? provider.label : PROVIDER_NAMES[provider.provider]}`);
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
          <DialogTitle>Add provider</DialogTitle>
          <DialogDescription>Agents in this workspace run on its models.</DialogDescription>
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
                  setKind(value as ModelProviderKind);
                  setErrors({});
                }}
                items={PROVIDER_NAMES}
              >
                <SelectTrigger aria-labelledby="provider-kind-label" className="w-full">
                  <SelectValue>
                    {(value: ModelProviderKind) => (
                      <span className="flex min-w-0 items-center gap-2">
                        <ProviderLogo provider={value} size={16} />
                        <span className="truncate">{PROVIDER_NAMES[value]}</span>
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PROVIDER_KINDS.map((item) => (
                    <SelectItem key={item} value={item}>
                      <ProviderLogo provider={item} size={16} />
                      {PROVIDER_NAMES[item]}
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
                placeholder={compatible ? "Local models" : PROVIDER_NAMES[kind]}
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
            Add provider
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveProviderDialog({
  provider,
  workspaceId,
  onClose,
}: {
  provider: ModelProvider | null;
  workspaceId: string;
  onClose: () => void;
}) {
  const remove = useRemoveProvider(workspaceId);
  const shown = useRef<ModelProvider | null>(null);
  if (provider) shown.current = provider;
  const current = provider ?? shown.current;
  const name = current ? (isCompatible(current.provider) ? current.label : PROVIDER_NAMES[current.provider]) : "";
  return (
    <AlertDialog open={provider !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-destructive">
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>Its key is deleted, and agents stop using its models.</AlertDialogDescription>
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

