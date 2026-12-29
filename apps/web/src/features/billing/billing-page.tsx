import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Tag } from "@otterflo/ui/components/tag";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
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
  Mail01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { cloudLinkQuery } from "@/features/cloud/api";
import { OutMark, StatusTag } from "@/features/cloud/cloud-bits";
import {
  CardHead,
  CardHeadSkeleton,
  CardStrip,
  EmptyBox,
  LoadError,
  NarrowLine,
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsTable,
  SkeletonRows,
} from "@/features/settings/settings-page";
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
              <InvoicesSection workspaceId={workspace.id} canPay={data.canManage} />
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
    <div aria-hidden className="flex flex-col gap-[34px]">
      <CardHeadSkeleton />
      <div className={METERS}>
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-[88px] rounded-xl" />
        ))}
      </div>
    </div>
  );
}

/** Off hosted: a self-hosted server's plan is its Otterflo account's, managed on app.otterflo.com. */
function NotHosted({ selfHosted }: { selfHosted: boolean }) {
  return selfHosted ? (
    <EmptyBox
      action={
        <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants({ variant: "outline" }))}>
          Otterflo Cloud
        </Link>
      }
    >
      This server’s plan is its Otterflo account’s, managed on app.otterflo.com.
    </EmptyBox>
  ) : (
    <EmptyBox>Billing is for workspaces on hosted Otterflo.</EmptyBox>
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
      <SettingsCard>
        <CardHead
          mark={
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
              <HugeiconsIcon icon={Coins01Icon} strokeWidth={1.6} className="size-5" />
            </span>
          }
          title={planHeadline(plan)}
          // On Free the name says it all.
          status={word.text === planHeadline(plan) ? null : <StatusTag tone={word.tone}>{word.text}</StatusTag>}
          line={
            <>
              {seatsLine(plan)}
              {selling ? ` · ${periodLabel(plan.periodStart, plan.periodEnd)}` : null}
            </>
          }
          action={
            canChange || upgradeToPro ? (
              <>
                {upgradeToPro ? <Button onClick={() => onChange("pro")}>Upgrade to Pro</Button> : null}
                {canChange ? (
                  <Button variant={upgradeToPro ? "outline" : "default"} onClick={() => onChange()}>
                    Change plan
                  </Button>
                ) : null}
              </>
            ) : null
          }
        />
        {pastDue ? (
          <CardStrip role="alert" tone="red" icon={Alert02Icon}>
            {pastDue}
          </CardStrip>
        ) : null}
        {scheduled ? (
          <CardStrip icon={InformationCircleIcon} action={canChange ? <KeepPlanButton billing={billing} /> : null}>
            {scheduled}
          </CardStrip>
        ) : null}
        {note ? <CardStrip icon={InformationCircleIcon}>{note}</CardStrip> : null}
      </SettingsCard>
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

// Allowances -------------------------------------------------------------------------------------

/** Three cards side by side, one under the other in a narrow page. */
const METERS = "grid grid-cols-3 gap-3 @max-[620px]/page:grid-cols-1";

function AllowancesSection({ billing }: { billing: WorkspaceBilling }) {
  const meters = allowanceMeters(billing.allowances);
  return (
    <SettingsSection title="Allowances" aside={billing.mode === "billing" ? periodLabel(billing.plan.periodStart, billing.plan.periodEnd) : undefined}>
      <ul className={METERS}>
        {meters.map((entry) => (
          <MeterCard key={entry.key} entry={entry} />
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{allowancesNote(billing)}</p>
    </SettingsSection>
  );
}

/** What is used of one allowance. The bar keeps its color until it is full, then it is red. */
function MeterCard({ entry }: { entry: AllowanceMeter }) {
  return (
    <li className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-line-raised bg-card px-4 py-3.5 @max-[760px]/page:px-3.5">
      <span className="flex items-center gap-2">
        <HugeiconsIcon icon={METER_ICONS[entry.key]} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 text-sm text-foreground">{entry.label}</span>
      </span>
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-md font-semibold text-foreground tabular-nums">{meterFigure(entry)}</span>
        {entry.tone === "full" ? <Tag tone="red">Used up</Tag> : null}
      </span>
      {entry.percent !== null ? (
        <span
          role="meter"
          aria-label={`${entry.label} used`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={entry.percent}
          className="flex h-1 overflow-hidden rounded-[2px] bg-meter-track"
        >
          <span className={cn("h-1 rounded-[2px]", entry.tone === "full" ? "bg-destructive" : "bg-primary")} style={{ width: `${entry.percent}%` }} />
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
      <SettingsCard>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-5 py-4 last:border-b-0">
          <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-0.5">
            <span className={cn("text-xl leading-7 font-semibold tabular-nums", negative ? "text-destructive" : "text-foreground")}>{formatMicros(credit.balanceMicros)}</span>
            <span className="text-xs text-muted-foreground">{balanceNote(billing)}</span>
          </div>
          {canBuy ? (
            <Button variant="outline" disabled={!plans} onClick={onAdd}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
              Add credit
            </Button>
          ) : onUpgrade ? (
            <Button variant="outline" onClick={onUpgrade}>
              Upgrade to Pro
            </Button>
          ) : null}
        </div>
        {free ? null : (
          <SettingsRow
            label="Auto top-up"
            // Off by itself is worth reading; how it works is the quiet line.
            description={offLine ? <span className="text-foreground">{offLine}</span> : autoTopUpLine(plans)}
            controlWidth="auto"
          >
            <Switch
              aria-label={`Auto top-up ${credit.autoTopUp.on ? "on" : "off"}`}
              checked={credit.autoTopUp.on}
              disabled={!canSwitch}
              title={!canSwitch ? "Only owners can change it" : !billing.card && !credit.autoTopUp.on ? "Needs a saved card" : undefined}
              onCheckedChange={(on) =>
                setAuto.mutateAsync(on).then(
                  () => toast.success(on ? "Auto top-up is on" : "Auto top-up is off"),
                  (error: unknown) => toast.error(`Couldn’t turn auto top-up ${on ? "on" : "off"}`, { description: billingProblem(error) }),
                )
              }
            />
          </SettingsRow>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

function LedgerSection({ workspaceId }: { workspaceId: string }) {
  const ledger = useInfiniteQuery(ledgerQuery(workspaceId));
  const entries = ledgerEntries(ledger.data?.pages);
  return (
    <SettingsSection title="Credit history">
      {ledger.isPending ? (
        <SkeletonRows rows={2} height="h-11" />
      ) : ledger.isError ? (
        <LoadError error={new Error(billingProblem(ledger.error))} onRetry={() => void ledger.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyBox>No credit bought or used yet.</EmptyBox>
      ) : (
        <>
          <SettingsTable className="[&_:is(th,td):last-child]:pr-5">
            <TableHeader>
              <TableRow>
                <TableHead>What</TableHead>
                <TableHead className="w-[120px] @max-[620px]/page:hidden">Date</TableHead>
                <TableHead className="w-[120px] text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => {
                const what = LEDGER_REASONS[entry.reason] ?? entry.reason;
                return (
                  <TableRow key={entry.id} className="hover:bg-transparent">
                    <TableCell onPointerEnter={showCutText} className="py-2">
                      <span {...CUT} className="block truncate">
                        {what}
                        {entry.note ? <span className="text-muted-foreground"> · {entry.note}</span> : null}
                      </span>
                      <NarrowLine>{shortDate(entry.at)}</NarrowLine>
                    </TableCell>
                    <TableCell className="text-muted-foreground @max-[620px]/page:hidden">{shortDate(entry.at)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", entry.amountMicros >= 0 ? "text-success" : "text-foreground")}>{ledgerAmount(entry)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </SettingsTable>
          {ledger.hasNextPage ? (
            <Button variant="outline" size="sm" className="self-start" loading={ledger.isFetchingNextPage} onClick={() => void ledger.fetchNextPage()}>
              Show older
            </Button>
          ) : null}
        </>
      )}
    </SettingsSection>
  );
}

// Invoices and payment ---------------------------------------------------------------------------

function InvoicesSection({ workspaceId, canPay }: { workspaceId: string; canPay: boolean }) {
  const invoices = useQuery(invoicesQuery(workspaceId));
  const list = invoices.data?.invoices ?? [];
  return (
    <SettingsSection title="Invoices" count={list.length || undefined}>
      {invoices.isPending ? (
        <SkeletonRows rows={2} height="h-11" />
      ) : invoices.isError ? (
        <LoadError error={new Error(billingProblem(invoices.error))} onRetry={() => void invoices.refetch()} />
      ) : list.length === 0 ? (
        <EmptyBox>No invoices yet.</EmptyBox>
      ) : (
        <SettingsTable>
          <TableHeader>
            <TableRow>
              <TableHead>Invoice</TableHead>
              <TableHead className="w-[180px] @max-[760px]/page:hidden">Period</TableHead>
              <TableHead className="w-[110px] @max-[620px]/page:hidden">Date</TableHead>
              <TableHead className="w-[90px] text-right @max-[620px]/page:hidden">Total</TableHead>
              <TableHead className="w-[92px] pl-3! @max-[420px]/page:w-[74px] @max-[420px]/page:pl-0!">Status</TableHead>
              <TableHead className="w-[104px] @max-[420px]/page:w-[100px]">
                <span className="sr-only">Links</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((invoice) => {
              const status = INVOICE_STATUS[invoice.status];
              const total = formatPrice(invoice.totalCents);
              const period = periodLabel(invoice.periodStart, invoice.periodEnd);
              return (
                <TableRow key={invoice.id} className="hover:bg-transparent">
                  <TableCell onPointerEnter={showCutText} className="py-2">
                    <span {...CUT} className="block truncate">
                      {invoice.number ?? "Invoice"}
                    </span>
                    <NarrowLine under={760}>
                      <span className="hidden @max-[620px]/page:inline">
                        {total} · {shortDate(invoice.createdAt)} ·{" "}
                      </span>
                      {period}
                    </NarrowLine>
                  </TableCell>
                  <TableCell className="text-muted-foreground @max-[760px]/page:hidden">{period}</TableCell>
                  <TableCell className="text-muted-foreground @max-[620px]/page:hidden">{shortDate(invoice.createdAt)}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[620px]/page:hidden">{total}</TableCell>
                  <TableCell className="pl-3! @max-[420px]/page:pl-0!">
                    {/* One that is due waits only for the people who can pay it. */}
                    <StatusTag tone={status.tone === "warning" && !canPay ? "muted" : status.tone}>{status.text}</StatusTag>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center justify-end gap-3 @max-[420px]/page:gap-2">
                      {invoice.hostedUrl ? <InvoiceLink href={invoice.hostedUrl}>View</InvoiceLink> : null}
                      {invoice.pdfUrl ? <InvoiceLink href={invoice.pdfUrl}>PDF</InvoiceLink> : null}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </SettingsTable>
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
      <SettingsCard>
        <SettingsRow icon={CreditCardIcon} label="Card">
          <span className="text-sm text-muted-foreground">{card ?? "No card saved"}</span>
        </SettingsRow>
        <SettingsRow icon={Mail01Icon} label="Billing email">
          <span className="text-sm wrap-anywhere text-muted-foreground">{billing.billingEmail ?? "None yet"}</span>
        </SettingsRow>
        {canManage ? (
          <CardStrip
            action={
              <Button variant="outline" size="sm" loading={busy} onClick={onManage}>
                Manage card and invoices
                <OutMark className="text-muted-foreground" />
              </Button>
            }
          >
            Change the card, the billing email and details, and download receipts on Stripe.
          </CardStrip>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}
