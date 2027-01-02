import { describe, expect, it } from "vitest";
import type { PrivateFile } from "@/features/desktop/bridge";
import type { RepoEntry } from "../../types";
import { askedFor, foundWords, leftOutWords, names, startsPicked, whatItHolds, withPrivateFiles, type FolderLine } from "../words";

const file = (path: string, over: Partial<PrivateFile> = {}): PrivateFile => ({ path, kind: "env", keys: ["PORT", "SESSION_SECRET"], live: false, missing: false, tasks: true, chats: true, ...over });
const entry = (name: string, kind: "file" | "folder" = "file", folder = ""): RepoEntry => ({ name, path: folder + name, kind, lastCommit: null });
const said = (lines: readonly FolderLine[]) => lines.map((line) => (line.kind === "entry" ? line.entry.name : line.kind === "private" ? `*${line.file.path}` : `*${line.path}/`));

describe("what a private file holds", () => {
  it("counts the keys of an .env, and names what anything else is", () => {
    expect(whatItHolds(file(".env.local"))).toBe("2 keys");
    expect(whatItHolds(file(".env", { keys: ["PORT"] }))).toBe("1 key");
    expect(whatItHolds(file(".env", { keys: [] }))).toBe("No keys yet");
    expect(whatItHolds(file(".npmrc", { kind: "signIn" }))).toBe("Package sign-in");
    expect(whatItHolds(file("certs/dev.pem", { kind: "certificate" }))).toBe("Certificate");
  });

  it("says live keys first, and picks neither those nor settings by itself", () => {
    const live = file(".env.production", { live: true });
    expect(foundWords(live)).toBe("Live keys");
    expect(foundWords(file(".env.local"))).toBe("2 keys");
    expect([file(".env.local"), live, file("config.local.json", { kind: "settings" })].map(startsPicked)).toEqual([true, false, false]);
  });

  it("names the folders that were passed over, and counts them past three", () => {
    expect(leftOutWords([])).toBeNull();
    expect(leftOutWords(["node_modules"])).toBe("node_modules is left out");
    expect(leftOutWords(["node_modules", "dist"])).toBe("node_modules and dist are left out");
    expect(leftOutWords(["node_modules", "dist", "logs"])).toBe("node_modules, dist and logs are left out");
    expect(leftOutWords(["node_modules", "dist", "build", "logs", "tmp"])).toBe("node_modules, dist and 3 more folders are left out");
  });
});

describe("private files in a repo's list", () => {
  const top = [entry("docs", "folder"), entry("src", "folder"), entry(".env.example"), entry(".gitignore"), entry("package.json")];

  it("stand where their names belong, folders among the folders", () => {
    const files = [file(".env.local"), file("certs/dev.pem"), file("service-account.json")];
    expect(said(withPrivateFiles(top, files, ""))).toEqual(["*certs/", "docs", "src", ".env.example", "*.env.local", ".gitignore", "package.json", "*service-account.json"]);
  });

  it("show in their own folder, and a folder git has stays git's", () => {
    const files = [file("src/.env"), file("src/keys/a.pem"), file("src/keys/b.pem"), file("source/.env")];
    expect(said(withPrivateFiles(top, files, ""))).toEqual(["docs", "*source/", "src", ".env.example", ".gitignore", "package.json"]);
    expect(said(withPrivateFiles([entry("app.ts", "file", "src/")], files, "src"))).toEqual(["*src/keys/", "*src/.env", "app.ts"]);
    expect(said(withPrivateFiles([], files, "src/keys"))).toEqual(["*src/keys/a.pem", "*src/keys/b.pem"]);
  });

  it("give way to a file git has at this branch", () => {
    expect(said(withPrivateFiles([entry(".env.local")], [file(".env.local")], ""))).toEqual([".env.local"]);
  });
});

describe("a file an agent asks for", () => {
  it("is named whole, not inside another name", () => {
    expect(names("It needs `.env.local`.", ".env.local")).toBe(true);
    expect(names("Put it in apps/web/.env, then start again", ".env")).toBe(true);
    expect(names("See .env.example and my.env", ".env")).toBe(false);
    expect(names("The .env-cmd package", ".env")).toBe(false);
    expect(names("I changed .envrc. The rest is in .env", ".env")).toBe(true);
  });

  const app = { mount: { name: "acme-app" }, found: [file(".env.local"), file("apps/web/.env")], notNow: [] };
  const website = { mount: { name: "acme-website" }, found: [file(".env.local")], notNow: [] };

  it("is one that is there and wasn't added, or put away before", () => {
    expect(askedFor("acme-app doesn't start without .env.local.", [app])).toEqual({ mount: app.mount, file: app.found[0] });
    expect(askedFor("acme-app needs .env.staging.", [app])).toBeNull();
    expect(askedFor("acme-app needs .env.local.", [{ ...app, notNow: [".env.local"] }])).toBeNull();
    expect(askedFor("", [app])).toBeNull();
  });

  it("comes from the repo the answer names, and its whole path counts more than its name", () => {
    expect(askedFor("acme-website needs .env.local.", [app, website])?.mount).toBe(website.mount);
    expect(askedFor("It needs .env.local.", [app, website])?.mount).toBe(app.mount);
    const two = { mount: { name: "shop" }, found: [file("api/.env"), file("web/.env")], notNow: [] };
    expect(askedFor("Without web/.env nothing starts.", [two])?.file.path).toBe("web/.env");
  });
});
