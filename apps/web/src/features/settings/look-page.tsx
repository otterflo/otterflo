import { useTheme } from "next-themes";
import { useId, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { RadioCard, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Switch } from "@otterflo/ui/components/switch";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { useMoreDetail } from "@/shell/more-detail";
import { CodeAdds, HomeAdds, HomePicture, Picture } from "./look-pictures";
import { ChosenMark, SettingsCard, SettingsPage, SettingsSection } from "./settings-page";

const MODES = [
  { value: "light", name: "Light" },
  { value: "dark", name: "Dark" },
  { value: "system", name: "Same as my computer" },
] as const;

/**
 * Settings › Look, by pictures: light or dark, which is this device's, and "More detail", which goes
 * with the person. The workspace's menu has both too, and what is changed there shows here.
 */
export function LookPage() {
  return (
    <SettingsPage title="Look" width={760}>
      <SettingsSection title="Light or dark" className="gap-4">
        <LightOrDark />
      </SettingsSection>
      <MoreDetail />
    </SettingsPage>
  );
}

function LightOrDark() {
  const { theme = "system", setTheme } = useTheme();
  return (
    <RadioGroup
      aria-label="Light or dark"
      value={theme}
      onValueChange={(value) => setTheme(String(value))}
      className="grid-cols-3 gap-5 @max-[620px]/page:gap-4 @max-[480px]/page:grid-cols-2"
    >
      {MODES.map(({ value, name }) => (
        <RadioCard key={value} value={value} className="group/mode gap-2.5 rounded-none border-0 bg-transparent hover:bg-transparent focus-visible:bg-transparent">
          <span className="relative block">
            {/* The ring lies 4 outside the picture, so the picture keeps its size when it is chosen. */}
            <span
              aria-hidden
              className="absolute -inset-1 rounded-[15px] border-2 border-transparent group-hover/mode:border-line-raised group-focus-visible/mode:border-border-focus group-data-checked/mode:border-primary group-focus-visible/mode:group-data-checked/mode:border-primary-hover"
            />
            <HomePicture mode={value} />
          </span>
          <span className="flex min-w-0 items-start gap-[7px] text-sm">
            <span className="min-w-0">{name}</span>
            <ChosenMark className="mt-px" />
          </span>
        </RadioCard>
      ))}
    </RadioGroup>
  );
}

function MoreDetail() {
  const { on, flip } = useMoreDetail();
  return (
    <PictureCard
      title="More detail"
      line="Agents at work, branches, code"
      checked={on}
      onCheckedChange={flip}
      pages={[
        { icon: "home", name: "Home", picture: <HomeAdds /> },
        { icon: "code", name: "Code", picture: <CodeAdds /> },
      ]}
    />
  );
}

/** A switch with a picture of every page it changes: what it is called and one line about it, then the pages in small. */
export function PictureCard({
  title,
  line,
  checked,
  onCheckedChange,
  pages,
}: {
  title: string;
  line: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Two of them side by side, one under the other on a narrow page. */
  pages: { icon: ColorIconName; name: string; picture: ReactNode }[];
}) {
  const id = useId();
  // On a card the page's tokens are a step lighter in dark; the pictures are of whole pages, so they start over.
  const dark = useTheme().resolvedTheme === "dark";
  return (
    <SettingsCard className="gap-4 px-5 pt-4 pb-[18px]">
      <div className="flex items-center justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span id={`${id}-title`} className="text-[15px] leading-[22px] font-medium">
            {title}
          </span>
          <span id={`${id}-line`} className="text-sm text-muted-foreground">
            {line}
          </span>
        </div>
        <Switch aria-labelledby={`${id}-title`} aria-describedby={`${id}-line`} checked={checked} onCheckedChange={(next) => onCheckedChange(next)} />
      </div>
      <div className="grid grid-cols-2 gap-5 @max-[620px]/page:gap-4 @max-[480px]/page:grid-cols-1">
        {pages.map(({ icon, name, picture }) => (
          <figure key={name} className="flex min-w-0 flex-col gap-2.5">
            <Picture mode={dark ? "dark" : "light"} className="rounded-lg">
              {picture}
            </Picture>
            <figcaption className="flex items-center gap-[7px] text-sm">
              <ColorIcon name={icon} size={16} />
              {name}
            </figcaption>
          </figure>
        ))}
      </div>
    </SettingsCard>
  );
}
