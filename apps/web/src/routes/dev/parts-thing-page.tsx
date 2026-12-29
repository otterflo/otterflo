import { Card } from "@otterflo/ui/components/card";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { Crumbs, HeaderButton, PageHeader } from "@otterflo/ui/components/page-header";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RulePicker, RuleRow } from "@otterflo/ui/components/rule-picker";
import { Tag } from "@otterflo/ui/components/tag";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { BoardBody, Group, Specimen } from "./gallery-kit";
import { Page } from "./parts-boards";
import { Place } from "./parts-story";

const nothing = () => undefined;

/** An app's account: its top row, then what the page is about, then its parts. */
function Account({ long = false }: { long?: boolean }) {
  const name = long ? "Acme Slack for the shops in the south and the west" : "Acme Slack";
  return (
    <div className="flex h-[380px] flex-col">
      <PageHeader actions={<HeaderButton label="More" onClick={nothing} />}>
        <Crumbs items={[{ icon: <ColorIcon name="plugins" />, label: "Plugins", render: <Place /> }, { icon: <ProviderTile provider="slack" size={16} />, label: name }]} />
      </PageHeader>
      <PageBody>
        <ThingHead
          picture={<ProviderTile provider="slack" size={56} />}
          name={name}
          tags={long ? <Tag tone="red">Can't connect</Tag> : undefined}
          action={<ChoiceButton size="lg">{long ? "Used by 3 team folders" : "Used by everyone"}</ChoiceButton>}
        >
          <span>Connected by you</span>
          {long ? <span>3 channels</span> : null}
        </ThingHead>
        <SectionTitle className="mt-6 mb-1.5" action={<Place>See all</Place>}>
          What agents can do
        </SectionTitle>
        <Card className="bg-transparent">
          {["Read and search messages", "Post and reply", "Send direct messages", "Delete messages"].map((label, index) => (
            <RuleRow key={label} label={label}>
              <RulePicker label={label} value={index < 2 ? "allowed" : "ask"} onPick={nothing} />
            </RuleRow>
          ))}
        </Card>
      </PageBody>
    </div>
  );
}

/** The page of one thing: what stands under its top row, and how it starts. */
export function ThingPageBoard() {
  return (
    <BoardBody>
      <Group
        title="A page about one thing"
        note="PageBody under the top row: the one thing that scrolls, a column of 760 in the middle, 48 from the sides and 24 when it is narrow. ThingHead starts it: the picture, the name, a quiet line, and the one thing to pick about it."
      >
        <Page width={1100}>
          <Account />
        </Page>
        <div className="flex flex-wrap items-start gap-6">
          {[700, 490, 360].map((width) => (
            <Specimen key={width} label={`${width}`} className="max-w-full">
              <Page width={width}>
                <Account long={width < 700} />
              </Page>
            </Specimen>
          ))}
        </div>
      </Group>
    </BoardBody>
  );
}
