import * as React from "react";
import { Card } from "@otterflo/ui/components/card";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RulePicker, RuleRow } from "@otterflo/ui/components/rule-picker";
import type { Rule } from "@otterflo/ui/lib/rule-words";
import { BoardBody, Group, Specimen } from "./gallery-kit";

/* ---------- What agents may do ---------- */

const ACTIONS: readonly { label: string; rule: Rule; was?: Rule }[] = [
  { label: "Read and search messages", rule: "allowed" },
  { label: "Post and reply", rule: "allowed", was: "ask" },
  { label: "Write drafts", rule: "needs_approval" },
  { label: "Send direct messages", rule: "ask" },
  { label: "Delete messages", rule: "off" },
];

/** The rules of one account. A click on a row points at it, the word at its right opens the menu. */
function Rules({ pointed: first = null }: { pointed?: string | null }) {
  const [rules, setRules] = React.useState<Record<string, Rule>>({});
  const [pointed, setPointed] = React.useState(first);
  return (
    <Card className="bg-transparent">
      {ACTIONS.map(({ label, rule, was }) => (
        <RuleRow
          key={label}
          label={label}
          was={was}
          changed={was ? "Changed by you, 9:24 AM" : undefined}
          pointed={pointed === label}
          onPoint={() => setPointed(pointed === label ? null : label)}
        >
          <RulePicker label={label} value={rules[label] ?? rule} onPick={(next) => setRules((all) => ({ ...all, [label]: next }))} />
        </RuleRow>
      ))}
    </Card>
  );
}

const nothing = () => undefined;

/** Rules that someone else decides, differ, or can't be changed now. */
function Held() {
  return (
    <Card className="bg-transparent">
      <RuleRow label="Post and reply">
        <RulePicker label="Post and reply" value="allowed" held={{ kind: "lock", rule: "ask" }} onPick={nothing} />
      </RuleRow>
      <RuleRow label="Send direct messages">
        <RulePicker label="Send direct messages" value="allowed" held={{ kind: "floor", rule: "ask" }} onPick={nothing} />
      </RuleRow>
      <RuleRow label="Organize" note="1 tool differs">
        <RulePicker label="Organize" value="needs_approval" onPick={nothing} />
      </RuleRow>
      <RuleRow label="Delete messages">
        <RulePicker label="Delete messages" value="off" readOnly />
      </RuleRow>
      <RuleRow label="Merge a pull request">
        <RulePicker label="Merge a pull request" value="ask" takes={["allowed", "ask", "off"]} disabled onPick={nothing} />
      </RuleRow>
    </Card>
  );
}

const TOOLS: Record<string, Rule> = { "List channels": "allowed", "Read a thread": "allowed", "Search messages": "ask" };

/** Every tool of a kind, and one pick for all of them. */
function Tools() {
  const [rules, setRules] = React.useState(TOOLS);
  const all = new Set(Object.values(rules));
  return (
    <div>
      <SectionTitle
        action={
          <RulePicker
            label="Every read"
            value={all.size === 1 ? [...all][0]! : null}
            onPick={(rule) => setRules(Object.fromEntries(Object.keys(TOOLS).map((name) => [name, rule])))}
            className="pr-4"
          />
        }
      >
        Reads
      </SectionTitle>
      <Card className="bg-transparent">
        {Object.entries(rules).map(([name, rule]) => (
          <RuleRow key={name} label={name}>
            <RulePicker label={name} value={rule} onPick={(next) => setRules((now) => ({ ...now, [name]: next }))} />
          </RuleRow>
        ))}
      </Card>
    </div>
  );
}

export function RulesBoard() {
  return (
    <BoardBody>
      <Group title="The rules of an account" note="A click on a row points at it, for the message box. The word at the right opens the menu with what each rule means.">
        <div className="w-[604px]">
          <Rules pointed="Send direct messages" />
        </div>
      </Group>
      <Group title="Not only the account’s own" note="Locked and kept at least so strict by the workspace, with a tool that differs, for someone who may not change it, and while it saves.">
        <div className="w-[604px]">
          <Held />
        </div>
      </Group>
      <Group title="All at once">
        <div className="w-[604px]">
          <Tools />
        </div>
      </Group>
      <Group title="In a narrow page">
        <div className="flex flex-wrap items-start gap-8">
          <Specimen label="400 wide" className="w-[400px]">
            <Rules />
            <Held />
          </Specimen>
          <Specimen label="280 wide" className="w-[280px]">
            <Held />
          </Specimen>
        </div>
      </Group>
    </BoardBody>
  );
}
