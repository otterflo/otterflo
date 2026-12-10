import { describe, expect, it } from "vitest";
import cases from "../../../../../../packages/net-policy/cases.json";
import { isPrivateHost, isPrivateNetworkRefusal } from "../private-host";

describe("a database host on a private network", () => {
  // The cases the runner's and the API's tests read too (packages/net-policy/cases.json): the hint
  // says what the runner will refuse.
  it.each(cases.addresses.map((one) => [one.address, one.private] as const))("reads the address %s as private: %s, as the runner does", (address, isPrivate) => {
    expect(isPrivateHost(address)).toBe(isPrivate);
  });

  it.each(cases.hosts.map((one) => [one.host, one.internal] as const))("reads the name %s as private: %s, as the runner does", (host, internal) => {
    expect(isPrivateHost(host)).toBe(internal);
  });

  it("knows private IPv4 addresses in any form the address bar reads", () => {
    for (const host of ["2130706433", "0x7f.1", "0177.0.0.1", " 10.0.0.5 ", "203.0.113.10"]) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ["8.8.8.8", "134744072", "172.32.0.1"]) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });

  it("knows IPv6 addresses in brackets or in capitals, and IPv4 ones carried in IPv6", () => {
    for (const host of ["[::1]", "[::FFFF:192.168.0.9]", "FE80::1", "2001:db8::1", "[64:ff9b::a00:1]", "2002:c0a8:101::1"]) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ["[2606:4700::1111]", "::ffff:8.8.8.8", "[64:ff9b::808:808]"]) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });

  it("adds the hint's own endings: names people give home and company networks", () => {
    for (const host of ["db.private", "nas.home", "files.acme.home"]) expect(isPrivateHost(host), host).toBe(true);
    for (const host of ["private.acme.example", "home.acme.example"]) expect(isPrivateHost(host), host).toBe(false);
  });

  it("says nothing about what it can't read", () => {
    for (const host of ["", "   ", "999.1.1.1", "db acme", "fe80:::1"]) expect(isPrivateHost(host), host).toBe(false);
  });
});

describe("the runner's private-network refusal", () => {
  it("is recognized as the runner words it, before and after it pointed to a runner on that network", () => {
    expect(isPrivateNetworkRefusal("10.0.0.5 is on a private network. This server doesn't allow sources on private networks.")).toBe(true);
    expect(
      isPrivateNetworkRefusal(
        "db.acme.example is on a private network. This server doesn't allow sources on private networks: run the Otterflo runner on a machine that can reach the database, and connect it from there.",
      ),
    ).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isPrivateNetworkRefusal("The address of db.acme.example could not be found.")).toBe(false);
    expect(isPrivateNetworkRefusal("10.0.0.8 is on a private network. This server doesn't allow model endpoints on private networks.")).toBe(false);
    expect(isPrivateNetworkRefusal(null)).toBe(false);
  });
});
