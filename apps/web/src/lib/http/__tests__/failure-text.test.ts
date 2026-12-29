import { describe, expect, it } from "vitest";
import { errorFromResponse, networkError } from "../errors";
import { failureText } from "../failure-text";

const FALLBACK = "Couldn't make the workspace. Try again.";

describe("what to tell somebody about something that didn't go through", () => {
  it("is the server's own sentence", async () => {
    const refused = await errorFromResponse(
      "api",
      Response.json({ error: { code: "conflict", message: "That address is taken." } }, { status: 409 }),
    );
    expect(failureText(refused, FALLBACK)).toBe("That address is taken.");
    expect(failureText(networkError("api", new TypeError("Failed to fetch")), FALLBACK)).toBe("Can't reach Otterflo. Check your connection.");
    expect(failureText(new Error("That code has expired. Send a new one."), FALLBACK)).toBe("That code has expired. Send a new one.");
  });

  it("is the page's when the server says nothing itself", async () => {
    const page = new Response("<html><h1>502 Bad Gateway</h1></html>", { status: 502, statusText: "Bad Gateway" });
    expect(failureText(await errorFromResponse("api", page), FALLBACK)).toBe(FALLBACK);
    expect(failureText(await errorFromResponse("api", new Response(null, { status: 504 })), FALLBACK)).toBe(FALLBACK);
    expect(failureText(new Error(""), FALLBACK)).toBe(FALLBACK);
    expect(failureText("nothing of a kind", FALLBACK)).toBe(FALLBACK);
  });

  it("leaves a sentence that only begins with a number alone", async () => {
    const refused = await errorFromResponse("api", Response.json({ error: { code: "invalid", message: "10 folders is the most." } }, { status: 400 }));
    expect(failureText(refused, FALLBACK)).toBe("10 folders is the most.");
  });
});
