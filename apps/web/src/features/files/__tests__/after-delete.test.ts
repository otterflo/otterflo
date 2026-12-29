import { describe, expect, it } from "vitest";
import { at } from "@/lib/links";
import { pageAfterDelete } from "../after-delete";

const ID = "78a051a9-e5a8-4385-9630-9f95029150e7";
const IN_ADDRESS = ID.replaceAll("-", "");

describe("where someone goes who deleted what their page shows", () => {
  it("is all designs, from the design's own page", () => {
    expect(pageAfterDelete(`/w/acme/design/first-screen-${IN_ADDRESS}`, { id: ID })).toEqual(at.designs());
  });

  it("is the tasks, from the task's own page", () => {
    expect(pageAfterDelete("/w/acme/tasks/DEV-52/dates-show-in-utc", { id: ID }, true)).toEqual(at.tasks());
    expect(pageAfterDelete("/w/acme/tasks/DEV-52", { id: ID })).toBeNull();
  });

  it("is nowhere else when the page shows another thing", () => {
    for (const path of ["/w/acme", "/w/acme/design", `/w/acme/design/other-${"0".repeat(32)}`, `/w/acme/files/first-screen-${IN_ADDRESS}`, "/w/acme/tasks/all"]) expect(pageAfterDelete(path, { id: ID }, true)).toBeNull();
  });
});
