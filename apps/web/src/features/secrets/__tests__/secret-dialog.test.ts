import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyForm, type SecretForm } from "../format";
import { ScopeField, UsesField, ValueField } from "../secret-dialog";

/*
 * W117b's fields as they render. The dialog around them is a portal (not drawn here); its rules
 * (defaults, what it posts, where a 409 shows) are in format.test.ts and api.test.ts.
 */

const workspace = { name: "Acme", logo: null, color: null };
const teams = [{ id: "team-dev", name: "Development", color: "indigo" as const, icon: "code" }];

function uses(form: SecretForm, error?: string): string {
  return renderToStaticMarkup(
    createElement(UsesField, {
      form,
      routines: [{ id: "r-nightly", name: "Nightly import" }],
      error,
      autoFocus: false,
      onChange: () => {},
    }),
  );
}

function scope(form: SecretForm): string {
  return renderToStaticMarkup(
    createElement(ScopeField, {
      form,
      workspace,
      teams,
      folders: [{ path: "/Development", teamId: "team-dev" }],
      repos: [{ id: "mount-web", teamId: "team-dev", path: "/Development/web", name: "web", repo: "acme/web" }],
      reposUnavailable: false,
      autoFocus: false,
      onChange: () => {},
    }),
  );
}

/** The value of the radio that is checked. */
const checkedRadio = (html: string) =>
  [...html.matchAll(/<input type="radio"[^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes('checked=""'))?.match(/value="([^"]+)"/)?.[1];

/** Each checkbox row: its label and whether it is checked. */
const checks = (html: string) =>
  [...html.matchAll(/aria-checked="(true|false)"[\s\S]*?<label for="secret-use-[a-z_]+"[^>]*>([^<]+)<\/label>/g)].map(([, checked, label]) => [
    label,
    checked === "true",
  ]);

describe("Add a secret (W117b)", () => {
  it("starts with tasks and check fixes picked, routines and chats off", () => {
    const html = uses(emptyForm());
    expect(checks(html)).toEqual([
      ["Tasks", true],
      ["Fixing a failed check", true],
      ["Routines", false],
      ["Chats", false],
    ]);
    expect(html).toContain("Pick routines");
    expect(html).toContain("would ask a person each time");
    // "tests need it" is for a repo's tasks.
    expect(html).not.toContain("tests need it");
  });

  it("names the tasks row by where the secret works", () => {
    const html = uses({ ...emptyForm(), scope: "repo", mountId: "mount-web" });
    expect(checks(html)[0]).toEqual(["Tasks that change this repo", true]);
    expect(html).toContain("tests need it");
    expect(checks(uses({ ...emptyForm(), scope: "folder" }))[0]).toEqual(["Tasks that change this folder", true]);
  });

  it("says which routines are picked", () => {
    expect(uses({ ...emptyForm(), uses: ["routines"], routineIds: ["r-nightly"] })).toContain("Nightly import");
    expect(uses({ ...emptyForm(), uses: [] }, "Pick at least one kind of run.")).toContain("Pick at least one kind of run.");
  });

  it("offers the whole workspace, a folder or a repo, with the picked repo's path", () => {
    const workspaceWide = scope(emptyForm());
    expect(checkedRadio(workspaceWide)).toBe("workspace");
    expect(workspaceWide).toContain("Whole workspace");
    expect(workspaceWide).toContain("A folder");
    expect(workspaceWide).toContain("A repo");
    // No picker until a folder or a repo is asked for.
    expect(workspaceWide).not.toContain('aria-label="Repo"');
    const repo = scope({ ...emptyForm(), scope: "repo", mountId: "mount-web" });
    expect(checkedRadio(repo)).toBe("repo");
    expect(repo).toContain('aria-label="Repo"');
    expect(repo).toMatch(/Development \/<\/span><span[^>]*>web</);
  });

  it("hides the value as dots, and says it shows only while typed", () => {
    const empty = renderToStaticMarkup(createElement(ValueField, { value: "", onChange: () => {} }));
    expect(empty).toMatch(/<input[^>]*type="password"/);
    expect(empty).toContain('aria-label="Show the value"');
    expect(empty).toContain("Paste it here. It shows only while you type.");
    const typed = renderToStaticMarkup(createElement(ValueField, { value: "sk_test_4eC39HqLyjWDarjtT1zdp7dc", onChange: () => {} }));
    expect(typed).toContain("Pasted. Shown once, while you type.");
    const refused = renderToStaticMarkup(createElement(ValueField, { value: "short", error: "A value is at least 8 characters.", onChange: () => {} }));
    expect(refused).toContain("A value is at least 8 characters.");
    expect(refused).toMatch(/aria-invalid="true"/);
  });
});
