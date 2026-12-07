import { describe, expect, it } from "vitest";
import { connectFromOffer, connectSteps, installFirst, privateHostNotice, refusedAsPrivate } from "../connect-from";

const hosted = connectFromOffer({ hosted: true, manageRunners: true, runnerCount: 0 });
const selfHosted = connectFromOffer({ hosted: false, manageRunners: true, runnerCount: 2 });

describe("where Connect Postgres connects from", () => {
  it("on hosted, offers the runner on your network first, picked, before anyone has a runner or types a host", () => {
    expect(hosted?.choices.map((choice) => choice.title)).toEqual(["From your network", "From the internet"]);
    expect(hosted?.choices.map((choice) => choice.id)).toEqual(["runner", "otterflo"]);
    expect(hosted?.initial).toBe("runner");
    expect(hosted?.choices[0]?.body).toBe("Run the Otterflo runner next to your database. The password stays there.");
    expect(connectFromOffer({ hosted: true, manageRunners: true, runnerCount: 3 })?.initial).toBe("runner");
  });

  it("on a self-hosted server, keeps W104: the cards only once there is a runner, Otterflo first and picked", () => {
    expect(selfHosted?.choices.map((choice) => choice.title)).toEqual(["Otterflo", "A runner"]);
    expect(selfHosted?.initial).toBe("otterflo");
    expect(selfHosted?.hosted).toBe(false);
    expect(connectFromOffer({ hosted: false, manageRunners: true, runnerCount: 0 })).toBeNull();
  });

  it("gives members no choice: they don't manage runners", () => {
    expect(connectFromOffer({ hosted: true, manageRunners: false, runnerCount: 0 })).toBeNull();
    expect(connectFromOffer({ hosted: false, manageRunners: false, runnerCount: 4 })).toBeNull();
  });
});

describe("the steps under the cards", () => {
  it("go through the runner's address, the folder, its file, then the checks", () => {
    expect(connectSteps("runner")).toEqual(["address", "mount", "runner-file", "checks"]);
  });

  it("go through the connection string, the checks, then the folder, from the internet", () => {
    expect(connectSteps("otterflo")).toEqual(["connection", "checks", "mount"]);
  });

  it("start with the runner's install on hosted until a runner of the workspace connects", () => {
    expect(installFirst(hosted, "runner", false)).toBe(true);
    expect(installFirst(hosted, "runner", true)).toBe(false);
    expect(installFirst(hosted, "otterflo", false)).toBe(false);
    expect(installFirst(selfHosted, "runner", false)).toBe(false);
    expect(installFirst(null, "runner", false)).toBe(false);
  });
});

describe("a private host on hosted Otterflo", () => {
  it("points from the internet back to the runner when the host typed is private", () => {
    expect(privateHostNotice(hosted, "otterflo", "10.0.0.5")).toBe(
      "10.0.0.5 is on a private network, so Otterflo's servers can't reach it. Run the Otterflo runner next to your database instead.",
    );
    expect(privateHostNotice(hosted, "otterflo", "db.internal")).not.toBeNull();
  });

  it("says nothing for a public host, from the network, or on a self-hosted server", () => {
    expect(privateHostNotice(hosted, "otterflo", "db.acme.example")).toBeNull();
    expect(privateHostNotice(hosted, "otterflo", null)).toBeNull();
    expect(privateHostNotice(hosted, "runner", "10.0.0.5")).toBeNull();
    expect(privateHostNotice(selfHosted, "otterflo", "10.0.0.5")).toBeNull();
    expect(privateHostNotice(null, "otterflo", "localhost")).toBeNull();
  });

  it("offers the runner again when the check was refused for a private network", () => {
    const refusal = { status: "unreachable" as const, message: "db.acme.example is on a private network. This server doesn't allow sources on private networks." };
    expect(refusedAsPrivate(hosted, "otterflo", refusal)).toBe(true);
    expect(refusedAsPrivate(hosted, "otterflo", { status: "unreachable", message: "The address of db.acme.example could not be found." })).toBe(false);
    expect(refusedAsPrivate(selfHosted, "otterflo", refusal)).toBe(false);
    expect(refusedAsPrivate(hosted, "otterflo", null)).toBe(false);
  });
});
