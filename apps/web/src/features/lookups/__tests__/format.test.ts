import { describe, expect, it } from "vitest";
import { answererLine, answererName, capLabel, categoryLine, centsLabel, lookupsCount, moneyLabel, offLine, onLine, priceLabel, unitLabel, usageLine } from "../format";
import { DANA, HOOTSUITE, HUBSPOT } from "./fixtures";

describe("Lookup prices", () => {
  it("writes under a cent with at most two significant digits", () => {
    expect(centsLabel(1_000)).toBe("0.1¢");
    expect(centsLabel(2_000)).toBe("0.2¢");
    expect(centsLabel(120)).toBe("0.012¢");
    expect(centsLabel(390)).toBe("0.039¢");
    expect(centsLabel(5)).toBe("0.0005¢");
    expect(centsLabel(0)).toBe("0¢");
  });

  it("writes cents under a dollar and dollars above", () => {
    expect(centsLabel(10_000)).toBe("1¢");
    expect(centsLabel(20_000)).toBe("2¢");
    expect(centsLabel(15_000)).toBe("1.5¢");
    expect(centsLabel(1_200_000)).toBe("$1.20");
  });

  it("says the unit when a price isn't per call, and from when it depends on the input", () => {
    expect(priceLabel({ unit: "call", micros: 20_000, fromMicros: 20_000, missesCharged: false })).toBe("2¢");
    expect(priceLabel({ unit: "results", micros: 2_000, fromMicros: 2_000, per: 10, missesCharged: false })).toBe("0.2¢ per 10");
    expect(priceLabel({ unit: "match", micros: 40_000, fromMicros: 40_000, missesCharged: false })).toBe("4¢ per match");
    expect(priceLabel({ unit: "call", micros: 200_000, fromMicros: 20_000, missesCharged: false })).toBe("from 2¢");
    expect(priceLabel({ unit: "call", micros: 2_000, fromMicros: 2_000, missesCharged: false, variants: [{ when: { mode: "pages" }, unit: "page", micros: 2_000, fromMicros: 2_000 }] })).toBe(
      "from 0.2¢",
    );
    expect(priceLabel(null)).toBe("—");
  });

  it("names units", () => {
    expect(unitLabel("results", 10)).toBe("per 10");
    expect(unitLabel("page")).toBe("per page");
    expect(unitLabel("call")).toBe("per call");
  });
});

describe("Lookup counts and money", () => {
  it("writes P9's lines", () => {
    expect(categoryLine({ lookups: 10, fromMicros: 1_000 })).toBe("10 lookups · from 0.1¢");
    expect(categoryLine({ lookups: 1, fromMicros: null })).toBe("1 lookup");
    expect(onLine(9, 10)).toBe("9 of 10 on");
    expect(lookupsCount(3461)).toBe("3,461 lookups");
    expect(moneyLabel(731.0022)).toBe("$7.31");
    expect(capLabel(5000)).toBe("$50");
    expect(capLabel(1250)).toBe("$12.50");
    expect(usageLine(18, 7.1)).toBe("18 · $0.07");
  });

  it("says who turned a category off, and when", () => {
    expect(offLine({ offBy: { userId: "u", name: "Alex Morgan" }, offAt: "2026-12-10T15:20:00.000Z" })).toBe("Off · by Alex, Dec 10");
    expect(offLine({ offBy: null, offAt: null })).toBe("Off");
  });

  it("describes an answerer as P11 does", () => {
    expect(answererLine(HOOTSUITE)).toBe("Hootsuite · shared account, added by Dana");
    expect(answererLine({ providerName: "Gmail", owner: { kind: "person", userId: DANA.userId, name: DANA.name }, createdBy: null })).toBe("Gmail · Dana's account");
  });

  it("names an answering account by its own name, its handle second", () => {
    expect(answererName(HUBSPOT)).toBe("Acme sales · acme.example");
    expect(answererName({ name: "Acme", handle: "acme" })).toBe("Acme");
    expect(answererName({ name: "Acme" })).toBe("Acme");
  });
});
