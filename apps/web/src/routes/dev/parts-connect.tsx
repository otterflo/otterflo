import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ConnectCard, ConnectCards } from "@otterflo/ui/components/connect-card";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { BoardBody, Group, Specimen } from "./gallery-kit";
import { Page } from "./parts-boards";
import { Place } from "./parts-story";

const APPS = [
  { provider: "google-drive", name: "Google Drive", line: "Files", state: "connected" },
  { provider: "zendesk", name: "Zendesk", line: "Support tickets" },
  { provider: "quickbooks", name: "QuickBooks", line: "Invoices and bills" },
  { provider: "slack", name: "Slack", line: "Messages", state: "connected" },
  { provider: "google-business", name: "Google Business Profile", line: "Reviews and opening hours", state: "asked" },
  { provider: "hubspot", name: "HubSpot", line: "Contacts and deals" },
  { provider: "figma", name: "Figma", line: "Designs", state: "off" },
] as const;

type App = (typeof APPS)[number] & { state?: "connected" | "asked" | "off" };

const logo = (provider: string) => <ProviderTile provider={provider} size={34} />;

const STATES = { connected: <Tag tone="green">Connected</Tag>, asked: <Tag tone="gray">Asked for</Tag>, off: <Tag tone="gray">Not allowed</Tag> };

function Connect({ name }: { name: string }) {
  return (
    <Button size="sm" variant="outline" aria-label={`Connect ${name}`} onClick={() => {}}>
      Connect
    </Button>
  );
}

function AllApps() {
  return (
    <ConnectCards aria-label="All apps" wide>
      {APPS.map(({ provider, name, line, state }: App) => (
        <ConnectCard key={provider} picture={logo(provider)} name={name} line={line} render={<Place />} state={state ? STATES[state] : undefined} action={state ? undefined : <Connect name={name} />} />
      ))}
    </ConnectCards>
  );
}

const SKILLS = [
  { name: "Write up a call", line: "Turns a call into a note for the customer’s file, with what was promised and by when." },
  { name: "Answer a support question", line: "Finds the help article that fits and answers in our own words." },
  { name: "Check a contract for what is unusual before anyone signs it", line: "Reads it against our own terms." },
];

function Skills() {
  return (
    <ConnectCards aria-label="Verified skills" wide least={440}>
      {SKILLS.map(({ name, line }) => (
        <ConnectCard
          key={name}
          picture={<ColorIcon name="skill" />}
          name={name}
          lines={2}
          line={line}
          render={<Place />}
          action={
            <Button size="sm" variant="outline" aria-label={`Add ${name}`} onClick={() => {}}>
              Add
            </Button>
          }
        />
      ))}
    </ConnectCards>
  );
}

/** Many things to add, side by side. */
export function ConnectBoard() {
  return (
    <BoardBody>
      <Group
        title="More to connect"
        note="ConnectCard in ConnectCards: its picture, its name and a quiet line. The whole card is one link. Three in a row at most, by the room there is."
      >
        <Page width={700} className="px-12 py-5">
          <SectionTitle action={<Place>See all</Place>} className="mb-1.5">
            More to connect
          </SectionTitle>
          <ConnectCards aria-label="More to connect">
            {APPS.slice(0, 3).map(({ provider, name, line }) => (
              <ConnectCard key={provider} picture={logo(provider)} name={name} line={line} render={<Place />} />
            ))}
          </ConnectCards>
        </Page>
      </Group>
      <Group title="With what is true of each" note="ConnectCards wide: a state, or one small button, which never opens the card. Then a card stays 260 wide at least.">
        <Page width={1100} className="px-12 py-5">
          <AllApps />
        </Page>
        <div className="flex flex-wrap items-start gap-6">
          <Page width={700} className="px-12 py-5">
            <AllApps />
          </Page>
          <Page width={360} className="px-6 py-5">
            <AllApps />
          </Page>
        </div>
      </Group>
      <Group title="With a sentence" note="lines={2}, where the line says what the thing does. least={440} gives it the room, so nothing of it is cut.">
        <Page width={1100} className="px-12 py-5">
          <Skills />
        </Page>
      </Group>
      <div className="flex flex-wrap items-start gap-6">
        <Specimen label="Hover, focus" className="w-[204px] px-2">
          <ConnectCard picture={logo("zendesk")} name="Zendesk" line="Support tickets" data-preview="hover" render={<Place />} />
        </Specimen>
        <Specimen label="Pointed at" className="w-[204px] px-2">
          <ConnectCard picture={logo("zendesk")} name="Zendesk" line="Support tickets" pointed render={<Place />} />
        </Specimen>
        <Specimen label="A long name" className="w-[204px] px-2">
          <ConnectCard picture={logo("google-business")} name="Google Business Profile for every shop" line="Reviews, opening hours and photos" render={<Place />} />
        </Specimen>
        <Specimen label="Read from the right" className="w-[204px] px-2">
          <ConnectCard picture={logo("shopify")} name="متجر أكمي للمنتجات اليدوية والهدايا" line="الطلبات والمنتجات والعملاء في مكان واحد" render={<Place />} />
        </Specimen>
        <Specimen label="Not a link" className="w-[204px] px-2">
          <ConnectCard picture={<ColorIcon name="plugins" />} name="Only a name" />
        </Specimen>
      </div>
    </BoardBody>
  );
}
