import { useState } from "react";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Segmented } from "@otterflo/ui/components/segmented";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, Alert02Icon, CreditCardIcon, HugeiconsIcon, MinusSignIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { useCheckout, useSetPlan, useTopUp } from "./api";
import {
  allowancesLine,
  blocksLine,
  billingProblem,
  buyableOffers,
  cardLine,
  clampBlocks,
  defaultCommittedSeats,
  FEATURE_LABELS,
  formatMicros,
  formatPrice,
  parseSeats,
  planChange,
  planChangeWords,
  priceLine,
  totalLine,
  offerFor,
  type PlanChoice,
} from "./format";
import type { BuyablePlanId, Interval, Plans, WorkspaceBilling } from "./types";

const INTERVALS: readonly { value: Interval; label: string }[] = [
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly · 2 months free" },
];

/** A fresh key for one purchase: a repeat of the same click answers the first answer. */
function newIdempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Change plan (owners): Free, Pro, Team or Business, monthly or yearly. From Free it goes to
 * Stripe's Checkout (with committed seats for yearly); otherwise it changes the plan here and says
 * what happens now and what at the period's end, and which Business features a downgrade turns off.
 */
export function PlanDialog({
  open,
  onOpenChange,
  workspaceId,
  billing,
  plans,
  initial,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  billing: WorkspaceBilling;
  plans: Plans | undefined;
  /** The plan picked when it opens ("Upgrade to Pro"). */
  initial?: BuyablePlanId;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <PlanDialogBody
          workspaceId={workspaceId}
          billing={billing}
          plans={plans}
          initial={initial}
          onDone={() => onOpenChange(false)}
        />
      ) : null}
    </Dialog>
  );
}

