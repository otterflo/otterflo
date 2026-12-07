import { describe, expect, it } from "vitest";
import { isPrivateHost, isPrivateNetworkRefusal } from "../private-host";

describe("a database host on a private network", () => {
  it("knows the private IPv4 blocks the runner refuses, in any form the address bar reads", () => {
    for (const host of ["10.0.0.5", "172.16.0.1", "172.31.255.254", "192.168.1.20", "127.0.0.1", "169.254.169.254", "100.64.0.7", "0.0.0.0", "2130706433", "0x7f.1"]) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ["8.8.8.8", "172.32.0.1", "172.15.255.255", "203.0.113.10", "100.128.0.1"]) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });

  it("knows private IPv6 addresses, and IPv4 ones carried in IPv6", () => {
    for (const host of ["::1", "[::1]", "::", "fd00::12", "fe80::1", "fe80::1%en0", "::ffff:10.0.0.1", "[::FFFF:192.168.0.9]", "64:ff9b::a00:1", "2002:c0a8:101::1"]) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ["2001:db8::1", "2606:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });

  it("knows names only a private network answers: localhost, a name with no dot, and private endings", () => {
    for (const host of ["localhost", "LOCALHOST.", "db", "demo-db", "db.internal", "pg.acme.internal", "nas.local", "db.lan", "files.home.arpa", "app.localhost", "pg.corp"]) {
      expect(isPrivateHost(host), host).toBe(true);
    }
    for (const host of ["db.acme.example", "prod.acme.example.", "aws-0-us-east-1.pooler.acme.example", "internal.acme.example", "local.acme.example"]) {
      expect(isPrivateHost(host), host).toBe(false);
    }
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
