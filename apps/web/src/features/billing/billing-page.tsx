import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import {
  Add01Icon,
  AiMagicIcon,
  Alert02Icon,
  CloudServerIcon,
  Coins01Icon,
  CreditCardIcon,
  HardDriveIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  Invoice01Icon,
  Mail01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { cloudLinkQuery } from "@/features/cloud/api";
import { OutMark, StatusWord } from "@/features/cloud/cloud-bits";
import { EmptyBox, LoadError, SettingsPage, SettingsSection } from "@/features/settings/settings-page";
import { billingKeys, billingQuery, invalidateBilling, invoicesQuery, ledgerQuery, plansQuery, usePortal, useSetAutoTopUp, useSetPlan } from "./api";
import { CreditDialog, PlanDialog } from "./billing-dialogs";
import {
  INVOICE_STATUS,
  LEDGER_REASONS,
  allowanceMeters,
  allowancesNote,
  autoTopUpLine,
  autoTopUpOffLine,
  balanceNote,
  billingActions,
  billingProblem,
  cardLine,
  formatMicros,
  formatPrice,
  isReturn,
  ledgerAmount,
  ledgerEntries,
  pastDueLine,
  periodLabel,
  planHeadline,
  refusalChangesView,
  returnNotice,
  scheduledLine,
  seatsLine,
  shortDate,
  statusWord,
  meterFigure,
  type AllowanceMeter,
  type BillingSearch,
  type MeterKey,
} from "./format";
import type { BuyablePlanId, Plans, WorkspaceBilling } from "./types";

const METER_ICONS: Record<MeterKey, IconSvgElement> = { models: AiMagicIcon, sandboxes: CloudServerIcon, storage: HardDriveIcon };

/**
 * Settings › Billing (contracts/plans-and-billing.md; hosted Otterflo only): the workspace's plan,
 * seats and period, the allowances used, credit and its history, invoices and the card. Owners
 * change the plan, add credit, switch auto top-up and open Stripe's portal; everyone else sees
 * why they can't. Off hosted, the page says where the plan lives instead.
 */
export function BillingPage() {
  const { workspace } = useActiveWorkspace();
  const cloud = useQuery(cloudLinkQuery());
  const hosted = cloud.data?.mode === "hosted";
  const billing = useQuery({ ...billingQuery(workspace.id), enabled: hosted });
  const plans = useQuery({ ...plansQuery(), enabled: hosted });
  const portal = usePortal(workspace.id);
  useStripeReturn(workspace.id);

  const [planOpen, setPlanOpen] = useState<{ initial?: BuyablePlanId } | null>(null);
  const [creditOpen, setCreditOpen] = useState(false);
  const data = billing.data;
  const actions = data ? billingActions(data) : null;

  const openPortal = () =>
    portal.mutate(undefined, {
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => toast.error("Couldn’t open Stripe", { description: billingProblem(error) }),
    });

  return (
    <SettingsPage
      title="Billing"
      description={hosted ? "This workspace’s plan, what it has used, and what it pays." : undefined}
    >
      {cloud.isPending || (hosted && billing.isPending) ? (
        <PageSkeleton />
      ) : cloud.isError ? (
        <LoadError error={cloud.error} onRetry={() => void cloud.refetch()} />
      ) : !hosted ? (
        <NotHosted selfHosted={cloud.data?.mode === "self_hosted"} />
      ) : billing.isError ? (
        <LoadError error={new Error(billingProblem(billing.error))} onRetry={() => void billing.refetch()} />
      ) : data && actions ? (
        <>
          <PlanSection
            billing={data}
            plans={plans.data}
            canChange={actions.changePlan}
            upgradeToPro={actions.upgradeToPro}
            note={actions.note}
            onChange={(initial) => setPlanOpen({ initial })}
          />
          <AllowancesSection billing={data} />
          {actions.showsMoney ? (
            <>
              <CreditSection
                billing={data}
                plans={plans.data}
                canBuy={actions.buyCredit}
                canSwitch={actions.autoTopUp}
                onAdd={() => setCreditOpen(true)}
                onUpgrade={actions.upgradeToPro ? () => setPlanOpen({ initial: "pro" }) : null}
              />
              <LedgerSection workspaceId={workspace.id} />
              <InvoicesSection workspaceId={workspace.id} />
              <PaymentSection billing={data} canManage={actions.portal} busy={portal.isPending} onManage={openPortal} />
            </>
          ) : null}
          <PlanDialog
            open={planOpen !== null}
            onOpenChange={(open) => !open && setPlanOpen(null)}
            workspaceId={workspace.id}
            billing={data}
            plans={plans.data}
            initial={planOpen?.initial}
          />
          <CreditDialog open={creditOpen} onOpenChange={setCreditOpen} workspaceId={workspace.id} billing={data} plans={plans.data} />
        </>
      ) : null}
    </SettingsPage>
  );
}

/**
 * Back from Checkout (`?checkout=success|canceled`) or the Portal (`?portal=`): say so, read the
 * billing again (the webhook applies a payment, not the return, so a few more times after a
 * success) and clear the address.
 */
function useStripeReturn(workspaceId: string) {
  const search = useSearch({ strict: false }) as BillingSearch;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const handled = useRef(false);
  const timers = useRef<number[]>([]);
  // The reads after a success outlive the address change, not the page.
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);
  useEffect(() => {
    if (handled.current || !isReturn(search)) return;
    handled.current = true;
    const notice = returnNotice(search);
    if (notice) (notice.tone === "success" ? toast.success : toast.message)(notice.text, { description: notice.description });
    invalidateBilling(queryClient, workspaceId);
    if (search.checkout === "success") {
      timers.current = [2_000, 5_000, 10_000, 20_000].map((delay) => window.setTimeout(() => invalidateBilling(queryClient, workspaceId), delay));
    }
    void navigate({ ...at.settings("billing"), search: {}, replace: true });
    // Once per return: `navigate` changes every render.
  }, [search.checkout, search.portal, search.session]);
}

function PageSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-8">
      <div className="flex h-[104px] items-center gap-3.5 rounded-xl border border-border px-5">
        <Skeleton className="size-10 rounded-lg" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-2.5 w-72" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-[88px] rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** Off hosted: a self-hosted server's plan is its Otterflo account's, managed on app.otterflo.com. */
function NotHosted({ selfHosted }: { selfHosted: boolean }) {
  return (
    <div className="flex items-center gap-3.5 rounded-xl border border-border px-5 py-4">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.6} aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {selfHosted ? "This server’s plan is its Otterflo account’s, managed on app.otterflo.com." : "Billing is for workspaces on hosted Otterflo."}
      </p>
      {selfHosted ? (
        <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants({ variant: "outline" }), "h-8 shrink-0 px-3")}>
          Otterflo Cloud
        </Link>
      ) : null}
    </div>
  );
}

// The plan ---------------------------------------------------------------------------------------

function PlanSection({
  billing,
  plans,
  canChange,
  upgradeToPro,
  note,
  onChange,
}: {
  billing: WorkspaceBilling;
  plans: Plans | undefined;
  canChange: boolean;
  upgradeToPro: boolean;
  note: string | null;
  onChange: (initial?: BuyablePlanId) => void;
}) {
  const { plan } = billing;
  const word = statusWord(billing);
  const pastDue = pastDueLine(billing, billing.canManage);
  const scheduled = scheduledLine(billing, plans);
  const selling = billing.mode === "billing";
  return (
    <SettingsSection title="Plan">
      <div className="flex flex-col rounded-xl border border-border bg-background">
        <div className="flex items-center gap-3.5 py-4 pr-4 pl-5">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <HugeiconsIcon icon={Coins01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[14px] leading-5 font-semibold text-foreground">{planHeadline(plan)}</h2>
              <StatusWord tone={word.tone}>{word.text}</StatusWord>
            </div>
            <p className="text-xs text-muted-foreground">
              {seatsLine(plan)}
              {selling ? ` · ${periodLabel(plan.periodStart, plan.periodEnd)}` : null}
            </p>
          </div>
          {upgradeToPro ? (
            <Button className="h-8 shrink-0 px-3" onClick={() => onChange("pro")}>
              Upgrade to Pro
            </Button>
          ) : null}
          {canChange ? (
            <Button variant={upgradeToPro ? "outline" : "default"} className="h-8 shrink-0 px-3" onClick={() => onChange()}>
              Change plan
            </Button>
          ) : null}
        </div>
        {pastDue ? <Strip tone="destructive" icon={Alert02Icon}>{pastDue}</Strip> : null}
        {scheduled ? (
          <Strip tone="muted" icon={InformationCircleIcon} action={canChange ? <KeepPlanButton billing={billing} /> : null}>
            {scheduled}
          </Strip>
        ) : null}
        {note ? <Strip tone="muted" icon={InformationCircleIcon}>{note}</Strip> : null}
      </div>
    </SettingsSection>
  );
}

/** "Keep Team": the current plan again clears the scheduled change. */
function KeepPlanButton({ billing }: { billing: WorkspaceBilling }) {
  const { workspace } = useActiveWorkspace();
  const setPlan = useSetPlan(workspace.id);
  const queryClient = useQueryClient();
  const { plan } = billing;
  if (plan.id !== "pro" && plan.id !== "team" && plan.id !== "business") return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 shrink-0 px-2.5 text-sm"
      loading={setPlan.isPending}
      onClick={() =>
        setPlan.mutate(
          { plan: plan.id as BuyablePlanId, interval: plan.interval },
          {
            onSuccess: () => toast.success(`Keeping ${plan.name}`),
            onError: (error) => {
              toast.error("Couldn’t keep the plan", { description: billingProblem(error) });
              if (refusalChangesView(error)) void queryClient.invalidateQueries({ queryKey: billingKeys.billing(workspace.id) });
            },
          },
        )
      }
    >
      Keep {plan.name}
    </Button>
  );
}

