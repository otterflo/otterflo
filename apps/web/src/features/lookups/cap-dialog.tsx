import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldError } from "@otterflo/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Label } from "@otterflo/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { parseDollars } from "@/features/spend/money";
import { capLabel } from "./format";
import { CAP_MAX_CENTS, CAP_MIN_CENTS } from "./model";

/** What the dialog's fields say: a cap in cents, no cap, or why not. */
export function readCap(mode: "cap" | "none", amount: string): { ok: true; cents: number | null } | { ok: false; error: string } {
  if (mode === "none") return { ok: true, cents: null };
  const cents = parseDollars(amount);
  if (cents === null) return { ok: false, error: "Enter an amount in dollars, like 50." };
  if (cents < CAP_MIN_CENTS) return { ok: false, error: `The smallest cap is ${capLabel(CAP_MIN_CENTS)}.` };
  if (cents > CAP_MAX_CENTS) return { ok: false, error: `The largest cap is ${capLabel(CAP_MAX_CENTS)}.` };
  return { ok: true, cents };
}

/**
 * Change cap (owners): dollars a month, or no cap. Lookups stop at the cap until the 1st; agents
 * say why.
 */
export function CapDialog({
  open,
  monthlyCapCents,
  saving,
  onSave,
  onClose,
}: {
  open: boolean;
  monthlyCapCents: number | null;
  saving: boolean;
  onSave: (cents: number | null) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <CapForm monthlyCapCents={monthlyCapCents} saving={saving} onSave={onSave} /> : null}
    </Dialog>
  );
}

function CapForm({ monthlyCapCents, saving, onSave }: { monthlyCapCents: number | null; saving: boolean; onSave: (cents: number | null) => void }) {
  const [mode, setMode] = useState<"cap" | "none">(monthlyCapCents === null ? "none" : "cap");
  const [amount, setAmount] = useState(monthlyCapCents === null ? "50" : String(monthlyCapCents / 100));
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const read = readCap(mode, amount);
    if (!read.ok) {
      setError(read.error);
      return;
    }
    onSave(read.cents);
  };
  return (
    <DialogContent className="sm:max-w-[420px]">
      <DialogHeader>
        <DialogTitle>Monthly cap for lookups</DialogTitle>
        <DialogDescription>At the cap, lookups stop until the 1st and agents say why. Lookups are charged at cost from the workspace balance.</DialogDescription>
      </DialogHeader>
      <form
        id="lookup-cap-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex flex-col gap-4"
      >
        <RadioGroup value={mode} onValueChange={(value) => setMode(value as "cap" | "none")} className="gap-3">
          <div className="flex flex-col gap-2">
            <Label className="flex items-center gap-2.5 font-normal">
              <RadioGroupItem value="cap" />
              Cap lookups at
            </Label>
            <Field data-invalid={error ? true : undefined} className="pl-[26px]">
              <InputGroup size="lg">
                <InputGroupAddon>$</InputGroupAddon>
                <InputGroupInput
                  aria-label="Monthly cap in dollars"
                  inputMode="decimal"
                  autoComplete="off"
                  autoFocus={mode === "cap"}
                  disabled={mode !== "cap"}
                  value={amount}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) => {
                    setAmount(event.target.value);
                    if (error) setError(null);
                  }}
                  className="tabular-nums"
                />
                <InputGroupAddon align="end" className="text-xs">
                  a month
                </InputGroupAddon>
              </InputGroup>
              <FieldError>{error}</FieldError>
            </Field>
          </div>
          <Label className="flex items-center gap-2.5 font-normal">
            <RadioGroupItem value="none" />
            No cap
          </Label>
        </RadioGroup>
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="lookup-cap-form" shortcut="mod+enter" loading={saving}>
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
