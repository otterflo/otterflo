import * as React from "react";
import { ChangePicture, type ChangePictureContent } from "@otterflo/ui/components/change-picture";
import { BoardBody, Group, Specimen } from "./gallery-kit";

/* ---------- What a change looks like ---------- */

/** A stand-in for a design: a card with a number on it, crossed out or not. */
const Post = ({ both = false }: { both?: boolean }) => (
  <svg viewBox="0 0 400 124" className="size-full" aria-hidden preserveAspectRatio="xMidYMid slice">
    <rect width="400" height="124" className="fill-agent" />
    <text x="116" y="74" className="fill-primary-foreground text-[64px] font-bold">
      0.4
    </text>
    {both ? <path d="M40 62H96" className="stroke-primary-foreground" strokeWidth="6" strokeLinecap="round" /> : null}
    <circle cx="290" cy="96" r="38" fill="none" className="stroke-primary-foreground" strokeWidth="10" />
  </svg>
);

const WORDS: readonly { what: string; content: ChangePictureContent; more?: number }[] = [
  { what: "One word", content: { kind: "words", before: "Start with the bug", after: "Start with the customer" } },
  { what: "Its parts, as a caller found them", content: { kind: "words", parts: [{ text: "Exports people can schedule " }, { text: "Move to January 18?", mark: "added" }] } },
  { what: "A new line", content: { kind: "words", before: "", after: "Your notes are back" } },
  {
    what: "Two of them",
    content: { kind: "words", parts: [{ text: "Dates show in UTC", mark: "added" }, { text: "Search skips old notes", mark: "added" }] },
    more: 2,
  },
  { what: "In the middle of a sentence", content: { kind: "words", before: "Send it to the four customers, then tell Riley.", after: "Send it to the nine customers who asked, then tell Riley." } },
  { what: "A new name", content: { kind: "words", before: "plan.md", after: "january-plan.md" } },
];

const LINES: ChangePictureContent = {
  kind: "lines",
  lines: [
    { text: "Export your customers", mark: "added", heading: true },
    { text: "Open Customers and choose Export. You get one file with every customer, your notes included.", mark: "added" },
  ],
};

const MIXED: ChangePictureContent = {
  kind: "lines",
  code: true,
  lines: [
    { text: "export const listCustomers = (page: number) =>" },
    { text: "  db.customers.findMany()", mark: "removed" },
    { text: "  db.customers.findMany({ take: 50, skip: page * 50, include: { notes: false } })", mark: "added" },
    { text: "" },
    { text: "export const customer = (id: string) => db.customers.find(id)" },
    { text: "a sixth line" },
    { text: "and a seventh" },
  ],
};

const BUGS: ChangePictureContent = {
  kind: "rows",
  rows: [
    { cells: ["Back button forgets your search", "2 customers"], mark: "added" },
    { cells: ["Phone numbers lose the country code", "2 customers"], mark: "added" },
  ],
};

const SHEET: ChangePictureContent = {
  kind: "rows",
  header: ["Bug", "Hurts", "Status", "Since", "Who", "Found by"],
  rows: [
    { cells: ["Exports lose notes", { before: "2 customers", after: "4 customers" }, "Fixed", "Dec 21", "Sam Taylor", "Kestrel"] },
    { cells: ["Dates show in UTC", "9 customers", { before: "", after: "In review" }, "Dec 27", "Otterflo", "Tidewell"] },
    { cells: ["Old export button", "1 customer", "Closed", "Dec 3", "Quinn Foster", "Oakline"], mark: "removed" },
  ],
};

const FILES: ChangePictureContent = {
  kind: "files",
  names: [{ name: "customers/list.ts", added: 52, removed: 21 }, { name: "customers/list.test.ts", added: 1204 }, { name: "customers/old-list.ts", removed: 38 }, "logo.png"],
};

function Pictures({ width }: { width: number }) {
  return (
    <div className="flex max-w-full flex-col gap-4" style={{ width }}>
      <ChangePicture {...LINES} more={9} />
      <ChangePicture {...MIXED} />
      <ChangePicture {...BUGS} />
      <ChangePicture {...SHEET} />
      <ChangePicture {...FILES} more={3} />
      <ChangePicture kind="pair" before={<Post />} after={<Post both />} more={2} />
    </div>
  );
}

export function ChangesBoard() {
  return (
    <BoardBody>
      <Group title="Words" note="ChangePicture. What was taken out is red and struck through, what is new is green. A long line wraps.">
        <div className="grid max-w-[760px] grid-cols-[180px_1fr] items-center gap-x-4 gap-y-3">
          {WORDS.map(({ what, content, more }) => (
            <React.Fragment key={what}>
              <span className="text-xs text-muted-foreground">{what}</span>
              <ChangePicture {...content} more={more} />
            </React.Fragment>
          ))}
        </div>
        <Specimen label="With no room">
          <div className="w-[240px]">
            <ChangePicture
              kind="words"
              before="Open Customers, choose Export and wait for the email with the file in it."
              after="Open Customers and choose Export. You get one file with every customer, your notes included, at once and without an email."
            />
          </div>
        </Specimen>
      </Group>
      <Group title="Lines, rows, files and pictures" note="At most five of each, and how many more there are. Columns with no room go away; the first one stays.">
        <Pictures width={792} />
      </Group>
      <Group title="Narrow" note="In a chat's card and in a very narrow column.">
        <div className="flex flex-wrap items-start gap-6">
          <Pictures width={360} />
          <Pictures width={220} />
        </div>
      </Group>
      <Group title="Pointed at" note="`pointed`, while you say what to do about it.">
        <div className="flex max-w-[520px] flex-col gap-4">
          <ChangePicture {...WORDS[0]!.content} pointed className="w-fit" />
          <ChangePicture {...BUGS} pointed />
          <ChangePicture kind="pair" before={<Post />} after={<Post both />} pointed />
          <ChangePicture kind="pair" after={<Post both />} labels={["Before", "New"]} height={164} />
          <ChangePicture kind="pair" />
        </div>
      </Group>
    </BoardBody>
  );
}
