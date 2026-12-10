import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, HugeiconsIcon, Mic01Icon } from "@otterflo/ui/lib/icons";
import type { DictationEngine } from "./engine";
import { DICTATION_LANGUAGES, languageLabel } from "./languages";
import { closeStream, openMicrophone } from "./recorder";
import type { DictationSettings } from "./settings";
import { useLevel, useMicrophones } from "./use-microphones";

/*
 * The dictation menu, behind the chevron beside the mic (contracts/product-api.md, "Dictation"):
 * the input's live level, the microphones with the picked one checked, and Language. While it is
 * open it listens to the picked microphone for the meter (the recording's own stream while one
 * goes), and lets go of it when it closes.
 */

const DEFAULT = "default";
/** A quiet line in the menu, not an item: it takes no focus. */
const NOTE = "px-1.5 py-1 text-xs text-muted-foreground";

export function DictationMenu({
  engine,
  settings,
  onSettingsChange,
  recordingStream,
  disabled,
}: {
  engine: DictationEngine;
  settings: DictationSettings;
  onSettingsChange: (patch: Partial<DictationSettings>) => void;
  /** The recording's stream, while one goes: the meter reads it rather than opening another. */
  recordingStream: MediaStream | null;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { microphones, defaultLabel, labeled, refresh } = useMicrophones();
  const [meterStream, setMeterStream] = useState<MediaStream | null>(null);

  // The meter's own stream while the menu is open and nothing records.
  useEffect(() => {
    if (!open || recordingStream) return;
    let stream: MediaStream | null = null;
    let gone = false;
    openMicrophone(settings.deviceId)
      .then((opened) => {
        if (gone) return closeStream(opened);
        stream = opened;
        setMeterStream(opened);
        // Allowed now: the browser names the microphones.
        refresh();
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      closeStream(stream);
      setMeterStream(null);
    };
  }, [open, recordingStream, settings.deviceId, refresh]);

  const level = useLevel(open ? (recordingStream ?? meterStream) : null);
  const picked = settings.deviceId && microphones.some((microphone) => microphone.deviceId === settings.deviceId) ? settings.deviceId : DEFAULT;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Microphone and language"
                  disabled={disabled}
                  className="w-4 rounded-l-none text-muted-foreground"
                />
              }
            />
          }
        >
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className="size-3" />
        </TooltipTrigger>
        <TooltipContent>Microphone and language</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" side="top" className="w-64">
        <div className="flex h-[30px] items-center gap-2 px-1.5" role="presentation">
          <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div
            role="meter"
            aria-label="Input level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level * 100)}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-primary transition-[width] duration-75" style={{ width: `${Math.max(level > 0.02 ? 4 : 0, Math.round(level * 100))}%` }} />
          </div>
        </div>
        <DropdownMenuSeparator />
        {engine === "server" ? (
          <DropdownMenuRadioGroup value={picked} onValueChange={(value) => onSettingsChange({ deviceId: value === DEFAULT ? null : String(value) })}>
            <DropdownMenuRadioItem value={DEFAULT} closeOnClick>
              <span className="truncate">{defaultLabel ?? "Default microphone"}</span>
            </DropdownMenuRadioItem>
            {microphones.map((microphone) => (
              <DropdownMenuRadioItem key={microphone.deviceId} value={microphone.deviceId} closeOnClick>
                <span className="truncate">{microphone.label}</span>
              </DropdownMenuRadioItem>
            ))}
            {!labeled && microphones.length > 0 ? <p className={NOTE}>Names show once you allow the microphone.</p> : null}
          </DropdownMenuRadioGroup>
        ) : (
          <p className={NOTE}>Uses your browser's speech recognition, with your system's microphone.</p>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            Language
            <span className="ml-auto text-xs text-muted-foreground">{languageLabel(settings.language)}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 w-48">
            <DropdownMenuRadioGroup value={settings.language} onValueChange={(value) => onSettingsChange({ language: String(value) })}>
              <DropdownMenuRadioItem value="auto" closeOnClick>
                Auto
              </DropdownMenuRadioItem>
              <DropdownMenuSeparator />
              {DICTATION_LANGUAGES.map((language) => (
                <DropdownMenuRadioItem key={language.tag} value={language.tag} closeOnClick>
                  {language.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
