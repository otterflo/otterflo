import type { ParamSpec } from "@otterflo/cad";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Switch } from "@otterflo/ui/components/switch";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useId, useRef, useState } from "react";
import { clampParam, formatParam, paramKind, paramLabel, paramStep, parseNumberField, scrubValue, type ParamValue } from "./lib/params-edit";

/*
 * One parameter in the inspector's Dimensions: label at the left, the field at the right. Numbers
 * are compact fields: type and press Enter, ↑ ↓ to step (Shift for ten), or drag the label left
 * and right to scrub. Booleans are switches, options selects. Millimeters need no unit (the
 * section says mm); degrees show °.
 */

type Props = {
  name: string;
  spec: ParamSpec;
  value: ParamValue;
  disabled?: boolean;
  /** Every change: the view rebuilds at once and saves params.json when changes settle. */
  onChange(value: ParamValue): void;
};

const UNIT_MARK: Record<string, string> = { deg: "°" };

export function ParamField({ name, spec, value, disabled, onChange }: Props) {
  const id = useId();
  const label = paramLabel(name, spec);
  const kind = paramKind(spec);

  return (
    <div className="flex min-h-8 items-center gap-3">
      {kind === "number" ? (
        <ScrubLabel htmlFor={id} title={label} spec={spec} value={typeof value === "number" ? value : Number(value) || 0} disabled={disabled} onChange={onChange}>
          {label}
        </ScrubLabel>
      ) : (
        <label htmlFor={id} title={label} className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {label}
        </label>
      )}
      {kind === "number" ? (
        <NumberInput id={id} spec={spec} value={typeof value === "number" ? value : Number(value) || 0} disabled={disabled} onChange={onChange} />
      ) : kind === "boolean" ? (
        <Switch size="sm" id={id} checked={value === true} disabled={disabled} onCheckedChange={(checked) => onChange(checked)} aria-label={label} className="data-disabled:cursor-not-allowed data-disabled:opacity-50" />
      ) : kind === "option" ? (
        <Select value={String(value)} disabled={disabled} onValueChange={(next) => next !== null && onChange(optionValue(spec, String(next)))}>
          <SelectTrigger id={id} className="w-fit max-w-[148px] min-w-[88px]" aria-label={label}>
            <SelectValue>{optionLabel(String(value))}</SelectValue>
          </SelectTrigger>
          <SelectContent align="end">
            {spec.options!.map((option) => (
              <SelectItem key={String(option)} value={String(option)}>
                {optionLabel(String(option))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <TextInput id={id} value={String(value)} disabled={disabled} onChange={onChange} />
      )}
    </div>
  );
}

/** "assembled" → "Assembled": options read as sentence case; the file keeps its own words. */
function optionLabel(option: string): string {
  return option ? option[0]!.toUpperCase() + option.slice(1) : option;
}

function optionValue(spec: ParamSpec, text: string): ParamValue {
  const match = spec.options?.find((option) => String(option) === text);
  return match ?? text;
}

function ScrubLabel({
  htmlFor,
  title,
  spec,
  value,
  disabled,
  onChange,
  children,
}: {
  htmlFor: string;
  title: string;
  spec: ParamSpec;
  value: number;
  disabled?: boolean;
  onChange(value: number): void;
  children: React.ReactNode;
}) {
  const drag = useRef<{ x: number; start: number; moved: boolean; last: number } | null>(null);
  return (
    <label
      htmlFor={htmlFor}
      className={cn("min-w-0 flex-1 truncate text-sm text-muted-foreground select-none", !disabled && "cursor-ew-resize hover:text-foreground")}
      title={disabled ? title : `${title}: drag to change`}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, start: value, moved: false, last: value };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const dx = event.clientX - current.x;
        if (!current.moved && Math.abs(dx) < 3) return;
        current.moved = true;
        const next = scrubValue(spec, current.start, dx, { shift: event.shiftKey, alt: event.altKey });
        if (next !== current.last) {
          current.last = next;
          onChange(next);
        }
      }}
      onPointerUp={(event) => {
        const current = drag.current;
        drag.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        // A drag isn't a click: keep focus where it was.
        if (current?.moved) event.preventDefault();
      }}
      onClick={(event) => {
        if (drag.current?.moved) event.preventDefault();
      }}
    >
      {children}
    </label>
  );
}

function NumberInput({ id, spec, value, disabled, onChange }: { id: string; spec: ParamSpec; value: number; disabled?: boolean; onChange(value: number): void }) {
  const shown = formatParam(spec, value);
  const [draft, setDraft] = useState<string | null>(null);
  const mark = spec.unit ? UNIT_MARK[spec.unit] : undefined;

  // A new value from outside (a drag, the file) replaces what isn't being typed.
  useEffect(() => {
    setDraft((current) => (current !== null && document.activeElement?.id === id ? current : null));
  }, [shown, id]);

  const commit = () => {
    if (draft === null) return;
    const next = parseNumberField(spec, draft);
    setDraft(null);
    if (next !== null && next !== value) onChange(next);
  };
  const step = (direction: 1 | -1, big: boolean) => {
    const next = clampParam(spec, value + direction * paramStep(spec) * (big ? 10 : 1));
    setDraft(null);
    if (next !== value) onChange(next);
  };
  const props = {
    id,
    value: draft ?? shown,
    disabled,
    inputMode: "decimal" as const,
    autoComplete: "off",
    spellCheck: false,
    className: "text-right tabular-nums",
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.currentTarget.value),
    onBlur: commit,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        commit();
        event.currentTarget.select();
      } else if (event.key === "Escape") {
        setDraft(null);
        event.currentTarget.blur();
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        step(event.key === "ArrowUp" ? 1 : -1, event.shiftKey);
      }
    },
  };
  if (mark) {
    return (
      <InputGroup className="w-[88px] shrink-0 pr-2">
        <InputGroupInput {...props} />
        <InputGroupAddon align="end">{mark}</InputGroupAddon>
      </InputGroup>
    );
  }
  return <Input {...props} className={cn(props.className, "w-[88px] shrink-0")} />;
}

function TextInput({ id, value, disabled, onChange }: { id: string; value: string; disabled?: boolean; onChange(value: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onChange(draft);
    setDraft(null);
  };
  return (
    <Input
      id={id}
      value={draft ?? value}
      disabled={disabled}
      className="w-[120px] shrink-0"
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setDraft(null);
      }}
    />
  );
}