function PlanDialogBody({
  workspaceId,
  billing,
  plans,
  initial,
  onDone,
}: {
  workspaceId: string;
  billing: WorkspaceBilling;
  plans: Plans | undefined;
  initial?: BuyablePlanId;
  onDone: () => void;
}) {
  const current = billing.plan;
  const [choice, setChoice] = useState<PlanChoice>({
    plan: initial ?? (current.id === "free" || current.id === "pro" || current.id === "team" || current.id === "business" ? current.id : "pro"),
    interval: current.interval ?? "month",
  });
  const [seatsText, setSeatsText] = useState(String(defaultCommittedSeats(current)));
  const [error, setError] = useState<string | null>(null);
  const setPlan = useSetPlan(workspaceId);
  const checkout = useCheckout(workspaceId);
  const busy = setPlan.isPending || checkout.isPending;

  const change = planChange(current, choice);
  const words = planChangeWords(billing, plans ?? null, choice);
  const offers = buyableOffers(plans);
  const yearlyCheckout = change.kind === "checkout" && choice.interval === "year";
  const seats = yearlyCheckout ? parseSeats(seatsText) : null;
  const total = yearlyCheckout && seats ? totalLine(offerFor(plans, choice.plan), "year", seats) : null;

  const submit = () => {
    setError(null);
    if (change.kind === "none") return onDone();
    if (change.kind === "checkout") {
      if (choice.plan === "free") return onDone();
      if (yearlyCheckout && seats === null) {
        setError("Enter a whole number of seats, at least 1.");
        return;
      }
      checkout.mutate(
        { kind: "subscription", plan: choice.plan, interval: choice.interval, ...(yearlyCheckout && seats ? { seats } : {}) },
        { onSuccess: ({ url }) => window.location.assign(url), onError: (caught) => setError(billingProblem(caught)) },
      );
      return;
    }
    const interval: Interval | null = choice.plan === "free" ? null : choice.interval;
    setPlan.mutate(
      { plan: choice.plan, interval },
      {
        onSuccess: () => {
          toast.success(change.kind === "now" ? "Plan changed" : change.kind === "keep" ? "Change canceled" : "Change scheduled");
          onDone();
        },
        onError: (caught) => setError(billingProblem(caught)),
      },
    );
  };

  return (
    // It scrolls in a window that is lower than it, such as the Mac app's smallest.
    <DialogContent className="sm:max-w-[600px]">
      <DialogHeader>
        <DialogTitle>Change plan</DialogTitle>
        <DialogDescription>Prices are per active editor. Viewers, commenters and approvers are free.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3">
        <Segmented
          label="Billing interval"
          value={choice.interval}
          items={INTERVALS.map((item) => ({ ...item, disabled: choice.plan === "free" }))}
          onChange={(interval) => {
            setChoice((previous) => ({ ...previous, interval }));
            setError(null);
          }}
        />
        {offers.length === 0 ? (
          <p className="text-sm text-muted-foreground">The plans didn’t load. Close this and try again.</p>
        ) : (
          <RadioGroup
            aria-label="Plan"
            value={choice.plan}
            onValueChange={(value) => {
              setChoice((previous) => ({ ...previous, plan: value as BuyablePlanId }));
              setError(null);
            }}
            className="grid gap-2 sm:grid-cols-2"
          >
            {offers.map((offer) => {
              const isCurrent = offer.id === current.id;
              const picked = offer.id === choice.plan;
              return (
                <label
                  key={offer.id}
                  className={cn(
                    "flex cursor-default items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors",
                    picked ? "border-primary" : "border-line-raised hover:bg-accent",
                  )}
                >
                  <RadioGroupItem value={offer.id} className="mt-0.5" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{offer.name}</span>
                      {isCurrent ? <Badge variant="secondary">Current</Badge> : null}
                    </span>
                    <span className="text-xs text-foreground">{priceLine(offer, choice.plan === "free" ? "month" : choice.interval)}</span>
                    <span className="text-xs text-muted-foreground">{allowancesLine(offer)}</span>
                    {offer.features.length ? <span className="text-xs text-muted-foreground">{offer.features.map((feature) => FEATURE_LABELS[feature]).join(", ")}</span> : null}
                  </span>
                </label>
              );
            })}
          </RadioGroup>
        )}

        <section aria-label="What happens" className="flex flex-col gap-1.5 rounded-lg bg-muted px-3.5 py-3">
          <h3 className="text-sm font-medium text-foreground">{words.title}</h3>
          {words.lines.map((line) => (
            <p key={line} className="text-xs text-muted-foreground">
              {line}
            </p>
          ))}
          {words.turnsOff.length ? (
            <p className="mt-1 flex items-start gap-2 text-xs text-foreground">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                At the period’s end these turn off: {words.turnsOff.join(", ")}. Their data stays and comes back with Business.
                {words.samlLine ? ` ${words.samlLine}` : null}
              </span>
            </p>
          ) : null}
        </section>

        {yearlyCheckout ? (
          <Field data-invalid={seats === null ? true : undefined}>
            <FieldLabel htmlFor="committed-seats">Committed seats</FieldLabel>
            <div>
              <Input
                id="committed-seats"
                inputMode="numeric"
                autoComplete="off"
                value={seatsText}
                className="w-32"
                aria-invalid={seats === null ? true : undefined}
                onChange={(event) => {
                  setSeatsText(event.target.value);
                  setError(null);
                }}
              />
            </div>
            <FieldDescription>{total ?? "At least the editors active in the last 30 days."}</FieldDescription>
          </Field>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        {change.kind === "none" ? null : (
          <Button shortcut="mod+enter" loading={busy} disabled={!plans} onClick={submit}>
            {words.confirm}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}

/**
 * Add credit (owners, paid plans): blocks of `Plans.credit.blockCents`, 1 to `maxBlocks`, on the
 * saved card (with an `Idempotency-Key`, so a repeat can't buy twice) or on Stripe's page.
 */
export function CreditDialog({
  open,
  onOpenChange,
  workspaceId,
  billing,
  plans,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  billing: WorkspaceBilling;
  plans: Plans | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && plans ? <CreditDialogBody workspaceId={workspaceId} billing={billing} plans={plans} onDone={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function CreditDialogBody({ workspaceId, billing, plans, onDone }: { workspaceId: string; billing: WorkspaceBilling; plans: Plans; onDone: () => void }) {
  const { blockCents, maxBlocks } = plans.credit;
  const [blocksText, setBlocksText] = useState("1");
  const typed = /^\d+$/.test(blocksText.trim()) ? Number(blocksText.trim()) : null;
  const valid = typed !== null && typed >= 1 && typed <= maxBlocks;
  const blocks = valid ? typed : clampBlocks(typed ?? 1, maxBlocks);
  const card = cardLine(billing.card);
  const [how, setHow] = useState<"card" | "checkout">(card ? "card" : "checkout");
  // One key per dialog: a second click while the first is on its way is the same purchase.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [error, setError] = useState<string | null>(null);
  const topUp = useTopUp(workspaceId);
  const checkout = useCheckout(workspaceId);
  const busy = topUp.isPending || checkout.isPending;

  // A new amount is a new purchase.
  const pick = (text: string) => {
    setBlocksText(text);
    setIdempotencyKey(newIdempotencyKey());
    setError(null);
  };

  const submit = () => {
    setError(null);
    if (!valid) {
      setError(`Enter a whole number of blocks, from 1 to ${maxBlocks}.`);
      return;
    }
    if (how === "checkout") {
      checkout.mutate({ kind: "credit", blocks }, { onSuccess: ({ url }) => window.location.assign(url), onError: (caught) => setError(billingProblem(caught)) });
      return;
    }
    topUp.mutate(
      { blocks, idempotencyKey },
      {
        onSuccess: ({ credit }) => {
          toast.success("Credit added", { description: `The balance is ${formatMicros(credit.balanceMicros)}.` });
          onDone();
        },
        onError: (caught) => {
          setError(billingProblem(caught));
          // A refusal is final for this key, so a new try is a new purchase. After a network error
          // or 503 the key stays: the purchase may have gone through, and a retry must not buy twice.
          if (isApiError(caught) && [400, 402, 403, 409].includes(caught.status)) setIdempotencyKey(newIdempotencyKey());
        },
      },
    );
  };

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Add credit</DialogTitle>
        <DialogDescription>Credit pays for AI, cloud time and storage past the plan’s allowances. It never expires.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <Field>
          <FieldLabel id="credit-blocks-label">Amount</FieldLabel>
          <div className="flex items-center gap-2" role="group" aria-labelledby="credit-blocks-label">
            {/* They keep the cursor while a payment is on its way, or ⌘↵ would find nothing after a refusal. */}
            <Button variant="outline" size="icon" aria-label="Fewer blocks" title="Fewer blocks" disabled={blocks <= 1 || busy} focusableWhenDisabled onClick={() => pick(String(clampBlocks(blocks - 1, maxBlocks)))}>
              <HugeiconsIcon icon={MinusSignIcon} strokeWidth={1.75} />
            </Button>
            <Input
              aria-label="Blocks"
              inputMode="numeric"
              autoComplete="off"
              className="w-16 text-center tabular-nums"
              value={blocksText}
              aria-invalid={valid ? undefined : true}
              onChange={(event) => pick(event.target.value)}
            />
            <Button variant="outline" size="icon" aria-label="More blocks" title="More blocks" disabled={blocks >= maxBlocks || busy} focusableWhenDisabled onClick={() => pick(String(clampBlocks(blocks + 1, maxBlocks)))}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
            </Button>
            <span className="ml-1 text-sm text-foreground tabular-nums">{valid ? blocksLine(blocks, blockCents) : ""}</span>
          </div>
          <FieldDescription>Up to {maxBlocks} blocks at once.</FieldDescription>
        </Field>
        {card ? (
          <Field>
            <FieldLabel id="credit-how-label">Pay with</FieldLabel>
            {/* A field makes what is right in it as wide as itself. */}
            <div className="flex">
              <Segmented
                label="Pay with"
                value={how}
                items={[
                  { value: "card", label: "The saved card" },
                  { value: "checkout", label: "Stripe’s page" },
                ]}
                onChange={(value) => {
                  setHow(value);
                  setError(null);
                }}
              />
            </div>
            <FieldDescription className="flex items-center gap-1.5">
              {how === "card" ? (
                <>
                  <HugeiconsIcon icon={CreditCardIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                  {card}
                </>
              ) : (
                "You pay on Stripe’s page, then come back here."
              )}
            </FieldDescription>
          </Field>
        ) : (
          <p className="text-xs text-muted-foreground">There’s no saved card yet. You pay on Stripe’s page, then come back here.</p>
        )}
        {error ? <FieldError>{error}</FieldError> : null}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button shortcut="mod+enter" loading={busy} onClick={submit}>
          {how === "card" ? `Pay ${formatPrice(blocks * blockCents)}` : "Continue to checkout"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
