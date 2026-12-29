import { useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { HugeiconsIcon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { hidePassword } from "./connect";

/** The connection string. Its password shows as dots once the field loses focus. */
export function ConnectionField({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  label,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  describedBy?: string;
  /** Where nothing on screen names the field. */
  label?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <InputGroup className="h-8">
      <InputGroupInput
        id={id}
        aria-label={label}
        value={focused ? value : hidePassword(value)}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="postgresql://otterflo_reader:password@db.example.com:5432/prod"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
      <InputGroupAddon align="end" className="gap-1 text-xs">
        <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Encrypted
      </InputGroupAddon>
    </InputGroup>
  );
}