/** A line under a card, on the sidebar gray (or the destructive tint). */
function Strip({ tone, icon, action, children }: { tone: "muted" | "destructive"; icon: IconSvgElement; action?: ReactNode; children: ReactNode }) {
  return (
    <div
      role={tone === "destructive" ? "alert" : undefined}
      className={cn("flex items-center gap-2.5 border-t py-2.5 pr-4 pl-5 last:rounded-b-xl", tone === "destructive" ? "border-destructive/20 bg-destructive/5" : "border-border bg-sidebar")}
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.7} aria-hidden className={cn("size-3.75 shrink-0", tone === "destructive" ? "text-destructive" : "text-muted-foreground")} />
      <span className={cn("min-w-0 flex-1 text-xs", tone === "destructive" ? "text-foreground" : "text-muted-foreground")}>{children}</span>
      {action}
    </div>
  );
}

// Allowances -------------------------------------------------------------------------------------

function AllowancesSection({ billing }: { billing: WorkspaceBilling }) {
  const meters = allowanceMeters(billing.allowances);
  return (
    <SettingsSection title="Allowances" aside={billing.mode === "billing" ? periodLabel(billing.plan.periodStart, billing.plan.periodEnd) : undefined}>
      <ul className="grid grid-cols-3 gap-3">
        {meters.map((entry) => (
          <MeterCard key={entry.key} entry={entry} />
        ))}
      </ul>
      <p className="px-1 text-xs text-muted-foreground">{allowancesNote(billing)}</p>
    </SettingsSection>
  );
}

