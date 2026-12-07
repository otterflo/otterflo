/**
 * Where Connect Postgres connects a database from (W37, W104), and in which order the page offers
 * it. Hosted Otterflo reaches only databases with a public address: its runners refuse private
 * networks (contracts/data-sources.md, `ALLOW_PRIVATE_SOURCES`). So on hosted, "From your network"
 * (the Otterflo runner, next to the database) comes first and starts picked, with its install for
 * a workspace that has no runner yet, and "From the internet" comes second; a private host typed
 * for the internet points back to the runner. A self-hosted server keeps W104 as it was: the two
 * cards once the workspace has a runner, Otterflo first. Plain TypeScript, tested on its own
 * (__tests__/connect-from.test.ts).
 */
import type { SourceCheck } from "./api";
import { isPrivateHost, isPrivateNetworkRefusal } from "./private-host";

/** Otterflo keeps the connection, or a runner holds it in its sources file. */
export type ConnectFrom = "otterflo" | "runner";

export interface ConnectFromChoice {
  id: ConnectFrom;
  title: string;
  body: string;
  /** The card's icon: Otterflo's cloud, the internet, or a machine on the database's network. */
  icon: "cloud" | "globe" | "server";
  /** A lock before the body: the password stays on that machine. */
  lock: boolean;
}

export interface ConnectFromOffer {
  /** The cards, in the order they show. */
  choices: ConnectFromChoice[];
  /** The one picked until the person picks. */
  initial: ConnectFrom;
  /** Hosted Otterflo: the page installs a runner itself, and a private host points to it. */
  hosted: boolean;
}

const NETWORK: ConnectFromChoice = {
  id: "runner",
  title: "From your network",
  body: "Run the Otterflo runner next to your database. The password stays there.",
  icon: "server",
  lock: true,
};
const INTERNET: ConnectFromChoice = {
  id: "otterflo",
  title: "From the internet",
  body: "For a database with a public address. Otterflo keeps the connection, encrypted.",
  icon: "globe",
  lock: false,
};
const OTTERFLO: ConnectFromChoice = { id: "otterflo", title: "Otterflo", body: "Otterflo keeps the connection, encrypted", icon: "cloud", lock: false };
const A_RUNNER: ConnectFromChoice = { id: "runner", title: "A runner", body: "The password stays on that machine", icon: "server", lock: true };

/**
 * The cards Connect Postgres shows, or null for none (the connection string alone). Only owners
 * and admins manage runners, so only they get a choice.
 */
export function connectFromOffer({ hosted, manageRunners, runnerCount }: { hosted: boolean; manageRunners: boolean; runnerCount: number }): ConnectFromOffer | null {
  if (!manageRunners) return null;
  if (hosted) return { choices: [NETWORK, INTERNET], initial: "runner", hosted: true };
  if (runnerCount > 0) return { choices: [OTTERFLO, A_RUNNER], initial: "otterflo", hosted: false };
  return null;
}

/** The steps under the cards, in order: a runner's address, folder, file and checks, or the connection string's. */
export type ConnectStep = "connection" | "address" | "mount" | "runner-file" | "checks";

export function connectSteps(from: ConnectFrom): ConnectStep[] {
  return from === "runner" ? ["address", "mount", "runner-file", "checks"] : ["connection", "checks", "mount"];
}

/**
 * Whether the runner's install comes first: on hosted, from the network, while no runner of the
 * workspace has connected yet. The steps after it wait until one does.
 */
export function installFirst(offer: ConnectFromOffer | null, from: ConnectFrom, hasServingRunner: boolean): boolean {
  return Boolean(offer?.hosted) && from === "runner" && !hasServingRunner;
}

/**
 * What to say under the connection string when its host is on a private network and the page
 * would connect from the internet, where hosted Otterflo can't reach it. Null otherwise.
 */
export function privateHostNotice(offer: ConnectFromOffer | null, from: ConnectFrom, host: string | null): string | null {
  if (!offer?.hosted || from !== "otterflo" || !host || !isPrivateHost(host)) return null;
  return `${host} is on a private network, so Otterflo's servers can't reach it. Run the Otterflo runner next to your database instead.`;
}

/** Whether the last check failed on hosted because the database is on a private network: the page offers the runner then. */
export function refusedAsPrivate(offer: ConnectFromOffer | null, from: ConnectFrom, check: Pick<SourceCheck, "status" | "message"> | null): boolean {
  return Boolean(offer?.hosted) && from === "otterflo" && check?.status === "unreachable" && isPrivateNetworkRefusal(check.message);
}
