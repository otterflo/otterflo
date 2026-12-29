import { describe, expect, it } from "vitest";
import { errorFromResponse } from "../errors";

describe("an answer that is only a status", () => {
  const proxy = (status: number, statusText: string) => new Response(`<html><h1>${status} ${statusText}</h1></html>`, { status, statusText });

  it("says what a person can do, and never the status", async () => {
    for (const [service, name] of [["api", "Otterflo"], ["storage", "File storage"]] as const) {
      for (const [status, words] of [[500, "Internal Server Error"], [502, "Bad Gateway"], [503, "Service Unavailable"], [504, "Gateway Timeout"]] as const) {
        const error = await errorFromResponse(service, proxy(status, words));
        expect(error).toMatchObject({ status, code: "server_error", spoken: false, message: `${name} can't be reached right now. Try again in a moment.` });
      }
    }
    expect((await errorFromResponse("api", proxy(429, "Too Many Requests"))).message).toBe("That was a lot at once. Try again in a moment.");
    expect((await errorFromResponse("api", proxy(413, "Payload Too Large"))).message).toBe("That's too large.");
    expect((await errorFromResponse("api", new Response(null, { status: 404 }))).message).toBe("That didn't work. Try again.");
  });

  it("takes an empty sentence for none", async () => {
    const error = await errorFromResponse("api", Response.json({ error: { code: "conflict", message: "" } }, { status: 409 }));
    expect(error).toMatchObject({ code: "conflict", spoken: false, message: "That didn't work. Try again." });
  });

  it("keeps the service's own words", async () => {
    const error = await errorFromResponse("api", Response.json({ error: { code: "server_error", message: "Something went wrong on our side." } }, { status: 500 }));
    expect(error).toMatchObject({ status: 500, spoken: true, message: "Something went wrong on our side." });
  });
});