function MeterCard({ entry }: { entry: AllowanceMeter }) {
  const bar = entry.tone === "full" ? "bg-destructive" : entry.tone === "warning" ? "bg-warning" : "bg-primary";
  return (
    <li className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border px-4 py-3.5">
      <span className="flex items-center gap-2">
        <HugeiconsIcon icon={METER_ICONS[entry.key]} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm font-medium text-foreground">{entry.label}</span>
        {entry.tone === "full" ? <span className="ml-auto text-2xs font-medium text-destructive">Used up</span> : null}
      </span>
      <span className="text-[15px] leading-5 font-semibold text-foreground tabular-nums">{meterFigure(entry)}</span>
      {entry.percent !== null ? (
        <span
          role="meter"
          aria-label={`${entry.label} used`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={entry.percent}
          className="flex h-1 overflow-hidden rounded-[2px] bg-border"
        >
          <span className={cn("h-1 rounded-[2px]", bar)} style={{ width: `${entry.percent}%` }} />
        </span>
      ) : null}
    </li>
  );
}

// Credit -----------------------------------------------------------------------------------------

function CreditSection({
  billing,
  plans,
  canBuy,
  canSwitch,
  onAdd,
  onUpgrade,
}: {
  billing: WorkspaceBilling;
  plans: Plans | undefined;
  canBuy: boolean;
  canSwitch: boolean;
  onAdd: () => void;
  onUpgrade: (() => void) | null;
}) {
  const { workspace } = useActiveWorkspace();
  const setAuto = useSetAutoTopUp(workspace.id);
  const { credit } = billing;
  const free = billing.plan.id === "free";
  const negative = credit.balanceMicros < 0;
  const offLine = autoTopUpOffLine(credit, plans);
  return (
    <SettingsSection title="Credit">
      <div className="flex flex-col rounded-xl border border-border bg-background">
        <div className="flex items-center gap-4 py-4 pr-4 pl-5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn("text-xl leading-7 font-semibold tabular-nums", negative ? "text-destructive" : "text-foreground")}>{formatMicros(credit.balanceMicros)}</span>
            <span className="text-xs text-muted-foreground">{balanceNote(billing)}</span>
          </div>
          {canBuy ? (
            <Button className="h-8 shrink-0 px-3" disabled={!plans} onClick={onAdd}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Add credit
            </Button>
          ) : onUpgrade ? (
            <Button variant="outline" className="h-8 shrink-0 px-3" onClick={onUpgrade}>
              Upgrade to Pro
            </Button>
          ) : null}
        </div>
        {free ? null : (
          <div className="flex items-center gap-3 rounded-b-xl border-t border-border bg-sidebar py-3 pr-4 pl-5">
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="text-sm text-foreground">Auto top-up</span>
              <span className={cn("text-xs", offLine ? "text-warning" : "text-muted-foreground")}>{offLine ?? autoTopUpLine(plans)}</span>
            </div>
            <Switch
              aria-label={`Auto top-up ${credit.autoTopUp.on ? "on" : "off"}`}
              checked={credit.autoTopUp.on}
              disabled={!canSwitch || setAuto.isPending}
              title={!canSwitch ? "Only owners can change it" : !billing.card && !credit.autoTopUp.on ? "Needs a saved card" : undefined}
              onCheckedChange={(on) =>
                setAuto.mutate(on, {
                  onSuccess: () => toast.success(on ? "Auto top-up is on" : "Auto top-up is off"),
                  onError: (error) => toast.error(`Couldn’t turn auto top-up ${on ? "on" : "off"}`, { description: billingProblem(error) }),
                })
              }
            />
          </div>
        )}
      </div>
    </SettingsSection>
  );
}

function LedgerSection({ workspaceId }: { workspaceId: string }) {
  const ledger = useInfiniteQuery(ledgerQuery(workspaceId));
  const entries = ledgerEntries(ledger.data?.pages);
  return (
    <SettingsSection title="Credit history" inset="md">
      {ledger.isPending ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : ledger.isError ? (
        <LoadError error={new Error(billingProblem(ledger.error))} onRetry={() => void ledger.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyBox icon={Coins01Icon} className="h-[120px]">
          No credit bought or used yet.
        </EmptyBox>
      ) : (
        <div className="flex flex-col gap-2">
          <Table className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[120px] pl-2 font-normal">Date</TableHead>
                <TableHead className="px-0 font-normal">What</TableHead>
                <TableHead className="w-[120px] pr-2 text-right font-normal">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="pl-2 text-muted-foreground">{shortDate(entry.at)}</TableCell>
                  <TableCell className="truncate px-0">
                    {LEDGER_REASONS[entry.reason] ?? entry.reason}
                    {entry.note ? <span className="text-muted-foreground"> · {entry.note}</span> : null}
                  </TableCell>
                  <TableCell className={cn("pr-2 text-right tabular-nums", entry.amountMicros >= 0 ? "text-success" : "text-foreground")}>{ledgerAmount(entry)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {ledger.hasNextPage ? (
            <Button variant="ghost" size="sm" className="self-start" loading={ledger.isFetchingNextPage} onClick={() => void ledger.fetchNextPage()}>
              Show older
            </Button>
          ) : null}
        </div>
      )}
    </SettingsSection>
  );
}

// Invoices and payment ---------------------------------------------------------------------------

function InvoicesSection({ workspaceId }: { workspaceId: string }) {
  const invoices = useQuery(invoicesQuery(workspaceId));
  const list = invoices.data?.invoices ?? [];
  return (
    <SettingsSection title="Invoices" count={invoices.data ? list.length : undefined} inset="md">
      {invoices.isPending ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : invoices.isError ? (
        <LoadError error={new Error(billingProblem(invoices.error))} onRetry={() => void invoices.refetch()} />
      ) : list.length === 0 ? (
        <EmptyBox icon={Invoice01Icon} className="h-[120px]">
          No invoices yet.
        </EmptyBox>
      ) : (
        <Table className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[120px] pl-2 font-normal">Date</TableHead>
              <TableHead className="w-[160px] px-0 font-normal">Invoice</TableHead>
              <TableHead className="px-0 font-normal">Period</TableHead>
              <TableHead className="w-[100px] px-0 text-right font-normal">Total</TableHead>
              <TableHead className="w-[96px] pl-4 font-normal">Status</TableHead>
              <TableHead className="w-[112px] pr-2 font-normal">
                <span className="sr-only">Links</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((invoice) => {
              const status = INVOICE_STATUS[invoice.status];
              return (
                <TableRow key={invoice.id}>
                  <TableCell className="pl-2 text-muted-foreground">{shortDate(invoice.createdAt)}</TableCell>
                  <TableCell className="truncate px-0">{invoice.number ?? "Invoice"}</TableCell>
                  <TableCell className="truncate px-0 text-muted-foreground">{periodLabel(invoice.periodStart, invoice.periodEnd)}</TableCell>
                  <TableCell className="px-0 text-right tabular-nums">{formatPrice(invoice.totalCents)}</TableCell>
                  <TableCell className="pl-4">
                    <StatusWord tone={status.tone}>{status.text}</StatusWord>
                  </TableCell>
                  <TableCell className="pr-2">
                    <span className="flex items-center justify-end gap-3">
                      {invoice.hostedUrl ? <InvoiceLink href={invoice.hostedUrl}>View</InvoiceLink> : null}
                      {invoice.pdfUrl ? <InvoiceLink href={invoice.pdfUrl}>PDF</InvoiceLink> : null}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </SettingsSection>
  );
}

function InvoiceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
      {children}
      <OutMark className="size-2.75" />
    </a>
  );
}

function PaymentSection({ billing, canManage, busy, onManage }: { billing: WorkspaceBilling; canManage: boolean; busy: boolean; onManage: () => void }) {
  const card = cardLine(billing.card);
  return (
    <SettingsSection title="Payment">
      <div className="flex flex-col rounded-xl border border-border">
        <PaymentRow icon={CreditCardIcon} label="Card" value={card ?? "No card saved"} />
        <PaymentRow icon={Mail01Icon} label="Billing email" value={billing.billingEmail ?? "None yet"} />
        {canManage ? (
          <div className="flex items-center gap-2.5 rounded-b-xl border-t border-border bg-sidebar py-2.5 pr-4 pl-5">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">Change the card, the billing email and details, and download receipts on Stripe.</span>
            <Button variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-sm" loading={busy} onClick={onManage}>
              Manage card and invoices
              <OutMark className="text-muted-foreground" />
            </Button>
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function PaymentRow({ icon, label, value }: { icon: IconSvgElement; label: string; value: string }) {
  return (
    <div className="flex min-h-12 items-center gap-2.5 border-b border-border px-5 py-2 last:border-b-0">
      <HugeiconsIcon icon={icon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="w-32 shrink-0 text-sm text-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{value}</span>
    </div>
  );
}
